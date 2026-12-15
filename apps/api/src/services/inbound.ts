import { and, domains, eq, gt, inArray, inboxes, messages, sql, threads } from "@openses/db";
import type { Domain, Inbox, MessageAttachment, Thread } from "@openses/db";
import { getObjectBytes, parseInboundMessage, presignObject, putObject, type ParsedMail, type ReceivedNotification } from "@openses/ses";
import { receivingHost } from "@/lib/addresses";
import { capHtml, capText, htmlToText, stripLargeDataUris } from "@/lib/html";
import { db } from "@/db";
import { emit } from "@/lib/bus";
import { ids } from "@/lib/ids";
import { clientsFor } from "./aws";
import * as triage from "./triage";
import * as webhooks from "./webhooks";
import * as push from "./push";

const THREAD_WINDOW_MS = 30 * 86_400_000;

/** `Re: Fwd: Subject` → `subject`, for matching replies without Message-ID headers. */
export function normaliseSubject(subject: string): string {
  return subject.replace(/^(\s*(re|fwd?|aw|wg)\s*:\s*)+/i, "").trim().toLowerCase();
}

/**
 * Handles one `Received` notification from a region's topic: downloads the raw message from
 * the customer's bucket, parses it, files it under every inbox it is addressed to (one thread
 * each), and fans out one `email.received` webhook per inbox.
 */
export async function handleReceived(accountId: string, region: string, n: ReceivedNotification): Promise<void> {
  const bucket = n.receipt.action.bucketName;
  const key = n.receipt.action.objectKey;
  if (!bucket || !key) return;
  if (n.receipt.spamVerdict?.status === "FAIL" || n.receipt.virusVerdict?.status === "FAIL") return;

  const { s3 } = await clientsFor(accountId, region);
  const mail = await parseInboundMessage(await getObjectBytes(s3, bucket, key));
  const recipients = [...new Set([...n.receipt.recipients, ...mail.to.map((t) => t.address), ...mail.cc.map((t) => t.address)].map((r) => r.toLowerCase()))];

  const targets = await resolveInboxes(accountId, recipients);
  if (!targets.length) return; // mail to an address without an inbox is kept in the bucket only
  const from = mail.from ?? { address: n.mail.source.toLowerCase(), name: "" };
  // Mail from a blocked sender is not filed; like other unfiled mail, the raw message stays in the bucket.
  if (await triage.isBlocked(accountId, from.address)) return;

  // One email to several inboxes arrives once per receiving domain, and each arrival names every
  // recipient: file it in each inbox that does not have it yet.
  const inboxIds = targets.map((t) => t.inbox.id);
  const pending = [];
  for (const target of targets) if (!(await alreadyFiled(db, target.inbox.id, mail.messageId))) pending.push(target);
  if (!pending.length) return;

  // The thread belongs to whoever a reply should reach: a contact form sends from its own address
  // and names the customer in Reply-To. The message itself keeps its real From.
  const correspondent = mail.replyTo ? { address: mail.replyTo.address, name: mail.replyTo.name || from.name } : from;

  // Attachments (inline images included) go next to the raw message in the customer's bucket;
  // the database keeps metadata only. Bodies are capped so a huge thread never breaks the inbox.
  const prefix = key.replace(/[^/]+$/, "") + `${n.mail.messageId}/`;
  const attachments: Array<MessageAttachment & { key: string }> = [];
  for (const [i, a] of mail.attachments.entries()) {
    const safeName = a.filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || `part-${i}`;
    const attKey = `${prefix}${i}-${safeName}`;
    await putObject(s3, bucket, attKey, a.content, a.contentType);
    attachments.push({ filename: a.filename, size: a.size, contentType: a.contentType, key: attKey, cid: a.cid, inline: a.inline });
  }
  const html = mail.html ? capHtml(stripLargeDataUris(mail.html)) : null;
  const text = capText(mail.text || (mail.html ? htmlToText(mail.html) : ""));
  const snippet = text.replace(/\s+/g, " ").trim().slice(0, 120);

  for (const { inbox, domain, address } of pending) {
    const mainDomainId = domain.aliasOf ?? domain.id;
    // Two arrivals of the same email can be handled at the same moment: the lock makes the second
    // wait, then see the first one's copy and skip.
    const filed = await db.transaction(async (tx) => {
      if (mail.messageId) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`${inbox.id}:${mail.messageId}`}, 0))`);
      if (await alreadyFiled(tx, inbox.id, mail.messageId)) return null;
      const thread = await findOrCreateThread(tx, accountId, mainDomainId, inbox, inboxIds, correspondent, mail);
      const [message] = await tx.insert(messages).values({
        id: ids.message(), accountId, threadId: thread.id, direction: "in", from: from.address, fromName: from.name,
        to: mail.to.map((t) => t.address), cc: mail.cc.map((t) => t.address), subject: mail.subject, text, html,
        messageId: mail.messageId, inReplyTo: mail.inReplyTo, references: mail.references, s3Bucket: bucket, s3Key: key,
        attachments, occurredAt: mail.date,
      }).returning();
      await tx.update(threads).set({ snippet, unread: true, archived: false, lastMessageAt: mail.date, participantName: thread.participantName || correspondent.name }).where(eq(threads.id, thread.id));
      return { thread, message: message! };
    });
    if (!filed) continue;
    const { thread, message } = filed;

    await emit("inbound.received", { accountId, domainId: mainDomainId, inboxId: inbox.id, threadId: thread.id, from: from.address, messageId: message.id });
    // A private inbox's mail is read by the people assigned to it only, so it is not sent to the account's webhooks.
    if (!inbox.private) await webhooks.enqueue(accountId, "received", {
      type: "email.received",
      created_at: mail.date.toISOString(),
      data: {
        message_id: message.id, thread_id: thread.id, inbox_id: inbox.id, domain_id: mainDomainId, to: address,
        from: from.address, from_name: from.name, subject: mail.subject, text, html,
        attachments: await Promise.all(attachments.filter((a) => !a.inline).map(async (a) => ({ filename: a.filename, size: a.size, content_type: a.contentType, url: await presignObject(s3, bucket, a.key) }))),
        raw_url: await presignObject(s3, bucket, key),
        received_at: mail.date.toISOString(),
      },
    }, null);
    // Last, so a slow model never holds up filing the message or its webhook.
    await triage.onReceived(accountId, thread.id);
    // The people the inbox is assigned to get a push on their phones, unless triage moved it out of the inbox.
    const current = await db.query.threads.findFirst({ where: eq(threads.id, thread.id) });
    if (current) await push.notifyReceived(inbox, current, from, mail.subject);
  }
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Whether this inbox already holds the email with this Message-ID. An email without one is always filed. */
async function alreadyFiled(q: typeof db | Tx, inboxId: string, messageId: string | null | undefined): Promise<boolean> {
  if (!messageId) return false;
  const [row] = await q.select({ id: messages.id }).from(messages).innerJoin(threads, eq(threads.id, messages.threadId))
    .where(and(eq(threads.inboxId, inboxId), eq(messages.messageId, messageId), eq(messages.direction, "in"))).limit(1);
  return !!row;
}

/** Every inbox of the account that one of the recipient addresses belongs to, on the main domain or an alias, each once. */
async function resolveInboxes(accountId: string, recipients: string[]): Promise<Array<{ inbox: Inbox; domain: Domain; address: string }>> {
  const all = await db.query.domains.findMany({ where: eq(domains.accountId, accountId) });
  const found = new Map<string, { inbox: Inbox; domain: Domain; address: string }>();
  for (const address of recipients) {
    const [localPart, host] = address.split("@");
    const domain = all.find((d) => d.name === host) ?? all.find((d) => receivingHost(d) === host);
    if (!domain || !localPart) continue;
    const inbox = await db.query.inboxes.findFirst({ where: and(eq(inboxes.domainId, domain.aliasOf ?? domain.id), eq(inboxes.localPart, localPart)) });
    if (inbox && !found.has(inbox.id)) found.set(inbox.id, { inbox, domain, address });
  }
  return [...found.values()];
}

/**
 * By In-Reply-To / References first, then by the same correspondent and subject within 30 days,
 * else a new thread. A reply joins the conversation in its own inbox; one found in another inbox
 * is used only when that inbox is not getting its own copy of this email (`inboxIds`).
 */
async function findOrCreateThread(tx: Tx, accountId: string, domainId: string, inbox: Inbox, inboxIds: string[], from: { address: string; name: string }, mail: ParsedMail): Promise<Thread> {
  const refs = [mail.inReplyTo, ...mail.references].filter((x): x is string => !!x);
  if (refs.length) {
    const parents = await tx.select({ thread: threads }).from(messages).innerJoin(threads, eq(threads.id, messages.threadId))
      .where(and(eq(messages.accountId, accountId), inArray(messages.messageId, refs)));
    const own = parents.find((p) => p.thread.inboxId === inbox.id) ?? parents.find((p) => !inboxIds.includes(p.thread.inboxId));
    if (own) return own.thread;
  }
  const subject = normaliseSubject(mail.subject);
  const recent = await tx.query.threads.findFirst({
    where: and(eq(threads.inboxId, inbox.id), eq(threads.participantEmail, from.address), gt(threads.lastMessageAt, new Date(Date.now() - THREAD_WINDOW_MS))),
    orderBy: (t, { desc }) => desc(t.lastMessageAt),
  });
  if (recent && normaliseSubject(recent.subject) === subject) return recent;
  const [created] = await tx.insert(threads).values({
    id: ids.thread(), accountId, domainId, inboxId: inbox.id, subject: mail.subject || "(no subject)", participantEmail: from.address, participantName: from.name, lastMessageAt: mail.date,
  }).returning();
  return created!;
}
