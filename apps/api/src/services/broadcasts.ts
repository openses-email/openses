import { ext } from "@/extensions";
import { and, asc, broadcastRecipients, broadcasts, contacts, count, desc, emails, eq, gt, ilike, inArray, jobs, or, sql } from "@openses/db";
import type { Account, Broadcast, Contact, Email } from "@openses/db";
import { db } from "@/db";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { readyRegion } from "./aws";
import { getDomain } from "./domains";
import * as emailService from "./emails";
import { rulesToSql } from "./rules";
import { getSegment } from "./segments";
import { batchSize, nextTick, sliceSize, TICK_SEND_MS, CONTACT_RAW, contactVariables, formatFrom, marketingHeaders, personalise, personaliseHtml, pickSender, resolveSenders, tickMinutes, withUnsubscribeText, withUnsubscribeFooter } from "./sending";
import { suppressedAmong } from "./suppressions";
import { renderTemplate } from "./templates";
import { linkBaseFor } from "./link-domains";

export type BroadcastInput = Partial<Pick<Broadcast, "name" | "subject" | "preheader" | "senders" | "speed" | "replyTo" | "segmentId" | "topicId" | "templateId" | "html" | "scheduledAt">>;
export type Action = "draft" | "schedule" | "send";

export function listBroadcasts(accountId: string, domainId: string): Promise<Broadcast[]> {
  return db.query.broadcasts.findMany({ where: and(eq(broadcasts.accountId, accountId), eq(broadcasts.domainId, domainId)), orderBy: desc(broadcasts.createdAt) });
}

export async function getBroadcast(accountId: string, id: string): Promise<Broadcast> {
  const row = await db.query.broadcasts.findFirst({ where: and(eq(broadcasts.id, id), eq(broadcasts.accountId, accountId)) });
  if (!row) throw ApiError.notFound("campaign");
  return row;
}

/** Contacts the broadcast would reach now: in the segment (if any), subscribed to the topic, not opted out. */
async function audience(accountId: string, b: Pick<Broadcast, "domainId" | "segmentId" | "topicId">): Promise<Contact[]> {
  if (!b.topicId) return [];
  const segment = b.segmentId ? await getSegment(accountId, b.segmentId) : null;
  const rows = await db.query.contacts.findMany({
    where: and(eq(contacts.domainId, b.domainId), sql`${contacts.topics} ? ${b.topicId}`, segment ? rulesToSql(segment.rules) : undefined),
    orderBy: asc(contacts.createdAt),
  });
  const blocked = new Set(await suppressedAmong(accountId, rows.map((c) => c.email)));
  return rows.filter((c) => !blocked.has(c.email.toLowerCase()));
}

export async function estimateRecipients(accountId: string, b: Pick<Broadcast, "domainId" | "segmentId" | "topicId">): Promise<number> {
  return (await audience(accountId, b)).length;
}

/**
 * Saves the broadcast and, depending on the action, leaves it a draft, schedules it, or starts
 * sending now. Only drafts and scheduled broadcasts can be changed.
 */
export async function save(account: Account, domainId: string, input: BroadcastInput & { id?: string }, action: Action): Promise<Broadcast> {
  await ext.beforeUse?.(account, "Campaigns");
  await getDomain(account.id, domainId);
  let row: Broadcast;
  if (input.id) {
    const current = await getBroadcast(account.id, input.id);
    if (current.status !== "draft" && current.status !== "scheduled") throw new ApiError(409, "broadcast_locked", `a ${current.status} campaign cannot be edited`);
    const { id: _id, ...patch } = input;
    [row] = (await db.update(broadcasts).set({ ...patch, status: "draft", scheduledAt: patch.scheduledAt ?? null }).where(eq(broadcasts.id, current.id)).returning()) as [Broadcast];
    await cancelJobs(current.id);
  } else {
    const { id: _id, ...values } = input;
    [row] = (await db.insert(broadcasts).values({ id: ids.broadcast(), accountId: account.id, domainId, ...values, speed: values.speed ?? "steady", scheduledAt: values.scheduledAt ?? null }).returning()) as [Broadcast];
  }
  const recipients = await estimateRecipients(account.id, row);
  await db.update(broadcasts).set({ recipients }).where(eq(broadcasts.id, row.id));
  row = { ...row, recipients };

  if (action === "draft") return row;
  validateForSending(row);
  await resolveSenders(account.id, domainId, row.senders);
  if (action === "schedule") {
    if (!row.scheduledAt || row.scheduledAt.getTime() < Date.now()) throw ApiError.badRequest("invalid_schedule", "pick a time in the future");
    await db.insert(jobs).values({ id: ids.job(), accountId: account.id, type: "broadcast.start", payload: { broadcastId: row.id }, runAt: row.scheduledAt, maxAttempts: 3 });
    const [updated] = await db.update(broadcasts).set({ status: "scheduled" }).where(eq(broadcasts.id, row.id)).returning();
    return updated!;
  }
  return start(row.id);
}

function validateForSending(b: Broadcast): void {
  if (!b.subject.trim()) throw ApiError.badRequest("empty_subject", "subject is required");
  if (!b.html.trim() && !b.templateId) throw ApiError.badRequest("empty_body", "write the email or pick a template");
  if (!b.topicId) throw ApiError.badRequest("no_topic", "pick the topic this campaign belongs to");
  if (!b.senders.length) throw ApiError.badRequest("no_senders", "pick at least one sender address");
}

/** Freezes the audience into recipient rows, spreads senders round-robin and queues the first tick. */
export async function start(broadcastId: string): Promise<Broadcast> {
  const b = await db.query.broadcasts.findFirst({ where: eq(broadcasts.id, broadcastId) });
  if (!b || (b.status !== "draft" && b.status !== "scheduled")) return b!;
  const senders = await resolveSenders(b.accountId, b.domainId, b.senders);
  const people = await audience(b.accountId, b);
  if (people.length) {
    const rows = people.map((c, i) => ({ id: ids.recipient(), broadcastId: b.id, accountId: b.accountId, contactId: c.id, email: c.email, sender: pickSender(senders, i).address }));
    // In chunks: one insert with tens of thousands of rows overflows the query builder's stack.
    for (let i = 0; i < rows.length; i += 1000) await db.insert(broadcastRecipients).values(rows.slice(i, i + 1000)).onConflictDoNothing();
  }
  const [row] = await db.update(broadcasts).set({ status: people.length ? "sending" : "sent", recipients: people.length, startedAt: new Date(), sentAt: people.length ? null : new Date() }).where(eq(broadcasts.id, b.id)).returning();
  if (people.length) await db.insert(jobs).values({ id: ids.job(), accountId: b.accountId, type: "broadcast.run", payload: { broadcastId: b.id }, runAt: new Date(), maxAttempts: 50 });
  return row!;
}

/** One runner tick: sends a batch sized for the speed, then queues the next tick or finishes. */
export async function run(broadcastId: string): Promise<void> {
  const b = await db.query.broadcasts.findFirst({ where: eq(broadcasts.id, broadcastId) });
  if (!b || b.status !== "sending") return;
  const account = await db.query.accounts.findFirst({ where: (a, { eq }) => eq(a.id, b.accountId) });
  const domain = await getDomain(b.accountId, b.domainId);
  if (!account) return;
  if (ext.mayRun && !(await ext.mayRun(account))) {
    // An extension is holding this account's sends: keep the remaining recipients and look again in an hour.
    await db.insert(jobs).values({ id: ids.job(), accountId: b.accountId, type: "broadcast.run", payload: { broadcastId: b.id }, runAt: new Date(Date.now() + 3_600_000), maxAttempts: 50 });
    return;
  }
  const region = await readyRegion(b.accountId, domain.region);
  const senders = await resolveSenders(b.accountId, b.domainId, b.senders);
  const started = Date.now();
  const maxRate = region.health?.maxSendRate ?? 14;
  const size = batchSize(b.speed, b.recipients, maxRate);
  const pending = await db.query.broadcastRecipients.findMany({ where: and(eq(broadcastRecipients.broadcastId, b.id), eq(broadcastRecipients.status, "pending")), orderBy: asc(broadcastRecipients.createdAt), limit: size });
  const people = pending.length ? await db.query.contacts.findMany({ where: inArray(contacts.id, pending.map((r) => r.contactId)) }) : [];
  const contactById = new Map(people.map((c) => [c.id, c]));

  /** Sends to one recipient. "throttled" leaves them pending for the next tick. */
  const sendOne = async (r: (typeof pending)[number]): Promise<"done" | "throttled"> => {
    const contact = contactById.get(r.contactId);
    if (!contact || !b.topicId || !contact.topics.includes(b.topicId)) {
      await db.update(broadcastRecipients).set({ status: "skipped" }).where(eq(broadcastRecipients.id, r.id));
      return "done";
    }
    const sender = senders.find((s) => s.address === r.sender) ?? senders[0]!;
    try {
      const base = await linkBaseFor(contact.domainId);
      const content = b.templateId ? await renderTemplate(b.accountId, b.templateId, contactVariables(contact, base), [], { raw: CONTACT_RAW }) : { subject: b.subject, html: b.html, text: undefined };
      const html = withUnsubscribeFooter(personaliseHtml(content.html ?? b.html, contact, base), contact, base);
      const email = await emailService.send(account, {
        from: formatFrom(sender.address, domain.fromName),
        to: [contact.email],
        replyTo: b.replyTo ? [b.replyTo] : sender.replyTo ? [sender.replyTo] : undefined,
        subject: personalise(b.subject || content.subject, contact),
        html: b.preheader ? `<span style="display:none;max-height:0;overflow:hidden">${personaliseHtml(b.preheader, contact, base)}</span>${html}` : html,
        text: content.text ? withUnsubscribeText(content.text, contact, base) : undefined,
        headers: await marketingHeaders(account, domain, contact),
        tags: { broadcast: b.id },
        source: "broadcast",
        sourceRef: b.id,
      });
      await db.update(broadcastRecipients).set({ status: "sent", emailId: email.id }).where(eq(broadcastRecipients.id, r.id));
      await db.update(contacts).set({ lastEmailAt: new Date() }).where(eq(contacts.id, contact.id));
      return "done";
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // SES said "slow down": nothing is wrong with this recipient, so they wait for the next tick.
      if (/throttl|rate exceeded|too many requests/i.test(message)) return "throttled";
      await db.update(broadcastRecipients).set({ status: "failed" }).where(eq(broadcastRecipients.id, r.id));
      console.error(`broadcast ${b.id}: ${contact.email}: ${message}`);
      return "done";
    }
  };

  // One slice a second, each within the region's SES rate, sent side by side. The tick stops
  // before the next one starts; whatever it did not reach stays pending.
  const perSecond = sliceSize(maxRate);
  for (let i = 0; i < pending.length; i += perSecond) {
    const sliceStarted = Date.now();
    const results = await Promise.all(pending.slice(i, i + perSecond).map(sendOne));
    if (results.includes("throttled") || Date.now() - started > TICK_SEND_MS) break;
    const wait = 1_000 - (Date.now() - sliceStarted);
    if (wait > 0 && i + perSecond < pending.length) await new Promise((r) => setTimeout(r, wait));
  }

  const [left] = await db.select({ n: count() }).from(broadcastRecipients).where(and(eq(broadcastRecipients.broadcastId, b.id), eq(broadcastRecipients.status, "pending")));
  if ((left?.n ?? 0) > 0) {
    await db.insert(jobs).values({ id: ids.job(), accountId: b.accountId, type: "broadcast.run", payload: { broadcastId: b.id }, runAt: nextTick(started, tickMinutes(b.speed, b.recipients)), maxAttempts: 50 });
  } else {
    await db.update(broadcasts).set({ status: "sent", sentAt: new Date() }).where(eq(broadcasts.id, b.id));
  }
}

async function cancelJobs(broadcastId: string): Promise<void> {
  await db.update(jobs).set({ status: "done" }).where(and(eq(jobs.status, "pending"), inArray(jobs.type, ["broadcast.start", "broadcast.run"]), sql`${jobs.payload}->>'broadcastId' = ${broadcastId}`));
}

export async function cancel(accountId: string, id: string): Promise<Broadcast> {
  const b = await getBroadcast(accountId, id);
  if (b.status !== "scheduled" && b.status !== "sending") throw new ApiError(409, "not_cancelable", `a ${b.status} campaign cannot be canceled`);
  await cancelJobs(id);
  const [row] = await db.update(broadcasts).set({ status: "canceled" }).where(eq(broadcasts.id, id)).returning();
  return row!;
}

export async function duplicate(accountId: string, id: string): Promise<Broadcast> {
  const src = await getBroadcast(accountId, id);
  const [row] = await db.insert(broadcasts).values({
    id: ids.broadcast(), accountId, domainId: src.domainId, name: `${src.name} (copy)`, subject: src.subject, preheader: src.preheader, senders: src.senders,
    speed: src.speed, replyTo: src.replyTo, segmentId: src.segmentId, topicId: src.topicId, templateId: src.templateId, html: src.html, recipients: src.recipients,
  }).returning();
  return row!;
}

/** Sends the current content to one address, outside the audience and without the recipient rows. */
export async function sendTest(account: Account, domainId: string, input: BroadcastInput & { id?: string }, to: string): Promise<Email> {
  await ext.beforeUse?.(account, "Campaigns");
  const domain = await getDomain(account.id, domainId);
  const senders = await resolveSenders(account.id, domainId, input.senders ?? []);
  const content = input.templateId ? await renderTemplate(account.id, input.templateId, {}) : { subject: input.subject ?? "", html: input.html ?? "" };
  return emailService.send(account, {
    from: formatFrom(senders[0]!.address, domain.fromName), to: [to], replyTo: senders[0]!.replyTo ? [senders[0]!.replyTo] : undefined,
    subject: `[Test] ${input.subject || content.subject}`, html: content.html || input.html, tags: { broadcast_test: input.id ?? "draft" }, source: "broadcast", sourceRef: input.id,
  });
}

/** Recipient filters on the broadcast page, each a set of per-recipient statuses. */
export const RECIPIENT_FILTERS = ["scheduled", "sent", "delivered", "opened", "clicked", "bounced", "failed"] as const;
export type RecipientFilter = (typeof RECIPIENT_FILTERS)[number];

/** One recipient's status: "scheduled" until its email exists, then that email's status. */
const recipientStatus = sql<string>`case when ${broadcastRecipients.status} = 'pending' then 'scheduled' when ${emails.status} is not null then ${emails.status}::text when ${broadcastRecipients.status} = 'failed' then 'failed' else 'canceled' end`;

const FILTER_STATUSES: Record<RecipientFilter, string[]> = {
  scheduled: ["scheduled"],
  sent: ["sent", "delayed"],
  delivered: ["delivered", "opened", "clicked"],
  opened: ["opened", "clicked"],
  clicked: ["clicked"],
  bounced: ["bounced", "complained", "rejected"],
  failed: ["failed", "canceled"],
};

/**
 * One page of a broadcast's recipients, with how many match and how many fall in each status
 * filter. Search matches the address or name; `sender` narrows to one From address.
 */
export async function recipients(accountId: string, id: string, f: { q?: string; status?: RecipientFilter; sender?: string } = {}, page = 1, pageSize = 100) {
  await getBroadcast(accountId, id);
  const q = f.q?.trim();
  const base = and(
    eq(broadcastRecipients.broadcastId, id),
    q ? or(ilike(broadcastRecipients.email, `%${q}%`), ilike(contacts.name, `%${q}%`)) : undefined,
    f.sender ? eq(broadcastRecipients.sender, f.sender) : undefined,
  );
  const where = f.status ? and(base, sql`(${recipientStatus}) in (${sql.join(FILTER_STATUSES[f.status].map((s) => sql`${s}`), sql`, `)})`) : base;
  const from = () => db.select({ r: broadcastRecipients, name: contacts.name, status: recipientStatus }).from(broadcastRecipients).leftJoin(contacts, eq(contacts.id, broadcastRecipients.contactId)).leftJoin(emails, eq(emails.id, broadcastRecipients.emailId));
  const countsSql = Object.fromEntries(RECIPIENT_FILTERS.map((k) => [k, sql<number>`count(*) filter (where (${recipientStatus}) in (${sql.join(FILTER_STATUSES[k].map((s) => sql`${s}`), sql`, `)}))::int`]));
  const [rows, [agg]] = await Promise.all([
    from().where(where).orderBy(asc(broadcastRecipients.createdAt), asc(broadcastRecipients.id)).limit(pageSize).offset((page - 1) * pageSize),
    db.select({ all: sql<number>`count(*)::int`, matching: f.status ? sql<number>`count(*) filter (where (${recipientStatus}) in (${sql.join(FILTER_STATUSES[f.status].map((s) => sql`${s}`), sql`, `)}))::int` : sql<number>`count(*)::int`, ...countsSql })
      .from(broadcastRecipients).leftJoin(contacts, eq(contacts.id, broadcastRecipients.contactId)).leftJoin(emails, eq(emails.id, broadcastRecipients.emailId)).where(base),
  ]);
  const { all, matching, ...counts } = agg as Record<string, number>;
  return {
    rows: rows.map((x) => ({ contactId: x.r.contactId, email: x.r.email, name: x.name ?? "", sender: x.r.sender, status: x.status, emailId: x.r.emailId })),
    counts: { all: all ?? 0, ...counts } as Record<RecipientFilter | "all", number>,
    total: matching ?? 0, page, pageSize,
  };
}

/** Delivery counters from the emails the broadcast produced. */
async function stats(b: Broadcast) {
  const [row] = await db
    .select({
      delivered: sql<number>`count(*) filter (where ${emails.status} in ('delivered','opened','clicked'))::int`,
      opened: sql<number>`count(*) filter (where ${emails.status} in ('opened','clicked'))::int`,
      clicked: sql<number>`count(*) filter (where ${emails.status} = 'clicked')::int`,
      bounced: sql<number>`count(*) filter (where ${emails.status} in ('bounced','complained'))::int`,
    })
    .from(emails)
    .where(and(eq(emails.source, "broadcast"), eq(emails.sourceRef, b.id)));
  const [unsub] = b.startedAt
    ? await db.select({ n: count() }).from(broadcastRecipients).innerJoin(contacts, eq(contacts.id, broadcastRecipients.contactId)).where(and(eq(broadcastRecipients.broadcastId, b.id), gt(contacts.unsubscribedAt, b.startedAt)))
    : [{ n: 0 }];
  // Sent counts recipients only, so test sends (same source ref) never inflate it.
  const [sent] = b.startedAt
    ? await db.select({ n: count() }).from(broadcastRecipients).where(and(eq(broadcastRecipients.broadcastId, b.id), eq(broadcastRecipients.status, "sent")))
    : [{ n: 0 }];
  return { sent: sent?.n ?? 0, delivered: row?.delivered ?? 0, opened: row?.opened ?? 0, clicked: row?.clicked ?? 0, bounced: row?.bounced ?? 0, unsubscribed: unsub?.n ?? 0 };
}

export async function serializeBroadcast(b: Broadcast) {
  return {
    id: b.id,
    domainId: b.domainId,
    name: b.name,
    subject: b.subject,
    preheader: b.preheader,
    senders: b.senders,
    speed: b.speed,
    replyTo: b.replyTo,
    segmentId: b.segmentId,
    topicId: b.topicId ?? "",
    templateId: b.templateId,
    html: b.html,
    status: b.status,
    recipients: b.recipients,
    ...(await stats(b)),
    scheduledFor: b.scheduledAt?.toISOString(),
    sentAt: b.sentAt?.toISOString(),
    createdAt: b.createdAt.toISOString(),
  };
}
