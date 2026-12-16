import { and, asc, count, desc, emails, eq, ilike, inArray, messages, or, sql, threadDrafts, threads } from "@openses/db";
import type { Account, Domain, Email, Message, MessageAttachment, Thread, ThreadDraft } from "@openses/db";
import { db } from "@/db";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import * as emailService from "./emails";
import { family, getInbox, inboxForAddress, replyAddress } from "./inboxes";
import type { AttachmentInput } from "./emails";
import { env } from "@/env";
import { resolveCidReferences } from "@/lib/html";
import { presignObject, putObject } from "@openses/ses";
import { clientsFor } from "./aws";
import { getDomain } from "./domains";
import * as triage from "./triage";
import { assertSee, threadCondition, type InboxAccess } from "@/auth/inbox-access";

export interface ThreadFilter { inboxId?: string; q?: string; unread?: boolean; archived?: boolean; spam?: boolean; sent?: boolean; drafts?: boolean; limit?: number; offset?: number }

/** When the inbox last sent a message in the thread; null for threads it never wrote in. */
const lastSentAt = sql`(select max(m.occurred_at) from messages m where m.thread_id = ${threads.id} and m.direction = 'out')`;

/** Whether a reply to the thread is written and not sent yet. */
const hasDraft = sql`exists (select 1 from thread_drafts d where d.thread_id = ${threads.id})`;

/**
 * Spam is its own folder: it holds every spam thread, and no other view shows one. Sent holds
 * every conversation the inbox wrote in, archived or not (a new message with no reply too), but
 * not spam. Drafts holds every conversation with an unsent reply, on the same terms.
 */
function threadWhere(access: InboxAccess, accountId: string, domainId: string | string[], f: ThreadFilter) {
  return and(
    eq(threads.accountId, accountId), threadCondition(access), Array.isArray(domainId) ? inArray(threads.domainId, domainId) : eq(threads.domainId, domainId),
    f.sent ? and(eq(threads.spam, false), sql`${lastSentAt} is not null`) : f.drafts ? and(eq(threads.spam, false), hasDraft) : and(eq(threads.spam, !!f.spam), f.spam ? undefined : eq(threads.archived, !!f.archived)),
    f.inboxId ? eq(threads.inboxId, f.inboxId) : undefined,
    f.unread ? eq(threads.unread, true) : undefined,
    f.q ? or(ilike(threads.subject, `%${f.q}%`), ilike(threads.participantEmail, `%${f.q}%`), ilike(threads.participantName, `%${f.q}%`)) : undefined,
  );
}

/** Threads of one domain, or of several, most recent first. */
export async function listThreads(access: InboxAccess, accountId: string, domainId: string | string[], f: ThreadFilter = {}): Promise<Thread[]> {
  // Sent is ordered by the last message sent, not the last one received.
  const order = f.sent ? [sql`${lastSentAt} desc`, desc(threads.id)] : [desc(threads.lastMessageAt), desc(threads.id)];
  return db.select().from(threads).where(threadWhere(access, accountId, domainId, f)).orderBy(...order).limit(f.limit ?? 200).offset(f.offset ?? 0);
}

/** One page of a domain's threads, most recent first, with how many match in all. */
/** How many threads each folder holds, for the folder list of the mail menu. Inbox counts unread ones. */
export async function folderCounts(access: InboxAccess, accountId: string, domainId: string | string[], f: Pick<ThreadFilter, "inboxId">) {
  const n = async (g: ThreadFilter) => (await db.select({ n: count() }).from(threads).where(threadWhere(access, accountId, domainId, { ...f, ...g })))[0]?.n ?? 0;
  const [unread, sent, drafts, archived, spam] = await Promise.all([n({ unread: true }), n({ sent: true }), n({ drafts: true }), n({ archived: true }), n({ spam: true })]);
  return { unread, sent, drafts, archived, spam };
}

export async function pageThreads(access: InboxAccess, accountId: string, domainId: string | string[], f: ThreadFilter, page: number, pageSize: number): Promise<{ rows: Thread[]; total: number }> {
  const [rows, [t]] = await Promise.all([
    listThreads(access, accountId, domainId, { ...f, limit: pageSize, offset: (page - 1) * pageSize }),
    db.select({ n: count() }).from(threads).where(threadWhere(access, accountId, domainId, f)),
  ]);
  return { rows, total: t?.n ?? 0 };
}

/** A thread the access reaches, with its messages and unsent reply; threads of other inboxes are not found. */
export async function getThread(access: InboxAccess, accountId: string, id: string): Promise<{ thread: Thread; messages: Message[]; delivery: Map<string, Delivery>; draft: ThreadDraft | null }> {
  const thread = await db.query.threads.findFirst({ where: and(eq(threads.id, id), eq(threads.accountId, accountId)) });
  if (!thread) throw ApiError.notFound("thread");
  assertSee(access, thread.inboxId);
  const rows = await db.query.messages.findMany({ where: eq(messages.threadId, id), orderBy: asc(messages.occurredAt) });
  return { thread, messages: rows, delivery: await deliveryOf(rows), draft: (await draftsOf([id])).get(id) ?? null };
}

/** The unsent replies of these threads, by thread id. */
export async function draftsOf(threadIds: string[]): Promise<Map<string, ThreadDraft>> {
  if (!threadIds.length) return new Map();
  const rows = await db.select().from(threadDrafts).where(inArray(threadDrafts.threadId, threadIds));
  return new Map(rows.map((d) => [d.threadId, d]));
}

export const DRAFT_MAX = 200_000;

export interface DraftInput { text: string; html?: string; source?: "user" | "ai"; authorId?: string | null; /** For source "ai": replace a draft a person wrote. */ replace?: boolean }

/**
 * Keeps a reply to the thread without sending it, replacing the one kept before: a thread has one
 * draft, and whoever reaches the thread sees and may finish it. Saving an empty reply removes it.
 */
export async function saveDraft(access: InboxAccess, accountId: string, threadId: string, input: DraftInput): Promise<ThreadDraft | null> {
  const { thread } = await getThread(access, accountId, threadId);
  if (!input.text.trim()) {
    await db.delete(threadDrafts).where(eq(threadDrafts.threadId, thread.id));
    return null;
  }
  if (input.source === "ai" && !input.replace) {
    const [kept] = await db.select().from(threadDrafts).where(eq(threadDrafts.threadId, thread.id));
    if (kept && kept.source === "user") throw ApiError.badRequest("draft_exists", "someone is already writing a reply to this conversation; pass replace to overwrite their draft");
  }
  const values = { text: input.text, html: input.html ?? null, source: input.source ?? "user" as const, authorId: input.authorId ?? null };
  const [row] = await db.insert(threadDrafts).values({ threadId: thread.id, accountId, ...values })
    .onConflictDoUpdate({ target: threadDrafts.threadId, set: { ...values, updatedAt: new Date() } }).returning();
  return row!;
}

export async function discardDraft(access: InboxAccess, accountId: string, threadId: string): Promise<void> {
  const { thread } = await getThread(access, accountId, threadId);
  await db.delete(threadDrafts).where(eq(threadDrafts.threadId, thread.id));
}

export type Delivery = { status: Email["status"]; at: string | null; detail: string | null };

/**
 * Where each sent message stands with the receiving server: the email's status and its latest
 * event (a deferral's reason, a bounce's diagnostic), keyed by email id.
 */
async function deliveryOf(rows: Message[]): Promise<Map<string, Delivery>> {
  const ids = rows.flatMap((m) => (m.emailId ? [m.emailId] : []));
  if (!ids.length) return new Map();
  const sent = await db.select({ id: emails.id, status: emails.status, error: emails.error, timeline: emails.timeline }).from(emails).where(inArray(emails.id, ids));
  return new Map(sent.map((e) => {
    const last = e.timeline.findLast((t) => !t.automatic);
    return [e.id, { status: e.status, at: last?.at ?? null, detail: e.error ?? last?.detail ?? null }];
  }));
}

/** Opening a thread marks it read. */
export async function openThread(access: InboxAccess, accountId: string, id: string) {
  const result = await getThread(access, accountId, id);
  if (result.thread.unread) await db.update(threads).set({ unread: false }).where(eq(threads.id, id));
  return { ...result, thread: { ...result.thread, unread: false } };
}

/**
 * Marking a thread spam by hand moves it and nothing more. Taking it out of spam also teaches
 * triage: the sender goes on the allowed list, so the same mistake is not made twice.
 */
export async function updateThread(access: InboxAccess, accountId: string, id: string, patch: Partial<Pick<Thread, "unread" | "archived" | "label" | "spam">>): Promise<Thread> {
  if (access.kind === "mailbox" && patch.label !== undefined) throw ApiError.forbidden("labels are not available for mailbox users");
  const { thread } = await getThread(access, accountId, id);
  const rescued = patch.spam === false && thread.spam;
  const [row] = await db.update(threads).set({ ...patch, ...(patch.spam ? { unread: false } : {}), ...(rescued ? { archived: false, triage: null } : {}) }).where(eq(threads.id, id)).returning();
  if (rescued) await triage.allowSenderOf(thread);
  return row!;
}

/** Moves the thread to spam and refuses later mail from its sender. */
export async function blockSender(access: InboxAccess, accountId: string, id: string): Promise<{ thread: Thread; blocked: string | null }> {
  const { thread } = await getThread(access, accountId, id);
  const blocked = await triage.blockSenderOf(thread);
  const [row] = await db.update(threads).set({ spam: true, unread: false }).where(eq(threads.id, id)).returning();
  return { thread: row!, blocked };
}

/** The address of ours the correspondent last wrote to, so replies come from the same alias. */
function ourAddress(rows: Message[], fallback: string, hosts: Set<string>): string {
  const lastIn = [...rows].reverse().find((m) => m.direction === "in");
  const hit = lastIn ? [...lastIn.to, ...lastIn.cc].find((a) => hosts.has(a.split("@")[1] ?? "")) : undefined;
  return hit ?? fallback;
}

/**
 * Keeps a copy of the files an inbox sent, next to received mail in the customer's bucket, so the
 * conversation can open them again. Without a bucket, or if a copy fails, the names and sizes remain.
 */
async function storeSentAttachments(account: Account, domain: Domain, messageId: string, files: AttachmentInput[] = []): Promise<{ s3Bucket: string | null; attachments: MessageAttachment[] }> {
  const meta = files.map((f) => ({ filename: f.filename, size: Buffer.from(f.content, "base64").byteLength, contentType: f.contentType ?? "application/octet-stream" }));
  const bucket = domain.inboundBucket;
  if (!bucket || !files.length) return { s3Bucket: null, attachments: meta };
  try {
    const { s3 } = await clientsFor(account.id, domain.region);
    const attachments = await Promise.all(files.map(async (f, i) => {
      const key = `sent/${messageId}/${i}-${f.filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || `part-${i}`}`;
      await putObject(s3, bucket, key, Buffer.from(f.content, "base64"), meta[i]!.contentType);
      return { ...meta[i]!, key };
    }));
    return { s3Bucket: bucket, attachments };
  } catch (err) {
    console.error("storing sent attachments failed", err);
    return { s3Bucket: null, attachments: meta };
  }
}

/** SES refuses a header value longer than 995 characters; this leaves room to spare. */
const HEADER_MAX = 900;

/**
 * The References header for a reply to the message whose chain is `ids`, oldest first. A long
 * conversation does not fit in one header, so it keeps the first message and as many of the
 * latest as fit: the two ends are what mail clients thread by.
 */
export function referencesHeader(ids: string[]): string {
  const chain = ids.filter((id) => id && id.length <= HEADER_MAX);
  if (chain.join(" ").length <= HEADER_MAX) return chain.join(" ");
  const first = chain[0]!;
  const latest: string[] = [];
  let length = first.length;
  for (const id of chain.slice(1).reverse()) {
    if (length + 1 + id.length > HEADER_MAX) break;
    latest.unshift(id);
    length += 1 + id.length;
  }
  return [first, ...latest].join(" ");
}

/**
 * Replies as the inbox: In-Reply-To and References point at the last message so mail clients
 * keep the conversation together, and the inbox reply-to is set.
 */
export async function reply(access: InboxAccess, account: Account, threadId: string, input: { text: string; html?: string; attachments?: AttachmentInput[] }): Promise<Thread> {
  const { thread, messages: rows } = await getThread(access, account.id, threadId);
  const inbox = await getInbox(account.id, thread.inboxId);
  const { main, aliases } = await family(account.id, thread.domainId);
  const hosts = new Set([main, ...aliases].map((d) => d.name));
  const from = ourAddress(rows, `${inbox.localPart}@${main.name}`, hosts);
  const last = [...rows].reverse().find((m) => m.messageId);
  const headers: Record<string, string> = {};
  if (last?.messageId && last.messageId.length <= HEADER_MAX) {
    headers["In-Reply-To"] = last.messageId;
    headers.References = referencesHeader([...last.references, last.messageId]);
  }
  const subject = /^re:/i.test(thread.subject) ? thread.subject : `Re: ${thread.subject}`;
  const email = await emailService.send(account, {
    from: `${inbox.name} <${from}>`, to: [thread.participantEmail], replyTo: [replyAddress(inbox, from, [main, ...aliases])], subject,
    text: input.text, html: input.html, headers, attachments: input.attachments, source: "inbox", sourceRef: thread.id,
  });
  const messageId = ids.message();
  await db.insert(messages).values({
    id: messageId, accountId: account.id, threadId: thread.id, direction: "out", from, fromName: inbox.name, to: [thread.participantEmail], subject,
    text: input.text, html: input.html ?? null, messageId: email.sesMessageId ? `<${email.sesMessageId}@${email.region}.amazonses.com>` : null,
    inReplyTo: last?.messageId ?? null, references: last?.messageId ? [...last.references, last.messageId] : [], emailId: email.id,
    ...(await storeSentAttachments(account, main, messageId, input.attachments)),
  });
  // The reply is sent: what was kept of it is no longer a draft.
  await db.delete(threadDrafts).where(eq(threadDrafts.threadId, thread.id));
  const [row] = await db.update(threads).set({ snippet: input.text.replace(/\s+/g, " ").trim().slice(0, 120), lastMessageAt: new Date(), unread: false, archived: false, spam: false }).where(eq(threads.id, thread.id)).returning();
  return row!;
}

/**
 * Sends the whole conversation to someone else as one email from the inbox. The forward shows in
 * the email log; the thread itself stays between the inbox and its correspondent.
 */
export async function forward(access: InboxAccess, account: Account, threadId: string, input: { to: string; note?: string }): Promise<void> {
  const { thread, messages: rows } = await getThread(access, account.id, threadId);
  const inbox = await getInbox(account.id, thread.inboxId);
  const { main, aliases } = await family(account.id, thread.domainId);
  const from = ourAddress(rows, `${inbox.localPart}@${main.name}`, new Set([main, ...aliases].map((d) => d.name)));
  const parts = rows.map((m) => [`From: ${m.fromName ? `${m.fromName} <${m.from}>` : m.from}`, `Date: ${m.occurredAt.toUTCString()}`, `To: ${m.to.join(", ")}`, "", m.text.trim()].join("\n"));
  const text = [input.note?.trim(), "---------- Forwarded conversation ----------", `Subject: ${thread.subject}`, ...parts].filter(Boolean).join("\n\n");
  await emailService.send(account, {
    from: `${inbox.name} <${from}>`, to: [emailService.addressOf(input.to)], replyTo: [replyAddress(inbox, from, [main, ...aliases])],
    subject: /^fwd?:/i.test(thread.subject) ? thread.subject : `Fwd: ${thread.subject}`, text, source: "inbox", sourceRef: thread.id,
  });
}

export interface ComposeInput { from?: string; to: string; cc?: string[]; bcc?: string[]; subject: string; text: string; html?: string; attachments?: AttachmentInput[] }

/** A new conversation started from an inbox (or one of its alias addresses). */
export async function compose(access: InboxAccess, account: Account, inboxId: string, input: ComposeInput): Promise<Thread> {
  assertSee(access, inboxId, "inbox");
  const inbox = await getInbox(account.id, inboxId);
  const { main, aliases } = await family(account.id, inbox.domainId);
  let from = `${inbox.localPart}@${main.name}`;
  if (input.from) {
    const owner = await inboxForAddress(account.id, input.from);
    if (!owner || owner.inbox.id !== inbox.id) throw ApiError.badRequest("invalid_from", `${input.from} does not belong to this inbox`);
    from = input.from.toLowerCase();
  }
  const to = emailService.addressOf(input.to);
  const email = await emailService.send(account, {
    from: `${inbox.name} <${from}>`, to: [to], cc: input.cc, bcc: input.bcc, replyTo: [replyAddress(inbox, from, [main, ...aliases])], subject: input.subject,
    text: input.text, html: input.html, attachments: input.attachments, source: "inbox",
  });
  const [thread] = await db.insert(threads).values({
    id: ids.thread(), accountId: account.id, domainId: main.id, inboxId: inbox.id, subject: input.subject, participantEmail: to, participantName: "",
    snippet: input.text.replace(/\s+/g, " ").trim().slice(0, 120), lastMessageAt: new Date(),
  }).returning();
  await db.update(emailService.emailsTable).set({ sourceRef: thread!.id }).where(eq(emailService.emailsTable.id, email.id));
  const messageId = ids.message();
  await db.insert(messages).values({
    id: messageId, accountId: account.id, threadId: thread!.id, direction: "out", from, fromName: inbox.name, to: [to], cc: input.cc ?? [], subject: input.subject,
    text: input.text, html: input.html ?? null, messageId: email.sesMessageId ? `<${email.sesMessageId}@${email.region}.amazonses.com>` : null, emailId: email.id,
    ...(await storeSentAttachments(account, main, messageId, input.attachments)),
  });
  return thread!;
}

export function serializeDraft(d: ThreadDraft) {
  return { text: d.text, html: d.html ?? undefined, source: d.source, updatedAt: d.updatedAt.toISOString() };
}

/** For a list row: that the thread has a draft and how it starts, without the whole body. */
export function draftSummary(d: ThreadDraft) {
  return { text: d.text.replace(/\s+/g, " ").trim().slice(0, 120), source: d.source, updatedAt: d.updatedAt.toISOString() };
}

/** `restricted` (mailbox users) leaves out labels and triage, which they do not have. */
export function serializeThread(t: Thread, rows: Message[] = [], delivery: Map<string, Delivery> = new Map(), restricted = false, draft?: ReturnType<typeof serializeDraft> | ReturnType<typeof draftSummary> | null) {
  return {
    id: t.id,
    domainId: t.domainId,
    inboxId: t.inboxId,
    subject: t.subject,
    participants: [t.participantName || t.participantEmail.split("@")[0] || t.participantEmail],
    participantEmail: t.participantEmail,
    snippet: t.snippet,
    unread: t.unread,
    archived: t.archived,
    label: restricted ? undefined : t.label ?? undefined,
    spam: t.spam,
    triage: restricted ? undefined : t.triage ?? undefined,
    updatedAt: t.lastMessageAt.toISOString(),
    draft: draft ?? undefined,
    messages: rows.map((m) => ({
      id: m.id, from: m.from, fromName: m.fromName, to: m.to.join(", "), cc: m.cc.length ? m.cc.join(", ") : undefined, at: m.occurredAt.toISOString(),
      text: m.text,
      // Inline images point at the attachment route, which redirects to a short-lived link into the bucket.
      html: m.html ? resolveCidReferences(m.html, (cid) => { const i = m.attachments.findIndex((a) => a.cid === cid); return i >= 0 ? attachmentUrl(m.threadId, m.id, i) : null; }) : undefined,
      direction: m.direction,
      attachments: m.attachments.map((a, i) => ({ filename: a.filename, size: a.size, contentType: a.contentType, inline: !!a.inline, url: a.key ? attachmentUrl(m.threadId, m.id, i) : undefined })),
      emailId: m.emailId ?? undefined,
      delivery: m.emailId ? delivery.get(m.emailId) : undefined,
    })),
  };
}

export function attachmentUrl(threadId: string, messageId: string, index: number): string {
  return `${env.API_URL}/api/app/threads/${threadId}/messages/${messageId}/attachments/${index}`;
}

/** A short-lived link to one stored attachment of a message; `download` makes the browser save it. */
export async function attachmentLink(access: InboxAccess, accountId: string, threadId: string, messageId: string, index: number, download = false): Promise<string> {
  const { thread, messages: rows } = await getThread(access, accountId, threadId);
  const m = rows.find((x) => x.id === messageId);
  const a = m?.attachments[index];
  if (!m || !a?.key || !m.s3Bucket) throw ApiError.notFound("attachment");
  const domain = await getDomain(accountId, thread.domainId);
  const { s3 } = await clientsFor(accountId, domain.region);
  return presignObject(s3, m.s3Bucket, a.key, 600, download ? a.filename : undefined);
}
