import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import { ApiError } from "@/lib/errors";
import * as ai from "@/services/ai";
import { audit } from "@/services/audit";
import * as triage from "@/services/triage";

const config = z.object({
  instructions: z.string().max(8000),
  model: z.string().trim().max(120).nullable(),
  actions: z.array(z.enum(triage.ACTIONS)),
  labels: z.array(z.string().trim().min(1).max(40)).max(12),
});

function requireAdmin(c: { get: (k: "principal") => { kind: string; member?: { role: string } } }) {
  const p = c.get("principal");
  if (p.kind !== "session" || !p.member || !["owner", "admin"].includes(p.member.role)) throw ApiError.forbidden("admins only");
}

export const triageRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const accountId = c.get("account").id;
    return c.json(triage.serializeSettings(await triage.getSettings(accountId), await ai.getSettings(accountId)));
  })
  .put("/", zValidator("json", config.extend({ enabled: z.boolean() })), async (c) => {
    requireAdmin(c);
    const accountId = c.get("account").id;
    const row = await triage.saveSettings(accountId, c.req.valid("json"));
    await audit(c, "triage.updated", "", { enabled: row.enabled, model: row.model, actions: row.actions });
    return c.json(triage.serializeSettings(row, await ai.getSettings(accountId)));
  })
  // A dry run on recent mail with the form as it stands, saved or not.
  .post("/test", zValidator("json", config.partial()), async (c) => {
    requireAdmin(c);
    return c.json({ results: await triage.preview(c.get("account").id, c.req.valid("json")) });
  })
  // Sorts one batch of mail that arrived before triage was on.
  .post("/run", async (c) => {
    requireAdmin(c);
    return c.json(await triage.sortBacklog(c.get("account").id));
  })
  .get("/rules", async (c) => c.json({ rules: (await triage.listRules(c.get("account").id)).map(triage.serializeRule) }))
  .post("/rules", zValidator("json", z.object({ pattern: z.string().trim().min(3).max(320), kind: z.enum(["block", "allow"]) })), async (c) => {
    requireAdmin(c);
    const { pattern, kind } = c.req.valid("json");
    const row = await triage.setRule(c.get("account").id, pattern, kind);
    await audit(c, `sender.${kind === "block" ? "blocked" : "allowed"}`, row.pattern);
    return c.json(triage.serializeRule(row), 201);
  })
  .delete("/rules/:id", async (c) => {
    requireAdmin(c);
    await triage.removeRule(c.get("account").id, c.req.param("id"));
    return c.body(null, 204);
  });
