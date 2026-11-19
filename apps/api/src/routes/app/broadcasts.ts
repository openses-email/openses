import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { PAGE_SIZE } from "@/lib/paging";
import type { AppEnv } from "@/context";
import * as broadcasts from "@/services/broadcasts";
import * as emails from "@/services/emails";
import { audit } from "@/services/audit";

const body = z.object({
  id: z.string().optional(),
  domainId: z.string(),
  action: z.enum(["draft", "schedule", "send"]).default("draft"),
  name: z.string().max(200).optional(),
  subject: z.string().max(998).optional(),
  preheader: z.string().max(300).optional(),
  senders: z.array(z.string()).optional(),
  speed: z.enum(["auto", "warmup", "steady", "fast"]).optional(),
  replyTo: z.string().max(320).optional(),
  segmentId: z.string().nullable().optional(),
  topicId: z.string().nullable().optional(),
  templateId: z.string().nullable().optional(),
  html: z.string().optional(),
  scheduledFor: z.string().datetime().nullable().optional(),
});

function toInput(b: z.infer<typeof body>): broadcasts.BroadcastInput & { id?: string } {
  const { domainId: _d, action: _a, scheduledFor, topicId, ...rest } = b;
  return { ...rest, topicId: topicId || null, scheduledAt: scheduledFor === undefined ? undefined : scheduledFor ? new Date(scheduledFor) : null };
}

export const broadcastRoutes = new Hono<AppEnv>()
  .get("/", zValidator("query", z.object({ domainId: z.string() })), async (c) => c.json(await Promise.all((await broadcasts.listBroadcasts(c.get("account").id, c.req.valid("query").domainId)).map(broadcasts.serializeBroadcast))))
  .post("/", zValidator("json", body), async (c) => {
    const b = c.req.valid("json");
    const row = await broadcasts.save(c.get("account"), b.domainId, toInput(b), b.action);
    if (b.action !== "draft") await audit(c, `broadcast.${b.action === "send" ? "sent" : "scheduled"}`, row.id, { name: row.name, recipients: row.recipients });
    return c.json(await broadcasts.serializeBroadcast(row), b.id ? 200 : 201);
  })
  .post("/estimate", zValidator("json", z.object({ domainId: z.string(), segmentId: z.string().nullable(), topicId: z.string().nullable() })), async (c) => {
    const { domainId, segmentId, topicId } = c.req.valid("json");
    return c.json({ recipients: await broadcasts.estimateRecipients(c.get("account").id, { domainId, segmentId, topicId }) });
  })
  .post("/test", zValidator("json", body.extend({ to: z.string().email() })), async (c) => {
    const b = c.req.valid("json");
    return c.json(emails.serializeEmail(await broadcasts.sendTest(c.get("account"), b.domainId, toInput(b), b.to)));
  })
  .post("/:id/test", zValidator("json", z.object({ to: z.string().email() })), async (c) => {
    const b = await broadcasts.getBroadcast(c.get("account").id, c.req.param("id"));
    return c.json(emails.serializeEmail(await broadcasts.sendTest(c.get("account"), b.domainId, b, c.req.valid("json").to)));
  })
  .get("/:id", async (c) => c.json(await broadcasts.serializeBroadcast(await broadcasts.getBroadcast(c.get("account").id, c.req.param("id")))))
  .get("/:id/recipients", zValidator("query", z.object({ q: z.string().max(200).optional(), status: z.enum(broadcasts.RECIPIENT_FILTERS).optional(), sender: z.string().max(320).optional(), page: z.coerce.number().int().positive().optional() })), async (c) => {
    const { page = 1, ...f } = c.req.valid("query");
    return c.json(await broadcasts.recipients(c.get("account").id, c.req.param("id"), f, page, PAGE_SIZE));
  })
  .post("/:id/cancel", async (c) => c.json(await broadcasts.serializeBroadcast(await broadcasts.cancel(c.get("account").id, c.req.param("id")))))
  .post("/:id/duplicate", async (c) => c.json(await broadcasts.serializeBroadcast(await broadcasts.duplicate(c.get("account").id, c.req.param("id"))), 201));
