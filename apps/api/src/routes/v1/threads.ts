import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "@/context";
import { requireApiKey } from "@/auth/middleware";
import { allowedDomains, assertDomain, mainDomains, scopeOf, type Scope } from "@/auth/scope";
import { validate } from "@/lib/validate";
import { ApiError } from "@/lib/errors";
import * as inboxes from "@/services/inboxes";
import * as threads from "@/services/threads";
import { inboxesOf } from "./inboxes";
import { keyAccess } from "@/auth/inbox-access";

const bool = z.enum(["true", "false"]).transform((v) => v === "true").optional();

const listQuery = z.object({
  domain: z.string().optional(),
  inbox: z.string().optional(),
  q: z.string().optional(),
  unread: bool,
  archived: bool,
  spam: bool,
  limit: z.coerce.number().int().positive().max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

type ThreadRow = ReturnType<typeof threads.serializeThread>;
type Found = Awaited<ReturnType<typeof threads.getThread>>;

/** Inbox addresses by inbox id, for every inbox the key reaches. */
async function addresses(scope: Scope): Promise<Map<string, string>> {
  return new Map((await inboxesOf(scope, await mainDomains(scope))).map((r) => [r.inbox.id, r.address]));
}

const summary = (t: ThreadRow, inbox: string | undefined) => ({
  id: t.id, subject: t.subject, with: t.participantEmail, with_name: t.participants[0] ?? null, inbox_id: t.inboxId, inbox: inbox ?? null,
  snippet: t.snippet, unread: t.unread, archived: t.archived, spam: t.spam, label: t.label ?? null, updated_at: t.updatedAt,
});

/** An inbox named by id or address, among the inboxes the key reaches. */
async function inboxFor(scope: Scope, ref: string) {
  const inbox = ref.includes("@") ? (await inboxes.inboxForAddress(scope.account.id, ref.trim()))?.inbox : await inboxes.getInbox(scope.account.id, ref).catch(() => undefined);
  if (!inbox || inbox.private || !(await allowedDomains(scope)).some((d) => d.id === inbox.domainId)) throw ApiError.badRequest("inbox_not_found", `${ref} is not an inbox this key can use`);
  return inbox;
}

/** A thread by id, not found outside the key's domains. */
async function threadFor(c: Context<AppEnv>): Promise<Found> {
  const scope = scopeOf(c);
  const found = await threads.getThread(await keyAccess(scope), scope.account.id, c.req.param("id")!);
  await assertDomain(scope, found.thread.domainId, "thread");
  return found;
}

/** The thread with its messages, oldest first, and short-lived links to its attachments. */
async function detail(scope: Scope, { thread, messages, delivery }: Found) {
  const t = threads.serializeThread(thread, messages, delivery);
  const access = await keyAccess(scope);
  const draft = (await threads.draftsOf([thread.id])).get(thread.id);
  const link = (messageId: string, index: number) => threads.attachmentLink(access, scope.account.id, thread.id, messageId, index, true).catch(() => null);
  return {
    ...summary(t, (await addresses(scope)).get(t.inboxId)),
    draft: draft ? draftOut(draft) : null,
    messages: await Promise.all(t.messages.map(async (m) => ({
      id: m.id, direction: m.direction, from: m.from, from_name: m.fromName || null, to: m.to, cc: m.cc ?? null, at: m.at, text: m.text, html: m.html ?? null,
      attachments: await Promise.all(m.attachments.map((a, index) => ({ ...a, index })).filter((a) => !a.inline).map(async (a) => ({
        index: a.index, filename: a.filename, size: a.size, content_type: a.contentType, url: a.url ? await link(m.id, a.index) : null,
      }))),
      email_id: m.emailId ?? null,
      delivery: m.delivery ? { status: m.delivery.status, detail: m.delivery.detail } : null,
    }))),
  };
}

const draftOut = (d: Parameters<typeof threads.serializeDraft>[0]) => ({ text: d.text, html: d.html ?? null, by: d.source, updated_at: d.updatedAt.toISOString() });

/** Inbox conversations. Reading a thread here does not mark it read; replying sends real email. */
export const v1Threads = new Hono<AppEnv>()
  .get("/", requireApiKey("read"), validate("query", listQuery), async (c) => {
    const scope = scopeOf(c);
    const { domain, inbox: ref, limit, offset, ...f } = c.req.valid("query");
    const mains = await mainDomains(scope, domain);
    const inbox = ref ? await inboxFor(scope, ref) : undefined;
    if (inbox && !mains.some((d) => d.id === inbox.domainId)) throw ApiError.badRequest("inbox_not_found", `${ref} is not an inbox of ${domain}`);
    // One row more than asked for tells whether another page exists.
    const rows = await threads.listThreads(await keyAccess(scope), scope.account.id, mains.map((d) => d.id), { ...f, inboxId: inbox?.id, limit: limit + 1, offset });
    const address = await addresses(scope);
    return c.json({ data: rows.slice(0, limit).map((t) => summary(threads.serializeThread(t), address.get(t.inboxId))), next_offset: rows.length > limit ? offset + limit : null });
  })
  .get("/:id", requireApiKey("read"), async (c) => c.json(await detail(scopeOf(c), await threadFor(c))))
  .post("/:id/reply", requireApiKey("send"), validate("json", z.object({ text: z.string().min(1), html: z.string().optional() })), async (c) => {
    const { thread } = await threadFor(c);
    const access = await keyAccess(scopeOf(c));
    await threads.reply(access, c.get("account"), thread.id, c.req.valid("json"));
    return c.json(await detail(scopeOf(c), await threads.getThread(access, thread.accountId, thread.id)));
  })
  // A reply kept without sending: the person finds it in the conversation, marked as drafted by AI.
  .put("/:id/draft", requireApiKey("send"), validate("json", z.object({ text: z.string().max(threads.DRAFT_MAX), html: z.string().max(threads.DRAFT_MAX).optional(), replace: z.boolean().optional() })), async (c) => {
    const { thread } = await threadFor(c);
    const draft = await threads.saveDraft(await keyAccess(scopeOf(c)), thread.accountId, thread.id, { ...c.req.valid("json"), source: "ai" });
    return c.json({ draft: draft ? draftOut(draft) : null });
  })
  .delete("/:id/draft", requireApiKey("send"), async (c) => {
    const { thread } = await threadFor(c);
    await threads.discardDraft(await keyAccess(scopeOf(c)), thread.accountId, thread.id);
    return c.body(null, 204);
  })
  .patch("/:id", requireApiKey("send"), validate("json", z.object({ unread: z.boolean().optional(), archived: z.boolean().optional(), spam: z.boolean().optional(), label: z.string().max(40).nullable().optional() })), async (c) => {
    const { thread } = await threadFor(c);
    const patch = c.req.valid("json");
    if (!Object.values(patch).some((v) => v !== undefined)) throw ApiError.badRequest("validation_error", "pass unread, archived, spam or label");
    const t = threads.serializeThread(await threads.updateThread(await keyAccess(scopeOf(c)), thread.accountId, thread.id, patch));
    return c.json(summary(t, (await addresses(scopeOf(c))).get(t.inboxId)));
  });
