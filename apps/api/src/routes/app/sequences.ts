import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as sequences from "@/services/sequences";

const sequenceBody = z.object({
  name: z.string().min(1).max(200),
  senders: z.array(z.string()).min(1),
  speed: z.enum(["auto", "warmup", "steady", "fast"]).default("auto"),
  mode: z.enum(["sales", "marketing"]).default("sales"),
  triggerType: z.enum(["api", "contact_created", "segment_joined", "topic_subscribed"]).default("api"),
  triggerRef: z.string().nullable().default(null),
  stopOnReply: z.boolean().default(true),
  stopOnUnsubscribe: z.boolean().default(true),
  skipWeekends: z.boolean().default(false),
  exitOnLeave: z.boolean().default(false),
});
/**
 * A change to some settings. Built without the defaults above: a field left out stays as it
 * is, so `{ status }` alone (Activate, Pause, Resume) changes nothing else.
 */
const sequencePatch = z.object({
  name: z.string().min(1).max(200),
  senders: z.array(z.string()).min(1),
  speed: z.enum(["auto", "warmup", "steady", "fast"]),
  mode: z.enum(["sales", "marketing"]),
  triggerType: z.enum(["api", "contact_created", "segment_joined", "topic_subscribed"]),
  triggerRef: z.string().nullable(),
  stopOnReply: z.boolean(),
  stopOnUnsubscribe: z.boolean(),
  skipWeekends: z.boolean(),
  exitOnLeave: z.boolean(),
  status: z.enum(["draft", "active", "paused"]),
}).partial();
const GROUPS = ["eligible", "unsubscribed", "suppressed", "enrolled"] as const;
const stepBody = z.object({ id: z.string().optional(), delay: z.number().int().min(0).optional(), delayUnit: z.enum(sequences.DELAY_UNITS).optional(), subject: z.string().max(998).optional(), body: z.string().optional(), templateId: z.string().nullable().optional() })
  .refine((s) => sequences.delayMs(s.delay ?? 0, s.delayUnit ?? "days") <= sequences.MAX_DELAY_MS, { message: "a step's delay may be a year at most", path: ["delay"] });

export const sequenceRoutes = new Hono<AppEnv>()
  .get("/", zValidator("query", z.object({ domainId: z.string() })), async (c) => c.json(await Promise.all((await sequences.listSequences(c.get("account").id, c.req.valid("query").domainId)).map(sequences.serializeSequence))))
  .post("/", zValidator("json", sequenceBody.extend({ domainId: z.string() })), async (c) => {
    const { domainId, ...input } = c.req.valid("json");
    return c.json(await sequences.serializeSequence(await sequences.createSequence(c.get("account").id, domainId, input)), 201);
  })
  .get("/:id", async (c) => c.json(await sequences.serializeSequence(await sequences.getSequence(c.get("account").id, c.req.param("id")))))
  .patch("/:id", zValidator("json", sequencePatch), async (c) => c.json(await sequences.serializeSequence(await sequences.updateSequence(c.get("account").id, c.req.param("id"), c.req.valid("json")))))
  .delete("/:id", async (c) => { await sequences.removeSequence(c.get("account").id, c.req.param("id")); return c.body(null, 204); })
  .post("/:id/steps", zValidator("json", stepBody), async (c) => {
    const step = await sequences.saveStep(c.get("account").id, c.req.param("id"), c.req.valid("json"));
    return c.json({ id: step.id, delay: step.delay, delayUnit: step.delayUnit, subject: step.subject, body: step.body, templateId: step.templateId, sent: 0, opened: 0, replied: 0 }, 201);
  })
  .delete("/:id/steps/:stepId", async (c) => { await sequences.removeStep(c.get("account").id, c.req.param("id"), c.req.param("stepId")); return c.body(null, 204); })
  .post("/:id/steps/:stepId/move", zValidator("json", z.object({ dir: z.union([z.literal(-1), z.literal(1)]) })), async (c) => { await sequences.moveStep(c.get("account").id, c.req.param("id"), c.req.param("stepId"), c.req.valid("json").dir); return c.body(null, 204); })
  .get("/:id/enrollments", async (c) => {
    await sequences.getSequence(c.get("account").id, c.req.param("id"));
    const stepCount = (await sequences.listSteps(c.req.param("id"))).length;
    return c.json((await sequences.listEnrollments(c.req.param("id"))).map((r) => sequences.serializeEnrollment(r, stepCount)));
  })
  .post("/:id/enroll", zValidator("json", z.object({ contactId: z.string() })), async (c) => {
    const row = await sequences.enroll(c.get("account").id, c.req.param("id"), c.req.valid("json").contactId);
    return c.json({ enrolled: !!row }, row ? 201 : 200);
  })
  .get("/:id/audience", async (c) => c.json(await sequences.audience(c.get("account").id, c.req.param("id"))))
  .get("/:id/audience/contacts", zValidator("query", z.object({ group: z.enum(GROUPS).default("eligible"), limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().min(0).default(0) })), async (c) => c.json(await sequences.audienceContacts(c.get("account").id, c.req.param("id"), c.req.valid("query"))))
  .post("/:id/enroll-audience", async (c) => c.json(await sequences.enrollAudience(c.get("account").id, c.req.param("id"))))
  .post("/:id/continue", async (c) => c.json(await sequences.continueFinished(c.get("account").id, c.req.param("id"))));
