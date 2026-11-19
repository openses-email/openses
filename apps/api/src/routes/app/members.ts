import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv, Principal } from "@/context";
import type { User } from "@openses/db";
import { ApiError } from "@/lib/errors";
import * as members from "@/services/members";
import { audit } from "@/services/audit";

function requireAdmin(c: { get: (k: "principal") => { kind: string; member?: { role: string } } }) {
  const p = c.get("principal");
  if (p.kind !== "session" || !p.member || p.member.role === "member") throw ApiError.forbidden("admins only");
}

function sessionUser(c: { get: (k: "principal") => Principal }): User {
  const p = c.get("principal");
  if (p.kind !== "session") throw ApiError.forbidden("sign in to the dashboard to invite people");
  return p.user;
}

export const memberRoutes = new Hono<AppEnv>()
  .get("/", async (c) => c.json(await members.listMembers(c.get("account").id)))
  // The signed-in user's own invitation to another account: shown as a question, never applied silently.
  .get("/invitation", async (c) => c.json({ invitation: await members.pendingInvitation(sessionUser(c)) }))
  .post("/invitation/accept", async (c) => { await members.acceptInvitation(sessionUser(c)); return c.body(null, 204); })
  .post("/invitation/decline", async (c) => { await members.declineInvitation(sessionUser(c)); return c.body(null, 204); })
  .post("/invite", zValidator("json", z.object({ email: z.string().max(254), role: z.enum(["admin", "member"]) })), async (c) => {
    requireAdmin(c);
    const { email, role } = c.req.valid("json");
    const { invitation: inv, link } = await members.invite(c.get("account"), sessionUser(c), email, role);
    await audit(c, "member.invited", inv.email, { role });
    return c.json({ id: inv.id, email: inv.email, role: inv.role, link }, 201);
  })
  .post("/:id/resend", async (c) => {
    requireAdmin(c);
    return c.json(await members.resend(c.get("account"), sessionUser(c), c.req.param("id")));
  })
  .patch("/:userId", zValidator("json", z.object({ role: z.enum(["admin", "member"]) })), async (c) => { requireAdmin(c); await members.setRole(c.get("account").id, c.req.param("userId"), c.req.valid("json").role); await audit(c, "member.role_changed", c.req.param("userId"), { role: c.req.valid("json").role }); return c.body(null, 204); })
  .delete("/:userId", async (c) => { requireAdmin(c); await members.remove(c.get("account").id, c.req.param("userId")); await audit(c, "member.removed", c.req.param("userId")); return c.body(null, 204); });
