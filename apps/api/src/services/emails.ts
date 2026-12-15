import { ext } from "@/extensions";
import { and, count, desc, domains, emails, eq, gte, ilike, inArray, jobs, or, sql, templates } from "@openses/db";
import type { Account, Domain, Email } from "@openses/db";

/**
 * Mail sent from a private inbox is part of that inbox's conversations, which only the people
 * assigned to it read: it stays out of the email log, its search and the public API.
 */
export const notPrivateInboxMail = sql`not (${emails.source} = 'inbox' and coalesce(${emails.sourceRef}, '') in (select t.id from threads t join inboxes i on i.id = t.inbox_id where i.private))`;
import { sendEmail as sesSend } from "@openses/ses";
import { db } from "@/db";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { clientsFor, readyRegion } from "./aws";
import { suppressedAmong } from "./suppressions";
import { renderTemplate } from "./templates";

export interface AttachmentInput {
  filename: string;
  /** Base64 content. */
  content: string;
  contentType?: string;
}

export interface SendRequest {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string[];
  subject: string;
  html?: string;
  text?: string;
  headers?: Record<string, string>;
  attachments?: AttachmentInput[];
  tags?: Record<string, string>;
  scheduledAt?: string;
  idempotencyKey?: string;
  /** Template to render subject and body from; `variables` fill its placeholders. */
  templateId?: string;
  variables?: Record<string, string>;
  source: Email["source"];
  sourceRef?: string;
  apiKeyId?: string;
}

/** The table, for services that update an email after sending (threads link the email to the thread they create). */
export const emailsTable = emails;

const MAX_ATTACHMENTS_BYTES = 10 * 1024 * 1024;

/** The bare address inside `Name <address>`. */
export function addressOf(value: string): string {
  return (value.match(/<([^>]+)>/)?.[1] ?? value).trim().toLowerCase();
}

/**
 * Sends (or schedules) one email. The sender's domain must be a verified domain of the account;
 * aliases count. Idempotency keys return the first result for the same key.
 */
export async function send(account: Account, req: SendRequest): Promise<Email> {
  if (req.idempotencyKey) {
    const seen = await db.query.emails.findFirst({ where: and(eq(emails.accountId, account.id), eq(emails.idempotencyKey, req.idempotencyKey)) });
    if (seen) return seen;
  }
  await ext.beforeSend?.(account, req.source);
  const domain = await senderDomain(account.id, req.from);
  if (req.templateId) {
    const rendered = await renderTemplate(account.id, req.templateId, req.variables ?? {}, [domain.id, domain.aliasOf ?? domain.id]);
    req = { ...req, subject: req.subject || rendered.subject, html: req.html || rendered.html, text: req.text || rendered.text, tags: { ...req.tags, template: rendered.id } };
  }
  if (!req.html && !req.text) throw ApiError.badRequest("empty_body", "html or text is required");
  if (!req.subject) throw ApiError.badRequest("empty_subject", "subject is required");

  const blocked = await suppressedAmong(account.id, [...req.to, ...(req.cc ?? []), ...(req.bcc ?? [])].map(addressOf));
  if (blocked.length) throw ApiError.badRequest("suppressed", `${blocked.join(", ")} ${blocked.length === 1 ? "is" : "are"} on the suppression list`, { suppressed: blocked });

  const region = await readyRegion(account.id, domain.region);

  const attachments = (req.attachments ?? []).map((a) => ({ filename: a.filename, content: Buffer.from(a.content, "base64"), contentType: a.contentType }));
  const totalBytes = attachments.reduce((n, a) => n + a.content.length, 0);
  if (totalBytes > MAX_ATTACHMENTS_BYTES) throw ApiError.badRequest("attachments_too_large", "attachments may total 10 MB at most");

  const scheduledAt = req.scheduledAt ? new Date(req.scheduledAt) : null;
  if (scheduledAt && Number.isNaN(scheduledAt.getTime())) throw ApiError.badRequest("invalid_date", "scheduled_at is not a date");
  const scheduled = !!scheduledAt && scheduledAt.getTime() > Date.now() + 1000;
  const storeBodies = account.privacy.storeBodies || scheduled;

  const base: typeof emails.$inferInsert = {
    id: ids.email(),
    accountId: account.id,
    domainId: domain.id,
    region: domain.region,
    from: req.from,
    to: req.to,
    cc: req.cc ?? [],
    bcc: req.bcc ?? [],
    replyTo: req.replyTo ?? [],
    subject: req.subject,
    html: storeBodies ? req.html ?? null : null,
    text: storeBodies ? req.text ?? null : null,
    headers: req.headers ?? {},
    attachments: attachments.map((a) => ({ filename: a.filename, size: a.content.length, contentType: a.contentType ?? "application/octet-stream" })),
    tags: req.tags ?? {},
    status: scheduled ? "scheduled" : "sent",
    source: req.source,
    sourceRef: req.sourceRef ?? null,
    apiKeyId: req.apiKeyId ?? null,
    idempotencyKey: req.idempotencyKey ?? null,
    scheduledAt,
  };

  if (scheduled) {
    const [row] = await db.insert(emails).values(base).returning();
    await db.insert(jobs).values({ id: ids.job(), accountId: account.id, type: "email.send", payload: { emailId: row!.id }, runAt: scheduledAt });
    return row!;
  }

  const { ses } = await clientsFor(account.id, domain.region);
  try {
    const messageId = await sesSend(ses, {
      from: req.from,
      to: req.to,
      cc: req.cc,
      bcc: req.bcc,
      replyTo: req.replyTo,
      subject: req.subject,
      html: req.html,
      text: req.text,
      headers: req.headers,
      attachments,
      tags: { ...req.tags, openses_email_id: base.id },
      configurationSet: region.configurationSet,
    });
    const [row] = await db.insert(emails).values({ ...base, sesMessageId: messageId, sentAt: new Date() }).returning();
    return row!;
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    const [row] = await db.insert(emails).values({ ...base, status: "failed", error: message }).returning();
    throw new ApiError(502, "send_failed", message, { id: row!.id });
  }
}

/** The account's domain the from address belongs to. Prefers a verified row when the name is in several regions. */
async function senderDomain(accountId: string, from: string): Promise<Domain> {
  const address = addressOf(from);
  const at = address.lastIndexOf("@");
  if (at < 1) throw ApiError.badRequest("invalid_from", `"${from}" is not an email address`);
  const name = address.slice(at + 1);
  const rows = await db.query.domains.findMany({ where: and(eq(domains.accountId, accountId), eq(domains.name, name)) });
  const domain = rows.find((d) => d.status === "verified") ?? rows[0];
  if (!domain) throw ApiError.badRequest("domain_not_found", `${name} is not a domain of this account`);
  if (domain.status !== "verified") throw ApiError.badRequest("domain_not_verified", `${name} is not verified yet`);
  return domain;
}

/** Runs a scheduled send. Called by the jobs runner. */
export async function sendScheduled(emailId: string): Promise<void> {
  const row = await db.query.emails.findFirst({ where: eq(emails.id, emailId) });
  if (!row || row.status !== "scheduled") return;
  const account = await db.query.accounts.findFirst({ where: (a, { eq }) => eq(a.id, row.accountId) });
  if (!account) return;
  const region = await readyRegion(row.accountId, row.region);
  const { ses } = await clientsFor(row.accountId, row.region);
  try {
    const messageId = await sesSend(ses, {
      from: row.from, to: row.to, cc: row.cc, bcc: row.bcc, replyTo: row.replyTo, subject: row.subject,
      html: row.html ?? undefined, text: row.text ?? undefined, headers: row.headers,
      tags: { ...row.tags, openses_email_id: row.id }, configurationSet: region.configurationSet,
    });
    await db.update(emails).set({
      status: "sent", sesMessageId: messageId, sentAt: new Date(),
      html: account.privacy.storeBodies ? row.html : null, text: account.privacy.storeBodies ? row.text : null,
    }).where(eq(emails.id, row.id));
  } catch (err) {
    await db.update(emails).set({ status: "failed", error: err instanceof Error ? err.message : String(err) }).where(eq(emails.id, row.id));
  }
}

export async function cancel(accountId: string, emailId: string): Promise<Email> {
  const [row] = await db
    .update(emails)
    .set({ status: "canceled" })
    .where(and(eq(emails.id, emailId), eq(emails.accountId, accountId), eq(emails.status, "scheduled")))
    .returning();
  if (!row) throw new ApiError(409, "not_scheduled", "only scheduled emails can be canceled");
  await db.update(jobs).set({ status: "done" }).where(and(eq(jobs.type, "email.send"), sql`${jobs.payload}->>'emailId' = ${emailId}`));
  return row;
}

export interface EmailFilter {
  q?: string;
  status?: Email["status"];
  tag?: string;
  from?: string;
  days?: number;
  /** Where emails came from, e.g. ["api", "dashboard"] for transactional mail. */
  sources?: Email["source"][];
  /** A transactional email type, as `types()` returns its key. */
  type?: string;
  page?: number;
  pageSize?: number;
}

/** Emails of a set of domains (a main domain and its aliases), newest first. */
export async function list(accountId: string, domainIds: string[], f: EmailFilter) {
  const pageSize = Math.min(f.pageSize ?? 25, 100);
  const page = Math.max(f.page ?? 1, 1);
  const where = and(
    eq(emails.accountId, accountId), notPrivateInboxMail,
    inArray(emails.domainId, domainIds.length ? domainIds : ["none"]),
    f.status ? eq(emails.status, f.status) : undefined,
    f.from ? eq(emails.from, f.from) : undefined,
    f.tag ? sql`${emails.tags}->>'tag' = ${f.tag}` : undefined,
    f.sources?.length ? inArray(emails.source, f.sources) : undefined,
    f.type ? sql`${typeKey} = ${f.type}` : undefined,
    f.days ? gte(emails.createdAt, new Date(Date.now() - f.days * 86_400_000)) : undefined,
    f.q ? or(ilike(emails.subject, `%${f.q}%`), ilike(emails.from, `%${f.q}%`), sql`${emails.to}::text ilike ${`%${f.q}%`}`, eq(emails.id, f.q)) : undefined,
  );
  const [rows, totals] = await Promise.all([
    db.query.emails.findMany({ where, orderBy: desc(emails.createdAt), limit: pageSize, offset: (page - 1) * pageSize }),
    db.select({ total: count() }).from(emails).where(where),
  ]);
  return { rows: rows.map((r) => serializeEmail(r)), total: totals[0]?.total ?? 0, page, pageSize };
}

export async function get(accountId: string, emailId: string): Promise<Email> {
  const [email] = await db.select().from(emails).where(and(eq(emails.id, emailId), eq(emails.accountId, accountId), notPrivateInboxMail)).limit(1);
  if (!email) throw ApiError.notFound("email");
  return email;
}

/** What makes two app emails "the same kind": the template they were sent with, else their tag, else their subject. */
const typeKey = sql<string>`coalesce(${emails.tags}->>'template', ${emails.tags}->>'tag', ${emails.subject})`;

/** Transactional emails grouped by kind (verification code, receipt, reset…), busiest first, over the last 90 days. */
export async function types(accountId: string, domainIds: string[]) {
  if (!domainIds.length) return [];
  const since = new Date(Date.now() - 90 * 86_400_000);
  const rows = await db
    .select({
      key: typeKey,
      templateId: sql<string | null>`max(${emails.tags}->>'template')`,
      tag: sql<string | null>`max(${emails.tags}->>'tag')`,
      subject: sql<string>`max(${emails.subject})`,
      sent: count(),
      delivered: sql<number>`count(*) filter (where ${emails.status} in ('delivered','opened','clicked'))`.mapWith(Number),
      opened: sql<number>`count(*) filter (where ${emails.status} in ('opened','clicked'))`.mapWith(Number),
      bounced: sql<number>`count(*) filter (where ${emails.status} in ('bounced','complained','rejected','failed'))`.mapWith(Number),
      lastSentAt: sql<string>`max(${emails.createdAt})`,
    })
    .from(emails)
    .where(and(eq(emails.accountId, accountId), notPrivateInboxMail, inArray(emails.domainId, domainIds), or(eq(emails.source, "api"), and(eq(emails.source, "dashboard"), sql`${emails.tags}->>'template' is not null`)), gte(emails.createdAt, since)))
    .groupBy(typeKey)
    .orderBy(desc(count()))
    .limit(60);
  const tplIds = rows.map((r) => r.templateId).filter((x): x is string => !!x);
  const names = tplIds.length ? await db.select({ id: templates.id, name: templates.name }).from(templates).where(and(eq(templates.accountId, accountId), inArray(templates.id, tplIds))) : [];
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  return rows.map((r) => ({ ...r, name: (r.templateId && nameOf.get(r.templateId)) || r.tag || r.subject, lastSentAt: new Date(r.lastSentAt).toISOString() }));
}

export async function tags(accountId: string, domainIds: string[]): Promise<string[]> {
  if (!domainIds.length) return [];
  const rows = await db
    .selectDistinct({ tag: sql<string>`${emails.tags}->>'tag'` })
    .from(emails)
    .where(and(eq(emails.accountId, accountId), inArray(emails.domainId, domainIds), sql`${emails.tags} ? 'tag'`));
  return rows.map((r) => r.tag).filter(Boolean).sort();
}

export function serializeEmail(row: Email) {
  return {
    id: row.id,
    domainId: row.domainId,
    from: row.from,
    to: row.to.join(", "),
    cc: row.cc.length ? row.cc.join(", ") : undefined,
    bcc: row.bcc.length ? row.bcc.join(", ") : undefined,
    replyTo: row.replyTo.length ? row.replyTo.join(", ") : undefined,
    subject: row.subject,
    attachments: row.attachments,
    status: row.status,
    tag: row.tags.tag,
    tags: row.tags,
    region: row.region,
    createdAt: row.createdAt.toISOString(),
    scheduledFor: row.scheduledAt?.toISOString(),
    html: row.html ?? "",
    text: row.text ?? "",
    messageId: row.sesMessageId ?? "",
    apiKey: row.apiKeyId ?? "",
    source: row.source,
    sourceRef: row.sourceRef ?? undefined,
    error: row.error ?? undefined,
    events: row.timeline.map((e, i) => ({ id: `${row.id}:${i}`, type: e.type, at: e.at, detail: e.detail, ...(e.automatic ? { automatic: true } : {}) })),
  };
}
