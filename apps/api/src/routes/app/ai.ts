import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import { ApiError } from "@/lib/errors";
import * as ai from "@/services/ai";
import { audit } from "@/services/audit";
import { getVisibleInbox } from "@/services/inboxes";
import { getThread } from "@/services/threads";
import { inboxAccess } from "@/auth/inbox-access";

const provider = z.enum(["anthropic", "openai", "deepseek"]);
const apiKey = z.string().trim().min(8).max(400).optional();
const hint = z.string().max(2000).optional();

function requireAdmin(c: { get: (k: "principal") => { kind: string; member?: { role: string } } }) {
  const p = c.get("principal");
  if (p.kind !== "session" || !p.member || !["owner", "admin"].includes(p.member.role)) throw ApiError.forbidden("admins only");
}

export const aiRoutes = new Hono<AppEnv>()
  .get("/", async (c) => c.json(ai.serializeSettings(await ai.getSettings(c.get("account").id))))
  .post("/models", zValidator("json", z.object({ provider, apiKey })), async (c) => {
    requireAdmin(c);
    const body = c.req.valid("json");
    return c.json({ models: await ai.listModels(c.get("account").id, body.provider, body.apiKey) });
  })
  .put("/", zValidator("json", z.object({ provider, model: z.string().trim().min(1).max(120), apiKey, enabled: z.boolean() })), async (c) => {
    requireAdmin(c);
    const body = c.req.valid("json");
    const row = await ai.saveSettings(c.get("account").id, body);
    await audit(c, "ai.updated", row.provider, { model: row.model, enabled: row.enabled, keyChanged: !!body.apiKey });
    return c.json(ai.serializeSettings(row));
  })
  .delete("/", async (c) => {
    requireAdmin(c);
    await ai.removeSettings(c.get("account").id);
    await audit(c, "ai.removed");
    return c.body(null, 204);
  })
  // A reply when `threadId` is given, otherwise a new email from `inboxId` and a hint.
  .post("/draft", zValidator("json", z.object({ threadId: z.string().optional(), inboxId: z.string().optional(), to: z.string().max(500).optional(), subject: z.string().max(300).optional(), hint })), async (c) => {
    const accountId = c.get("account").id;
    const body = c.req.valid("json");
    const access = await inboxAccess(c);
    if (body.threadId) {
      const t = await getThread(access, accountId, body.threadId);
      return c.json(await ai.draftReply(accountId, { ...t, inbox: await getVisibleInbox(accountId, t.thread.inboxId, access) }, body.hint));
    }
    if (!body.inboxId) throw ApiError.badRequest("inbox_required", "pick an inbox to write from");
    if (!body.hint?.trim()) throw ApiError.badRequest("hint_required", "say what the email should be about");
    return c.json(await ai.draftNew(accountId, { inbox: await getVisibleInbox(accountId, body.inboxId, access), to: body.to, subject: body.subject }, body.hint));
  })
  .post("/rewrite", zValidator("json", z.object({ text: z.string().trim().min(1).max(20_000), instruction: hint, threadId: z.string().optional(), inboxId: z.string().optional() })), async (c) => {
    const accountId = c.get("account").id;
    const body = c.req.valid("json");
    const access = await inboxAccess(c);
    const thread = body.threadId ? await getThread(access, accountId, body.threadId) : undefined;
    const inboxId = thread?.thread.inboxId ?? body.inboxId;
    return c.json(await ai.rewrite(accountId, { text: body.text, instruction: body.instruction, thread, inbox: inboxId ? await getVisibleInbox(accountId, inboxId, access) : undefined }));
  });
