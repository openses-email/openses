import { z } from "zod";
import type { Domain, Inbox } from "@openses/db";
import { splitAddresses } from "@/lib/addresses";
import { ApiError } from "@/lib/errors";
import { splitQuoted } from "@/lib/quoted";
import * as inboxes from "@/services/inboxes";
import * as threads from "@/services/threads";
import { assertDomain, mainDomains } from "@/auth/scope";
import { READ, WRITE, type Ctx, tool } from "./tool";
import { keyAccess } from "@/auth/inbox-access";

type ThreadRow = ReturnType<typeof threads.serializeThread>;

const addressOf = (inbox: Inbox, mains: Domain[]) => `${inbox.localPart}@${mains.find((d) => d.id === inbox.domainId)?.name ?? ""}`;

/** Every inbox the key reaches (optionally of one domain), by id. */
async function inboxesOf(ctx: Ctx, domain?: string) {
  const mains = await mainDomains(ctx, domain);
  const access = await keyAccess(ctx);
  const rows = (await Promise.all(mains.map((d) => inboxes.listInboxes(ctx.account.id, d.id, access)))).flat();
  return { mains, rows, address: new Map(rows.map((i) => [i.id, addressOf(i, mains)])) };
}

/** An inbox named by id or by one of its addresses. */
async function inboxFor(ctx: Ctx, ref: string): Promise<Inbox> {
  const inbox = ref.includes("@") ? (await inboxes.inboxForAddress(ctx.account.id, ref.trim()))?.inbox : await inboxes.getInbox(ctx.account.id, ref);
  // Private inboxes belong to the people assigned to them; API keys never reach them.
  if (!inbox || inbox.private) throw ApiError.badRequest("inbox_not_found", `${ref} is not an inbox of this account; inboxes_list shows them`);
  await assertDomain(ctx, inbox.domainId, "inbox");
  return inbox;
}

const threadSummary = (t: ThreadRow, inbox?: string) => ({
  id: t.id, subject: t.subject, with: t.participantEmail, with_name: t.participants[0] ?? null, inbox: inbox ?? null,
  snippet: t.snippet, unread: t.unread, archived: t.archived, spam: t.spam, label: t.label ?? null, updated_at: t.updatedAt,
});

async function summaryOf(ctx: Ctx, t: ThreadRow) {
  const inbox = await inboxes.getInbox(ctx.account.id, t.inboxId).catch(() => null);
  return threadSummary(t, inbox ? addressOf(inbox, await mainDomains(ctx)) : undefined);
}

const threadId = z.string().describe("Thread id, thr_…");

/** A kept reply as tools show it. `by` is who wrote it: "ai" (an agent) or "user" (a person). */
const draftOut = (d: Parameters<typeof threads.serializeDraft>[0]) => ({ text: d.text, by: d.source, updated_at: d.updatedAt.toISOString() });

export const inboxTools = [
  tool({
    name: "inboxes_list",
    title: "List inboxes",
    description: "The account's inboxes (addresses that receive mail, such as support@example.com) with how many unread conversations each has.",
    kind: "read",
    access: READ,
    input: z.object({ domain: z.string().optional().describe("Limit to one domain name; all domains otherwise") }),
    run: async (ctx, a) => {
      const { rows, address } = await inboxesOf(ctx, a.domain);
      const unread = await inboxes.unreadCounts(rows.map((i) => i.id));
      return { inboxes: rows.map((i) => ({ id: i.id, address: address.get(i.id), name: i.name, unread: unread[i.id] ?? 0 })) };
    },
  }),
  tool({
    name: "inbox_threads",
    title: "List conversations",
    description: "List inbox conversations, most recent first, across all inboxes or in one. Optionally only unread ones, or those matching a search. Pass next_offset as offset to get the following page.",
    kind: "read",
    access: READ,
    input: z.object({
      domain: z.string().optional().describe("Limit to one domain name; all domains otherwise"),
      inbox: z.string().optional().describe("Limit to one inbox, by id (ibx_…) or address"),
      q: z.string().optional().describe("Text in the subject or the other party's name or address"),
      unread: z.boolean().optional().describe("Only unread threads"),
      archived: z.boolean().optional().describe("Archived threads instead of open ones"),
      spam: z.boolean().optional().describe("The spam folder instead of the inbox"),
      limit: z.number().int().positive().max(100).optional().describe("Default 25"),
      offset: z.number().int().min(0).optional().describe("Threads to skip, for paging"),
    }),
    run: async (ctx, a) => {
      const { mains, address } = await inboxesOf(ctx, a.domain);
      const inbox = a.inbox ? await inboxFor(ctx, a.inbox) : null;
      if (inbox && !mains.some((d) => d.id === inbox.domainId)) throw ApiError.badRequest("inbox_not_found", `${a.inbox} is not an inbox of ${a.domain}`);
      const limit = a.limit ?? 25;
      const offset = a.offset ?? 0;
      // One row more than asked for tells whether another page exists.
      const rows = await threads.listThreads(await keyAccess(ctx), ctx.account.id, mains.map((d) => d.id), { inboxId: inbox?.id, q: a.q, unread: a.unread, archived: a.archived, spam: a.spam, limit: limit + 1, offset });
      const drafts = await threads.draftsOf(rows.map((t) => t.id));
      return {
        threads: rows.slice(0, limit).map((t) => ({ ...threadSummary(threads.serializeThread(t), address.get(t.inboxId)), draft_by: drafts.get(t.id)?.source ?? null })),
        next_offset: rows.length > limit ? offset + limit : null,
      };
    },
  }),
  tool({
    name: "inbox_read",
    title: "Read a conversation",
    description: "Read a conversation with its messages, oldest first. Each message shows what its sender wrote; the earlier mail quoted below it is left out unless include_quoted is set. Does not mark the thread read. Attachments are listed with an index.",
    kind: "read",
    access: READ,
    input: z.object({
      thread_id: threadId,
      last: z.number().int().positive().max(200).optional().describe("Only the last N messages; all otherwise"),
      include_quoted: z.boolean().optional().describe("Keep the quoted earlier mail in each message"),
    }),
    run: async (ctx, a) => {
      const { thread, messages, delivery } = await threads.getThread(await keyAccess(ctx), ctx.account.id, a.thread_id);
      await assertDomain(ctx, thread.domainId, "thread");
      const t = threads.serializeThread(thread, messages, delivery);
      const shown = a.last ? t.messages.slice(-a.last) : t.messages;
      const draft = (await threads.draftsOf([thread.id])).get(thread.id);
      return {
        ...(await summaryOf(ctx, t)),
        draft: draft ? draftOut(draft) : null,
        message_count: t.messages.length,
        messages: shown.map((m) => {
          const text = m.text.replace(/\r\n?/g, "\n");
          const { body, quoted } = a.include_quoted ? { body: text, quoted: "" } : splitQuoted(text);
          return {
            id: m.id, direction: m.direction, from: m.from, from_name: m.fromName || null, to: m.to, cc: m.cc ?? null, at: m.at,
            text: body.trim(),
            quoted_omitted: quoted ? true : undefined,
            attachments: m.attachments.map((x, index) => ({ index, filename: x.filename, size: x.size, content_type: x.contentType, inline: x.inline })).filter((x) => !x.inline).map(({ inline: _inline, ...x }) => x),
            email_id: m.emailId ?? null,
            delivery: m.delivery ? { status: m.delivery.status, detail: m.delivery.detail ?? undefined } : undefined,
          };
        }),
      };
    },
  }),
  tool({
    name: "inbox_attachment",
    title: "Get an attachment link",
    description: "A download link for one attachment of a message, valid for 10 minutes. Each message in a conversation lists its attachments with their index.",
    kind: "read",
    access: READ,
    input: z.object({ thread_id: threadId, message_id: z.string().describe("Message id, msg_…"), index: z.number().int().min(0).describe("The attachment's index, as listed with the message") }),
    run: async (ctx, a) => {
      const { thread, messages } = await threads.getThread(await keyAccess(ctx), ctx.account.id, a.thread_id);
      await assertDomain(ctx, thread.domainId, "thread");
      const file = messages.find((m) => m.id === a.message_id)?.attachments[a.index];
      if (!file) throw ApiError.notFound("attachment");
      return { filename: file.filename, size: file.size, content_type: file.contentType, url: await threads.attachmentLink(await keyAccess(ctx), ctx.account.id, thread.id, a.message_id, a.index, true), expires_in_seconds: 600 };
    },
  }),
  tool({
    name: "inbox_reply",
    title: "Reply to a conversation",
    description: "Reply to a conversation as its inbox address. The reply is sent to the other party and added to the thread; the earlier messages are quoted below it automatically, so write only the new text. To leave the reply for a person to review and send, use inbox_draft instead.",
    kind: "send",
    access: WRITE,
    input: z.object({
      thread_id: threadId,
      text: z.string().min(1).describe("Plain-text body of the reply. Separate paragraphs with a blank line."),
      html: z.string().optional().describe("HTML version of the same reply, when formatting matters; text is still required"),
    }),
    run: async (ctx, a) => {
      const { thread } = await threads.getThread(await keyAccess(ctx), ctx.account.id, a.thread_id);
      await assertDomain(ctx, thread.domainId, "thread");
      return summaryOf(ctx, threads.serializeThread(await threads.reply(await keyAccess(ctx), ctx.account, thread.id, { text: a.text, html: a.html })));
    },
  }),
  tool({
    name: "inbox_draft",
    title: "Save a reply as a draft",
    description: "Keep a reply to a conversation as a draft without sending it. The person finds it in the conversation's reply box, marked as drafted by AI, and edits or sends it themselves. A conversation has one draft: saving again replaces yours. If a person is already writing a reply there, this fails unless replace is true. Empty text removes the draft.",
    kind: "write",
    access: WRITE,
    input: z.object({
      thread_id: threadId,
      text: z.string().max(threads.DRAFT_MAX).describe("Plain-text body of the reply, without the quoted earlier mail. Separate paragraphs with a blank line. Empty removes the draft."),
      html: z.string().max(threads.DRAFT_MAX).optional().describe("HTML version of the same reply, when formatting matters; text is still required"),
      replace: z.boolean().optional().describe("Overwrite a draft a person wrote. Only when the user asked for that."),
    }),
    run: async (ctx, a) => {
      const access = await keyAccess(ctx);
      const { thread } = await threads.getThread(access, ctx.account.id, a.thread_id);
      await assertDomain(ctx, thread.domainId, "thread");
      const draft = await threads.saveDraft(access, ctx.account.id, thread.id, { text: a.text, html: a.html, source: "ai", replace: a.replace });
      return { ...(await summaryOf(ctx, threads.serializeThread(thread))), draft: draft ? draftOut(draft) : null, sent: false };
    },
  }),
  tool({
    name: "inbox_compose",
    title: "Start a conversation",
    description: "Write to someone from an inbox. Starts a new conversation in that inbox, and their answer arrives in it.",
    kind: "send",
    access: WRITE,
    input: z.object({
      inbox: z.string().describe("The inbox to write from, by id (ibx_…) or address"),
      to: z.string().describe("The recipient's address"),
      cc: z.union([z.string(), z.array(z.string())]).optional(),
      bcc: z.union([z.string(), z.array(z.string())]).optional(),
      subject: z.string().min(1).max(998),
      text: z.string().min(1).describe("Plain-text body. Separate paragraphs with a blank line."),
      html: z.string().optional().describe("HTML version of the same message, when formatting matters; text is still required"),
    }),
    run: async (ctx, a) => {
      const inbox = await inboxFor(ctx, a.inbox);
      const row = await threads.compose(await keyAccess(ctx), ctx.account, inbox.id, {
        from: a.inbox.includes("@") ? a.inbox.trim() : undefined, to: a.to, cc: splitAddresses(a.cc), bcc: splitAddresses(a.bcc), subject: a.subject, text: a.text, html: a.html,
      });
      return summaryOf(ctx, threads.serializeThread(row));
    },
  }),
  tool({
    name: "inbox_update",
    title: "Update a conversation",
    description: "Mark a conversation read or unread, archive it or bring it back, or set its label. Only the fields you pass change.",
    kind: "write",
    destructive: true,
    access: WRITE,
    input: z.object({
      thread_id: threadId,
      unread: z.boolean().optional(),
      archived: z.boolean().optional(),
      spam: z.boolean().optional().describe("true moves the thread to spam; false brings it back and allows its sender"),
      label: z.string().max(40).nullable().optional().describe("A short label; null removes it"),
    }),
    run: async (ctx, { thread_id, ...patch }) => {
      const { thread } = await threads.getThread(await keyAccess(ctx), ctx.account.id, thread_id);
      await assertDomain(ctx, thread.domainId, "thread");
      if (!Object.values(patch).some((v) => v !== undefined)) throw ApiError.badRequest("validation_error", "pass unread, archived, spam or label");
      return summaryOf(ctx, threads.serializeThread(await threads.updateThread(await keyAccess(ctx), ctx.account.id, thread.id, patch)));
    },
  }),
];
