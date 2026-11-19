import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "@/context";
import { requireApiKey } from "@/auth/middleware";
import { acrossDomains, assertDomain, mainDomain, mainDomains, scopeOf } from "@/auth/scope";
import { validate } from "@/lib/validate";
import { ApiError } from "@/lib/errors";
import * as sequences from "@/services/sequences";
import * as contacts from "@/services/contacts";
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
  steps: z.array(z.object({ delay: z.number().int().min(0).max(365), delay_unit: z.enum(["hours", "days"]), template: z.string().min(1) })).min(1).max(50),
});

const contactRef = { contact_id: z.string().optional(), email: z.string().email().optional() };

/** A sequence by id, not found outside the key's domains. */
async function sequenceFor(c: Context<AppEnv>) {
  const scope = scopeOf(c);
  const seq = await sequences.getSequence(scope.account.id, c.req.param("id")!);
  await assertDomain(scope, seq.domainId, "sequence");
  return seq;
}

const contactRequired = () => ApiError.badRequest("validation_error", "contact_id or email is required");

/**
 * `GET /v1/sequences`, `PUT /v1/sequences` to create or update one by name with its steps, and
 * enrolling or stopping a contact by id or by email. Enrolling by email creates the contact if needed.
 */
export const v1Sequences = new Hono<AppEnv>()
  .get("/", requireApiKey("read"), validate("query", z.object({ domain: z.string().optional() })), async (c) => {
    const accountId = c.get("account").id;
    const rows = await acrossDomains(await mainDomains(scopeOf(c), c.req.valid("query").domain), (d) => sequences.listSequences(accountId, d.id));
    const data = await Promise.all(rows.map(async ({ row, domain }) => {
      const s = await sequences.serializeSequence(row);
      return { id: s.id, domain, name: s.name, status: s.status, mode: s.mode, trigger: s.triggerType, steps: s.steps.length, enrolled: s.enrolled, active: s.active, completed: s.completed, replied: s.replied, created_at: s.createdAt };
    }));
    return c.json({ data });
  })
  .post("/:id/enroll", requireApiKey("send"), validate("json", z.object({ ...contactRef, name: z.string().optional(), properties: z.record(z.string(), z.string()).optional() })), async (c) => {
    const body = c.req.valid("json");
    const seq = await sequenceFor(c);
    let contactId = body.contact_id;
    if (!contactId) {
      if (!body.email) throw contactRequired();
      contactId = (await contacts.upsertContact(seq.accountId, seq.domainId, { email: body.email, name: body.name, properties: body.properties, source: "api" })).contact.id;
    }
    const row = await sequences.enroll(seq.accountId, seq.id, contactId);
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
    const settings = { name: body.name, senders: body.senders, mode: body.mode, stopOnReply: body.stop_on_reply, stopOnUnsubscribe: body.stop_on_unsubscribe, skipWeekends: body.skip_weekends };
    const existing = (await sequences.listSequences(accountId, d.id)).find((s) => s.name === body.name);
    const seq = existing
      ? await sequences.updateSequence(accountId, existing.id, settings)
      : await sequences.createSequence(accountId, d.id, { ...settings, speed: "auto", triggerType: "api", triggerRef: null });
    // Update steps in place by position so running enrollments keep their place, then drop extras.
    const current = await sequences.listSteps(seq.id);
    for (const [i, step] of body.steps.entries()) {
      await sequences.saveStep(accountId, seq.id, { id: current[i]?.id, delay: step.delay, delayUnit: step.delay_unit, templateId: templateIds[i]!, subject: "", body: "" });
    }
    for (const extra of current.slice(body.steps.length)) await sequences.removeStep(accountId, seq.id, extra.id);
    const final = body.status ? await sequences.updateSequence(accountId, seq.id, { status: body.status }) : seq;
    const out = await sequences.serializeSequence(final);
    return c.json({ created: !existing, sequence: { id: out.id, domain: d.name, name: out.name, status: out.status, mode: out.mode, steps: out.steps.length } }, existing ? 200 : 201);
  });
