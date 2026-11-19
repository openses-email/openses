import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as threads from "@/services/threads";
import { splitAddresses } from "@/lib/addresses";
import { PAGE_SIZE, pageParam } from "@/lib/paging";

const attachment = z.object({ filename: z.string(), content: z.string(), contentType: z.string().optional() });
const bool = z.enum(["true", "false"]).transform((v) => v === "true").optional();

export const threadRoutes = new Hono<AppEnv>()
  .get("/", zValidator("query", z.object({ domainId: z.string(), inboxId: z.string().optional(), q: z.string().optional(), unread: bool, archived: bool, page: pageParam })), async (c) => {
    const { domainId, page, ...f } = c.req.valid("query");
    const { rows, total } = await threads.pageThreads(c.get("account").id, domainId, f, page, PAGE_SIZE);
    return c.json({ rows: rows.map((t) => threads.serializeThread(t)), total, page, pageSize: PAGE_SIZE });
  })
  .post("/compose", zValidator("json", z.object({ inboxId: z.string(), from: z.string().optional(), to: z.string().min(3), cc: z.string().optional(), bcc: z.string().optional(), subject: z.string().min(1).max(998), text: z.string(), html: z.string().optional(), attachments: z.array(attachment).optional() })), async (c) => {
    const { inboxId, cc, bcc, ...input } = c.req.valid("json");
    const t = await threads.compose(c.get("account"), inboxId, { ...input, cc: splitAddresses(cc), bcc: splitAddresses(bcc) });
    return c.json(threads.serializeThread(t), 201);
  })
  .get("/:id", async (c) => {
    const { thread, messages, delivery } = await threads.openThread(c.get("account").id, c.req.param("id"));
    return c.json(threads.serializeThread(thread, messages, delivery));
  })
  .get("/:id/messages/:messageId/attachments/:index", async (c) => c.redirect(await threads.attachmentLink(c.get("account").id, c.req.param("id"), c.req.param("messageId"), Number(c.req.param("index")), c.req.query("download") !== undefined), 302))
  .patch("/:id", zValidator("json", z.object({ unread: z.boolean().optional(), archived: z.boolean().optional(), label: z.string().max(40).nullable().optional() })), async (c) => c.json(threads.serializeThread(await threads.updateThread(c.get("account").id, c.req.param("id"), c.req.valid("json")))))
  .post("/:id/reply", zValidator("json", z.object({ text: z.string().min(1), html: z.string().optional(), attachments: z.array(attachment).optional() })), async (c) => {
    await threads.reply(c.get("account"), c.req.param("id"), c.req.valid("json"));
    const { thread, messages, delivery } = await threads.getThread(c.get("account").id, c.req.param("id"));
    return c.json(threads.serializeThread(thread, messages, delivery));
  })
  .post("/:id/forward", zValidator("json", z.object({ to: z.string().email(), note: z.string().max(5000).optional() })), async (c) => {
    await threads.forward(c.get("account"), c.req.param("id"), c.req.valid("json"));
    return c.body(null, 204);
  });
