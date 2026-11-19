import { and, domains, eq, gt, inboxes, messages, or, threads } from "@openses/db";
import type { Domain, Inbox, Thread } from "@openses/db";
import { getObjectBytes, parseInboundMessage, presignObject, putObject, type ParsedMail, type ReceivedNotification } from "@openses/ses";
import { receivingHost } from "@/lib/addresses";
import { capHtml, capText, htmlToText, stripLargeDataUris } from "@/lib/html";
import { db } from "@/db";
import { emit } from "@/lib/bus";
import { ids } from "@/lib/ids";
import { clientsFor } from "./aws";
import * as webhooks from "./webhooks";

const THREAD_WINDOW_MS = 30 * 86_400_000;

/** `Re: Fwd: Subject` → `subject`, for matching replies without Message-ID headers. */
export function normaliseSubject(subject: string): string {
  return subject.replace(/^(\s*(re|fwd?|aw|wg)\s*:\s*)+/i, "").trim().toLowerCase();
}

/**
 * Handles one `Received` notification from a region's topic: downloads the raw message from
 * the customer's bucket, parses it, files it under the right inbox and thread, and fans out
 * the `email.received` webhook.
 */
export async function handleReceived(accountId: string, region: string, n: ReceivedNotification): Promise<void> {
  const bucket = n.receipt.action.bucketName;
  const key = n.receipt.action.objectKey;
  if (!bucket || !key) return;
  if (n.receipt.spamVerdict?.status === "FAIL" || n.receipt.virusVerdict?.status === "FAIL") return;

  const { s3 } = await clientsFor(accountId, region);
  const mail = await parseInboundMessage(await getObjectBytes(s3, bucket, key));
  const recipients = [...new Set([...n.receipt.recipients, ...mail.to.map((t) => t.address), ...mail.cc.map((t) => t.address)].map((r) => r.toLowerCase()))];

  const target = await resolveInbox(accountId, recipients);
  if (!target) return; // mail to an address without an inbox is kept in the bucket only
  const { inbox, domain, address } = target;
  const mainDomainId = domain.aliasOf ?? domain.id;
  const from = mail.from ?? { address: n.mail.source.toLowerCase(), name: "" };

  const already = mail.messageId ? await db.query.messages.findFirst({ where: and(eq(messages.accountId, accountId), eq(messages.messageId, mail.messageId)) }) : null;
  if (already) return;

  // The thread belongs to whoever a reply should reach: a contact form sends from its own address
  // and names the customer in Reply-To. The message itself keeps its real From.
  const correspondent = mail.replyTo ? { address: mail.replyTo.address, name: mail.replyTo.name || from.name } : from;
  const thread = await findOrCreateThread(accountId, mainDomainId, inbox, correspondent, mail);

  // Attachments (inline images included) go next to the raw message in the customer's bucket;
  // the database keeps metadata only. Bodies are capped so a huge thread never breaks the inbox.
  const prefix = key.replace(/[^/]+$/, "") + `${n.mail.messageId}/`;
  const attachments = [];
  for (const [i, a] of mail.attachments.entries()) {
    const safeName = a.filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || `part-${i}`;
    const attKey = `${prefix}${i}-${safeName}`;
    await putObject(s3, bucket, attKey, a.content, a.contentType);
    attachments.push({ filename: a.filename, size: a.size, contentType: a.contentType, key: attKey, cid: a.cid, inline: a.inline });
  }
  const html = mail.html ? capHtml(stripLargeDataUris(mail.html)) : null;
  const text = capText(mail.text || (mail.html ? htmlToText(mail.html) : ""));
  const snippet = text.replace(/\s+/g, " ").trim().slice(0, 120);
  const [message] = await db.insert(messages).values({
    id: ids.message(), accountId, threadId: thread.id, direction: "in", from: from.address, fromName: from.name,
    to: mail.to.map((t) => t.address), cc: mail.cc.map((t) => t.address), subject: mail.subject, text, html,
    messageId: mail.messageId, inReplyTo: mail.inReplyTo, references: mail.references, s3Bucket: bucket, s3Key: key,
    attachments, occurredAt: mail.date,
  }).returning();
  await db.update(threads).set({ snippet, unread: true, archived: false, lastMessageAt: mail.date, participantName: thread.participantName || correspondent.name }).where(eq(threads.id, thread.id));

  await emit("inbound.received", { accountId, domainId: mainDomainId, inboxId: inbox.id, threadId: thread.id, from: from.address, messageId: message!.id });
  await webhooks.enqueue(accountId, "received", {
    type: "email.received",
    created_at: mail.date.toISOString(),
    data: {
      message_id: message!.id, thread_id: thread.id, inbox_id: inbox.id, domain_id: mainDomainId, to: address,
      from: from.address, from_name: from.name, subject: mail.subject, text, html,
      attachments: await Promise.all(attachments.filter((a) => !a.inline).map(async (a) => ({ filename: a.filename, size: a.size, content_type: a.contentType, url: await presignObject(s3, bucket, a.key) }))),
      raw_url: await presignObject(s3, bucket, key),
      received_at: mail.date.toISOString(),
    },
  }, null);
}

/** The first recipient address that belongs to one of the account's inboxes, on the main domain or an alias. */
async function resolveInbox(accountId: string, recipients: string[]): Promise<{ inbox: Inbox; domain: Domain; address: string } | null> {
  const all = await db.query.domains.findMany({ where: eq(domains.accountId, accountId) });
  for (const address of recipients) {
    const [localPart, host] = address.split("@");
    const domain = all.find((d) => d.name === host) ?? all.find((d) => receivingHost(d) === host);
    if (!domain || !localPart) continue;
    const inbox = await db.query.inboxes.findFirst({ where: and(eq(inboxes.domainId, domain.aliasOf ?? domain.id), eq(inboxes.localPart, localPart)) });
    if (inbox) return { inbox, domain, address };
  }
  return null;
}

/** By In-Reply-To / References first, then by the same correspondent and subject within 30 days, else a new thread. */
async function findOrCreateThread(accountId: string, domainId: string, inbox: Inbox, from: { address: string; name: string }, mail: ParsedMail): Promise<Thread> {
  const refs = [mail.inReplyTo, ...mail.references].filter((x): x is string => !!x);
  if (refs.length) {
    const parent = await db.query.messages.findFirst({ where: and(eq(messages.accountId, accountId), or(...refs.map((r) => eq(messages.messageId, r)))) });
    if (parent) {
      const t = await db.query.threads.findFirst({ where: eq(threads.id, parent.threadId) });
      if (t) return t;
    }
  }
  const subject = normaliseSubject(mail.subject);
  const recent = await db.query.threads.findFirst({
    where: and(eq(threads.inboxId, inbox.id), eq(threads.participantEmail, from.address), gt(threads.lastMessageAt, new Date(Date.now() - THREAD_WINDOW_MS))),
    orderBy: (t, { desc }) => desc(t.lastMessageAt),
  });
  if (recent && normaliseSubject(recent.subject) === subject) return recent;
  const [created] = await db.insert(threads).values({
    id: ids.thread(), accountId, domainId, inboxId: inbox.id, subject: mail.subject || "(no subject)", participantEmail: from.address, participantName: from.name, lastMessageAt: mail.date,
  }).returning();
  return created!;
}
