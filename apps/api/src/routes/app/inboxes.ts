import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as inboxes from "@/services/inboxes";
import { audit } from "@/services/audit";

const body = z.object({ address: z.string().min(1).max(64), name: z.string().max(120), signature: z.string().max(2000).optional(), replyTo: z.string().email().nullable().optional(), notify: z.boolean().optional() });

export const inboxRoutes = new Hono<AppEnv>()
  .get("/", zValidator("query", z.object({ domainId: z.string() })), async (c) => {
    const rows = await inboxes.listInboxes(c.get("account").id, c.req.valid("query").domainId);
    const unread = await inboxes.unreadCounts(rows.map((r) => r.id));
    return c.json(await Promise.all(rows.map((r) => inboxes.serializeInbox(r, unread[r.id] ?? 0))));
  })
  .post("/", zValidator("json", body.extend({ domainId: z.string() })), async (c) => {
    const { domainId, ...input } = c.req.valid("json");
    const row = await inboxes.createInbox(c.get("account").id, domainId, input);
    await audit(c, "inbox.created", row.localPart, { domainId });
    return c.json(await inboxes.serializeInbox(row), 201);
  })
  .get("/:id", async (c) => c.json(await inboxes.serializeInbox(await inboxes.getInbox(c.get("account").id, c.req.param("id")))))
  .patch("/:id", zValidator("json", body.omit({ address: true }).partial()), async (c) => c.json(await inboxes.serializeInbox(await inboxes.updateInbox(c.get("account").id, c.req.param("id"), c.req.valid("json")))))
  .delete("/:id", async (c) => { await inboxes.removeInbox(c.get("account").id, c.req.param("id")); await audit(c, "inbox.deleted", c.req.param("id")); return c.body(null, 204); });

/** Address pickers shared by Send, broadcasts and sequences. */
export const senderRoutes = new Hono<AppEnv>()
  .get("/sender-groups", zValidator("query", z.object({ domainId: z.string() })), async (c) => c.json(await inboxes.senderGroups(c.get("account").id, c.req.valid("query").domainId)))
  .get("/from-addresses", zValidator("query", z.object({ domainId: z.string() })), async (c) => c.json(await inboxes.fromAddresses(c.get("account").id, c.req.valid("query").domainId)));
