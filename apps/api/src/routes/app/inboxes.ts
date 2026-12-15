import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as inboxes from "@/services/inboxes";
import { audit } from "@/services/audit";
import { requireAdmin, isAdminRole } from "@/auth/roles";
import { canSee, inboxAccess, SYSTEM_ACCESS } from "@/auth/inbox-access";

const body = z.object({ address: z.string().min(1).max(64), name: z.string().max(120), signature: z.string().max(2000).optional(), replyTo: z.string().email().nullable().optional(), notify: z.boolean().optional(), private: z.boolean().optional() });

const isAdmin = (c: { get: (k: "principal") => { kind: string; member?: { role: string } } }) => {
  const p = c.get("principal");
  return p.kind === "session" && isAdminRole(p.member?.role);
};

export const inboxRoutes = new Hono<AppEnv>()
  /**
   * The inboxes of a domain the person can read, with unread counts. Owners and admins also get
   * the private inboxes they are not assigned to, marked `canRead: false` with no count, so they
   * can manage them. Without `domainId`: every inbox the person reaches, across domains.
   */
  .get("/", zValidator("query", z.object({ domainId: z.string().optional() })), async (c) => {
    const accountId = c.get("account").id;
    const access = await inboxAccess(c);
    const { domainId } = c.req.valid("query");
    const admin = isAdmin(c);
    const rows = domainId ? await inboxes.listInboxes(accountId, domainId, admin ? undefined : access) : await inboxes.accessibleInboxes(accountId, admin ? SYSTEM_ACCESS : access);
    const readable = rows.filter((r) => canSee(access, r.id));
    const unread = await inboxes.unreadCounts(readable.map((r) => r.id));
    const people = admin ? await inboxes.assignees(accountId, rows.map((r) => r.id)) : {};
    return c.json(await Promise.all(rows.map(async (r) => ({
      ...(await inboxes.serializeInbox(r, unread[r.id] ?? 0)),
      canRead: canSee(access, r.id),
      ...(admin ? { assignees: people[r.id] ?? [] } : {}),
    }))));
  })
  .post("/", zValidator("json", body.extend({ domainId: z.string(), assignees: z.array(z.string()).max(200).optional() })), async (c) => {
    const { domainId, assignees, ...input } = c.req.valid("json");
    if ((input.private || assignees?.length) && !isAdmin(c)) requireAdmin(c, "only owners and admins can create private inboxes");
    const row = await inboxes.createInbox(c.get("account").id, domainId, input);
    if (assignees?.length) await inboxes.setAssignees(c.get("account").id, row.id, assignees);
    await audit(c, "inbox.created", row.localPart, { domainId, private: row.private });
    return c.json(await inboxes.serializeInbox(row), 201);
  })
  .get("/:id", async (c) => c.json(await inboxes.serializeInbox(await inboxes.getVisibleInbox(c.get("account").id, c.req.param("id"), await inboxAccess(c)))))
  .patch("/:id", zValidator("json", body.omit({ address: true }).partial()), async (c) => {
    const accountId = c.get("account").id;
    const patch = c.req.valid("json");
    // Owners and admins manage every inbox, private ones too; others edit the inboxes they can read, and never make one private.
    if (!isAdmin(c)) {
      await inboxes.getVisibleInbox(accountId, c.req.param("id"), await inboxAccess(c));
      if (patch.private !== undefined) requireAdmin(c, "only owners and admins can make an inbox private");
    }
    const row = await inboxes.updateInbox(accountId, c.req.param("id"), patch);
    if (patch.private !== undefined) await audit(c, patch.private ? "inbox.made_private" : "inbox.made_shared", row.id);
    return c.json(await inboxes.serializeInbox(row));
  })
  /** Who the inbox is assigned to. Owners and admins only; they need not be assigned themselves. */
  .put("/:id/assignees", zValidator("json", z.object({ userIds: z.array(z.string()).max(200) })), async (c) => {
    requireAdmin(c, "only owners and admins assign inboxes");
    const accountId = c.get("account").id;
    await inboxes.setAssignees(accountId, c.req.param("id"), c.req.valid("json").userIds);
    await audit(c, "inbox.assigned", c.req.param("id"), { userIds: c.req.valid("json").userIds });
    return c.json((await inboxes.assignees(accountId, [c.req.param("id")]))[c.req.param("id")] ?? []);
  })
  .delete("/:id", async (c) => {
    if (!isAdmin(c)) await inboxes.getVisibleInbox(c.get("account").id, c.req.param("id"), await inboxAccess(c));
    await inboxes.removeInbox(c.get("account").id, c.req.param("id"));
    await audit(c, "inbox.deleted", c.req.param("id"));
    return c.body(null, 204);
  });

/** Address pickers shared by Send, broadcasts and sequences. Private inboxes of other people are left out. */
export const senderRoutes = new Hono<AppEnv>()
  .get("/sender-groups", zValidator("query", z.object({ domainId: z.string() })), async (c) => c.json(await inboxes.senderGroups(c.get("account").id, c.req.valid("query").domainId, await inboxAccess(c))))
  .get("/from-addresses", zValidator("query", z.object({ domainId: z.string() })), async (c) => c.json(await inboxes.fromAddresses(c.get("account").id, c.req.valid("query").domainId, await inboxAccess(c))));
