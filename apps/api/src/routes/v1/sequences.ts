import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "@/context";
import { requireApiKey } from "@/auth/middleware";
import { acrossDomains, assertDomain, mainDomain, mainDomains, scopeOf } from "@/auth/scope";
import { validate } from "@/lib/validate";
import { ApiError } from "@/lib/errors";
import * as sequences from "@/services/sequences";
import * as contacts from "@/services/contacts";
import * as segments from "@/services/segments";
import * as templates from "@/services/templates";

const upsertBody = z.object({
  domain: z.string().optional(),
  name: z.string().min(1).max(200),
  senders: z.array(z.string()).min(1),
  mode: z.enum(["sales", "marketing"]).default("marketing"),
  status: z.enum(["draft", "active", "paused"]).optional(),
  stop_on_reply: z.boolean().default(true),
  stop_on_unsubscribe: z.boolean().default(true),
  skip_weekends: z.boolean().default(false),
  /** The segment the sequence is for, by id or name; null removes it. */
  segment: z.string().min(1).nullable().optional(),
  exit_on_leave: z.boolean().optional(),
  steps: z.array(z.object({ delay: z.number().int().min(0), delay_unit: z.enum(sequences.DELAY_UNITS), template: z.string().min(1) }).refine((s) => sequences.delayMs(s.delay, s.delay_unit) <= sequences.MAX_DELAY_MS, { message: "a step's delay may be a year at most", path: ["delay"] })).min(1).max(50),
});

const contactRef = { contact_id: z.string().optional(), email: z.string().email().optional() };

/** A sequence by id, not found outside the key's domains. */
async function sequenceFor(c: Context<AppEnv>) {
  const scope = scopeOf(c);
  const seq = await sequences.getSequence(scope.account.id, c.req.param("id")!);
  await assertDomain(scope, seq.domainId, "automation");
  return seq;
}

const contactRequired = () => ApiError.badRequest("validation_error", "contact_id or email is required");

/**
 * `GET /v1/sequences`, `PUT /v1/sequences` to create or update one by name with its steps, and
 * enrolling or stopping a contact by id or by email. Enrolling by email creates the contact if needed.
 * A sequence with a segment also has `GET /:id/audience` (who it would email), `POST /:id/enroll-audience`
 * (enroll them all) and `POST /:id/continue` (send newly added steps to contacts who already finished).
 */
export const v1Sequences = new Hono<AppEnv>()
  .get("/", requireApiKey("read"), validate("query", z.object({ domain: z.string().optional() })), async (c) => {
    const accountId = c.get("account").id;
    const rows = await acrossDomains(await mainDomains(scopeOf(c), c.req.valid("query").domain), (d) => sequences.listSequences(accountId, d.id));
    const data = await Promise.all(rows.map(async ({ row, domain }) => {
      const s = await sequences.serializeSequence(row);
      return { id: s.id, domain, name: s.name, status: s.status, mode: s.mode, trigger: s.triggerType, segment_id: s.triggerType === "segment_joined" ? s.triggerRef : null, exit_on_leave: s.exitOnLeave, steps: s.steps.length, enrolled: s.enrolled, active: s.active, completed: s.completed, replied: s.replied, waiting: s.waiting, created_at: s.createdAt };
    }));
    return c.json({ data });
  })
  .post("/:id/enroll", requireApiKey("send"), validate("json", z.object({ ...contactRef, name: z.string().optional(), properties: z.record(z.string(), z.string()).optional(), restart: z.boolean().optional() })), async (c) => {
    const body = c.req.valid("json");
    const seq = await sequenceFor(c);
    let contactId = body.contact_id;
    if (!contactId) {
      if (!body.email) throw contactRequired();
      contactId = (await contacts.upsertContact(seq.accountId, seq.domainId, { email: body.email, name: body.name, properties: body.properties, source: "api" })).contact.id;
    }
    const row = await sequences.enroll(seq.accountId, seq.id, contactId, { restart: body.restart });
    return c.json({ enrolled: !!row, contact_id: contactId, sequence_id: seq.id }, row ? 201 : 200);
  })
  .post("/:id/stop", requireApiKey("send"), validate("json", z.object(contactRef)), async (c) => {
    const body = c.req.valid("json");
    const seq = await sequenceFor(c);
    if (!body.contact_id && !body.email) throw contactRequired();
    const contact = body.contact_id ? await contacts.getContact(seq.accountId, body.contact_id) : await contacts.findByEmail(seq.domainId, body.email!.trim().toLowerCase());
    const row = contact && (await sequences.activeEnrollment(seq.id, contact.id));
    if (row) await sequences.exit(row.id, "exited");
    return c.json({ stopped: !!row, contact_id: contact?.id ?? null, sequence_id: seq.id });
  })
  .put("/", requireApiKey("manage"), validate("json", upsertBody), async (c) => {
    const body = c.req.valid("json");
    const scope = scopeOf(c);
    const accountId = scope.account.id;
    const d = await mainDomain(scope, body.domain);
    // Steps name their template by id or name; resolve them all before changing anything.
    const all = await templates.listTemplates(accountId, d.id);
    const templateIds = body.steps.map((step) => {
      const t = all.find((x) => x.id === step.template) ?? all.find((x) => x.name === step.template);
      if (!t) throw ApiError.badRequest("unknown_template", `no template "${step.template}" on ${d.name}`);
      return t.id;
    });
    // The audience changes only when the request names it, so an update that leaves it out keeps what is there.
    const audience: { triggerType?: "api" | "segment_joined"; triggerRef?: string | null; exitOnLeave?: boolean } = {};
    if (body.segment) {
      const all = await segments.listSegments(accountId, d.id);
      const segment = all.find((x) => x.id === body.segment) ?? all.find((x) => x.name === body.segment);
      if (!segment) throw ApiError.badRequest("unknown_segment", `no segment "${body.segment}" on ${d.name}`);
      Object.assign(audience, { triggerType: "segment_joined", triggerRef: segment.id });
    } else if (body.segment === null) {
      Object.assign(audience, { triggerType: "api", triggerRef: null });
    }
    if (body.exit_on_leave !== undefined) audience.exitOnLeave = body.exit_on_leave;
    const settings = { name: body.name, senders: body.senders, mode: body.mode, stopOnReply: body.stop_on_reply, stopOnUnsubscribe: body.stop_on_unsubscribe, skipWeekends: body.skip_weekends, ...audience };
    const existing = (await sequences.listSequences(accountId, d.id)).find((s) => s.name === body.name);
    const seq = existing
      ? await sequences.updateSequence(accountId, existing.id, settings)
      : await sequences.createSequence(accountId, d.id, { speed: "auto", triggerType: "api", triggerRef: null, ...settings });
    // Update steps in place by position so running enrollments keep their place, then drop extras.
    const current = await sequences.listSteps(seq.id);
    for (const [i, step] of body.steps.entries()) {
      await sequences.saveStep(accountId, seq.id, { id: current[i]?.id, delay: step.delay, delayUnit: step.delay_unit, templateId: templateIds[i]!, subject: "", body: "" });
    }
    for (const extra of current.slice(body.steps.length)) await sequences.removeStep(accountId, seq.id, extra.id);
    const final = body.status ? await sequences.updateSequence(accountId, seq.id, { status: body.status }) : seq;
    const out = await sequences.serializeSequence(final);
    return c.json({ created: !existing, sequence: { id: out.id, domain: d.name, name: out.name, status: out.status, mode: out.mode, segment_id: out.triggerType === "segment_joined" ? out.triggerRef : null, exit_on_leave: out.exitOnLeave, steps: out.steps.length, waiting: out.waiting } }, existing ? 200 : 201);
  })
  .get("/:id/audience", requireApiKey("read"), validate("query", z.object({ list: z.enum(["eligible", "unsubscribed", "suppressed", "enrolled"]).optional(), limit: z.coerce.number().int().min(1).max(500).default(100), offset: z.coerce.number().int().min(0).default(0) })), async (c) => {
    const seq = await sequenceFor(c);
    const q = c.req.valid("query");
    const a = await sequences.audience(seq.accountId, seq.id);
    const contactsOut = q.list ? await sequences.audienceContacts(seq.accountId, seq.id, { group: q.list, limit: q.limit, offset: q.offset }) : undefined;
    return c.json({ sequence_id: seq.id, segment: a.segment, matching: a.matching, unsubscribed: a.unsubscribed, suppressed: a.suppressed, already_enrolled: a.enrolled, will_receive: a.willReceive, minutes_to_enroll: a.minutes, ...(contactsOut ? { contacts: contactsOut } : {}) });
  })
  .post("/:id/enroll-audience", requireApiKey("send"), async (c) => {
    const seq = await sequenceFor(c);
    // Optional `per_hour`: the rate for this enrollment's first step, instead of the sequence's speed.
    const body = z.object({ per_hour: z.number().int().min(1).max(100_000).optional() }).safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) throw ApiError.badRequest("invalid_per_hour", "per_hour must be a whole number from 1 to 100000");
    const out = await sequences.enrollAudience(seq.accountId, seq.id, { perHour: body.data.per_hour });
    return c.json({ sequence_id: seq.id, enrolled: out.enrolled, finishes_at: out.finishesAt });
  })
  .post("/:id/continue", requireApiKey("send"), async (c) => {
    const seq = await sequenceFor(c);
    return c.json({ sequence_id: seq.id, ...(await sequences.continueFinished(seq.accountId, seq.id)) });
  });
