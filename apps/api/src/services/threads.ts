import { and, asc, count, desc, emails, eq, ilike, inArray, messages, or, threads } from "@openses/db";
import type { Account, Domain, Email, Message, MessageAttachment, Thread } from "@openses/db";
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

export interface ThreadFilter { inboxId?: string; q?: string; unread?: boolean; archived?: boolean; limit?: number; offset?: number }

function threadWhere(accountId: string, domainId: string | string[], f: ThreadFilter) {
  return and(
    eq(threads.accountId, accountId), Array.isArray(domainId) ? inArray(threads.domainId, domainId) : eq(threads.domainId, domainId), eq(threads.archived, !!f.archived),
    f.inboxId ? eq(threads.inboxId, f.inboxId) : undefined,
    f.unread ? eq(threads.unread, true) : undefined,
    f.q ? or(ilike(threads.subject, `%${f.q}%`), ilike(threads.participantEmail, `%${f.q}%`), ilike(threads.participantName, `%${f.q}%`)) : undefined,
  );
}

/** Threads of one domain, or of several, most recent first. */
export async function listThreads(accountId: string, domainId: string | string[], f: ThreadFilter = {}): Promise<Thread[]> {
  return db.query.threads.findMany({ where: threadWhere(accountId, domainId, f), orderBy: [desc(threads.lastMessageAt), desc(threads.id)], limit: f.limit ?? 200, offset: f.offset });
}

/** One page of a domain's threads, most recent first, with how many match in all. */
export async function pageThreads(accountId: string, domainId: string, f: ThreadFilter, page: number, pageSize: number): Promise<{ rows: Thread[]; total: number }> {
  const [rows, [t]] = await Promise.all([
    listThreads(accountId, domainId, { ...f, limit: pageSize, offset: (page - 1) * pageSize }),
    db.select({ n: count() }).from(threads).where(threadWhere(accountId, domainId, f)),
  ]);
  return { rows, total: t?.n ?? 0 };
}

export async function getThread(accountId: string, id: string): Promise<{ thread: Thread; messages: Message[]; delivery: Map<string, Delivery> }> {
  const thread = await db.query.threads.findFirst({ where: and(eq(threads.id, id), eq(threads.accountId, accountId)) });
  if (!thread) throw ApiError.notFound("thread");
  const rows = await db.query.messages.findMany({ where: eq(messages.threadId, id), orderBy: asc(messages.occurredAt) });
  return { thread, messages: rows, delivery: await deliveryOf(rows) };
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
    const last = e.timeline.at(-1);
    return [e.id, { status: e.status, at: last?.at ?? null, detail: e.error ?? last?.detail ?? null }];
  }));
}

/** Opening a thread marks it read. */
export async function openThread(accountId: string, id: string) {
  const result = await getThread(accountId, id);
  if (result.thread.unread) await db.update(threads).set({ unread: false }).where(eq(threads.id, id));
  return { ...result, thread: { ...result.thread, unread: false } };
}

export async function updateThread(accountId: string, id: string, patch: Partial<Pick<Thread, "unread" | "archived" | "label">>): Promise<Thread> {
  await getThread(accountId, id);
  const [row] = await db.update(threads).set(patch).where(eq(threads.id, id)).returning();
  return row!;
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

/**
 * Replies as the inbox: In-Reply-To and References point at the last message so mail clients
 * keep the conversation together, and the inbox reply-to is set.
 */
export async function reply(account: Account, threadId: string, input: { text: string; html?: string; attachments?: AttachmentInput[] }): Promise<Thread> {
  const { thread, messages: rows } = await getThread(account.id, threadId);
  const inbox = await getInbox(account.id, thread.inboxId);
  const { main, aliases } = await family(account.id, thread.domainId);
  const hosts = new Set([main, ...aliases].map((d) => d.name));
  const from = ourAddress(rows, `${inbox.localPart}@${main.name}`, hosts);
  const last = [...rows].reverse().find((m) => m.messageId);
  const headers: Record<string, string> = {};
  if (last?.messageId) {
    headers["In-Reply-To"] = last.messageId;
    headers.References = [...last.references, last.messageId].slice(-20).join(" ");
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
  const [row] = await db.update(threads).set({ snippet: input.text.replace(/\s+/g, " ").trim().slice(0, 120), lastMessageAt: new Date(), unread: false, archived: false }).where(eq(threads.id, thread.id)).returning();
  return row!;
}

/**
 * Sends the whole conversation to someone else as one email from the inbox. The forward shows in
 * the email log; the thread itself stays between the inbox and its correspondent.
 */
export async function forward(account: Account, threadId: string, input: { to: string; note?: string }): Promise<void> {
  const { thread, messages: rows } = await getThread(account.id, threadId);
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
export async function compose(account: Account, inboxId: string, input: ComposeInput): Promise<Thread> {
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

export function serializeThread(t: Thread, rows: Message[] = [], delivery: Map<string, Delivery> = new Map()) {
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
    label: t.label ?? undefined,
    updatedAt: t.lastMessageAt.toISOString(),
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
export async function attachmentLink(accountId: string, threadId: string, messageId: string, index: number, download = false): Promise<string> {
  const { thread, messages: rows } = await getThread(accountId, threadId);
  const m = rows.find((x) => x.id === messageId);
  const a = m?.attachments[index];
  if (!m || !a?.key || !m.s3Bucket) throw ApiError.notFound("attachment");
  const domain = await getDomain(accountId, thread.domainId);
  const { s3 } = await clientsFor(accountId, domain.region);
  return presignObject(s3, m.s3Bucket, a.key, 600, download ? a.filename : undefined);
}
