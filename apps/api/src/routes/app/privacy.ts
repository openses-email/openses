import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import { destroySession } from "@/auth/session";
import { ApiError } from "@/lib/errors";
import { audit, listAudit, serializeAudit } from "@/services/audit";
import { adminOnly } from "@/auth/roles";
import * as privacy from "@/services/privacy";

function requireOwner(c: { get: (k: "principal") => { kind: string; member?: { role: string } } }) {
  const p = c.get("principal");
  if (p.kind !== "session" || p.member?.role !== "owner") throw ApiError.forbidden("only the account owner can do this");
}

/** Data rights and the audit trail: export, delete, forget an address. */
export const privacyRoutes = new Hono<AppEnv>()
  .get("/account/export", async (c) => {
    requireOwner(c);
    const data = await privacy.exportAccount(c.get("account"));
    await audit(c, "account.exported");
    c.header("content-disposition", `attachment; filename="openses-export-${c.get("account").id}-${new Date().toISOString().slice(0, 10)}.json"`);
    return c.json(data);
  })
  .delete("/account", zValidator("json", z.object({ confirm: z.string() })), async (c) => {
    requireOwner(c);
    const acc = c.get("account");
    if (c.req.valid("json").confirm.trim() !== acc.name.trim()) throw ApiError.badRequest("confirm_mismatch", "type the account name exactly to confirm");
    await audit(c, "account.deleted", acc.id);
    await privacy.deleteAccount(acc);
    await destroySession(c);
    return c.body(null, 204);
  })
  .post("/privacy/forget", adminOnly, zValidator("json", z.object({ email: z.string() })), async (c) => {
    const result = await privacy.forgetAddress(c.get("account").id, c.req.valid("json").email);
    await audit(c, "address.forgotten", c.req.valid("json").email.trim().toLowerCase(), result as unknown as Record<string, unknown>);
    return c.json(result);
  })
  .get("/audit", adminOnly, async (c) => c.json((await listAudit(c.get("account").id)).map(serializeAudit)));
