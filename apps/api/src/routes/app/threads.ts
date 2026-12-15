import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as threads from "@/services/threads";
import { splitAddresses } from "@/lib/addresses";
import { PAGE_SIZE, pageParam } from "@/lib/paging";
import { inboxAccess } from "@/auth/inbox-access";
import { accessibleInboxes } from "@/services/inboxes";

const attachment = z.object({ filename: z.string(), content: z.string(), contentType: z.string().optional() });
/** The domains of every inbox the person reaches, for lists that are not limited to one domain. */
const myDomains = async (accountId: string, access: Awaited<ReturnType<typeof inboxAccess>>) => {
  const ids = [...new Set((await accessibleInboxes(accountId, access)).map((i) => i.domainId))];
  return ids.length ? ids : ["none"];
};
const bool = z.enum(["true", "false"]).transform((v) => v === "true").optional();

/**
 * Every route here goes through the request's inbox access (auth/inbox-access.ts): threads of
 * private inboxes the person is not assigned to are left out of lists and counts and are not found.
 */
export const threadRoutes = new Hono<AppEnv>()
  // `domainId` is optional: without it, every inbox the person reaches (a mailbox user's own inboxes).
  .get("/", zValidator("query", z.object({ domainId: z.string().optional(), inboxId: z.string().optional(), q: z.string().optional(), unread: bool, archived: bool, spam: bool, sent: bool, drafts: bool, page: pageParam })), async (c) => {
    const { domainId, page, ...f } = c.req.valid("query");
    const access = await inboxAccess(c);
    const accountId = c.get("account").id;
    const domainIds = domainId ?? await myDomains(accountId, access);
    const { rows, total } = await threads.pageThreads(access, accountId, domainIds, f, page, PAGE_SIZE);
    const restricted = access.kind === "mailbox";
    const drafts = await threads.draftsOf(rows.map((t) => t.id));
    return c.json({ rows: rows.map((t) => threads.serializeThread(t, [], new Map(), restricted, drafts.has(t.id) ? threads.draftSummary(drafts.get(t.id)!) : null)), total, page, pageSize: PAGE_SIZE });
  })
  /** Thread counts per folder (unread, sent, drafts, archived, spam), same scope as the list. */
  .get("/counts", zValidator("query", z.object({ domainId: z.string().optional(), inboxId: z.string().optional() })), async (c) => {
    const { domainId, inboxId } = c.req.valid("query");
    const access = await inboxAccess(c);
    const accountId = c.get("account").id;
    return c.json(await threads.folderCounts(access, accountId, domainId ?? await myDomains(accountId, access), { inboxId }));
  })
  .post("/compose", zValidator("json", z.object({ inboxId: z.string(), from: z.string().optional(), to: z.string().min(3), cc: z.string().optional(), bcc: z.string().optional(), subject: z.string().min(1).max(998), text: z.string(), html: z.string().optional(), attachments: z.array(attachment).optional() })), async (c) => {
    const { inboxId, cc, bcc, ...input } = c.req.valid("json");
    const access = await inboxAccess(c);
    const t = await threads.compose(access, c.get("account"), inboxId, { ...input, cc: splitAddresses(cc), bcc: splitAddresses(bcc) });
    return c.json(threads.serializeThread(t, [], new Map(), access.kind === "mailbox"), 201);
  })
  .get("/:id", async (c) => {
    const access = await inboxAccess(c);
    const { thread, messages, delivery, draft } = await threads.openThread(access, c.get("account").id, c.req.param("id"));
    return c.json(threads.serializeThread(thread, messages, delivery, access.kind === "mailbox", draft && threads.serializeDraft(draft)));
  })
  .get("/:id/messages/:messageId/attachments/:index", async (c) => c.redirect(await threads.attachmentLink(await inboxAccess(c), c.get("account").id, c.req.param("id"), c.req.param("messageId"), Number(c.req.param("index")), c.req.query("download") !== undefined), 302))
  .patch("/:id", zValidator("json", z.object({ unread: z.boolean().optional(), archived: z.boolean().optional(), spam: z.boolean().optional(), label: z.string().max(40).nullable().optional() })), async (c) => {
    const access = await inboxAccess(c);
    return c.json(threads.serializeThread(await threads.updateThread(access, c.get("account").id, c.req.param("id"), c.req.valid("json")), [], new Map(), access.kind === "mailbox"));
  })
  .post("/:id/block", async (c) => {
    const access = await inboxAccess(c);
    const { thread, blocked } = await threads.blockSender(access, c.get("account").id, c.req.param("id"));
    return c.json({ ...threads.serializeThread(thread, [], new Map(), access.kind === "mailbox"), blocked });
  })
  .post("/:id/reply", zValidator("json", z.object({ text: z.string().min(1), html: z.string().optional(), attachments: z.array(attachment).optional() })), async (c) => {
    const access = await inboxAccess(c);
    await threads.reply(access, c.get("account"), c.req.param("id"), c.req.valid("json"));
    const { thread, messages, delivery } = await threads.getThread(access, c.get("account").id, c.req.param("id"));
    return c.json(threads.serializeThread(thread, messages, delivery, access.kind === "mailbox"));
  })
  // The reply being written, kept without sending. An empty one removes it.
  .put("/:id/draft", zValidator("json", z.object({ text: z.string().max(threads.DRAFT_MAX), html: z.string().max(threads.DRAFT_MAX).optional() })), async (c) => {
    const p = c.get("principal");
    const draft = await threads.saveDraft(await inboxAccess(c), c.get("account").id, c.req.param("id"), { ...c.req.valid("json"), source: "user", authorId: p.kind === "session" ? p.user.id : null });
    return c.json({ draft: draft ? threads.serializeDraft(draft) : null });
  })
  .delete("/:id/draft", async (c) => {
    await threads.discardDraft(await inboxAccess(c), c.get("account").id, c.req.param("id"));
    return c.body(null, 204);
  })
  .post("/:id/forward", zValidator("json", z.object({ to: z.string().email(), note: z.string().max(5000).optional() })), async (c) => {
    await threads.forward(await inboxAccess(c), c.get("account"), c.req.param("id"), c.req.valid("json"));
    return c.body(null, 204);
  });
