import { z } from "zod";
import { ApiError } from "@/lib/errors";
import * as broadcasts from "@/services/broadcasts";
import * as contacts from "@/services/contacts";
import * as sequences from "@/services/sequences";
import * as templates from "@/services/templates";
import { contactRef } from "./contacts";
import { clipHtml } from "./emails";
import { acrossDomains, assertDomain, mainDomain, mainDomains } from "@/auth/scope";
import { READ, WRITE, tool } from "./tool";

/** The automation an enroll/stop call names: `automation_id`, or `sequence_id` from before the rename. */
function automationId(a: { automation_id?: string; sequence_id?: string }): string {
  const id = a.automation_id ?? a.sequence_id;
  if (!id) throw ApiError.badRequest("validation_error", "automation_id is required");
  return id;
}

const domainFilter = z.string().optional().describe("Limit to one domain name; all domains otherwise");

export const marketingTools = [
  tool({
    name: "automations_list",
    title: "List automations",
    description: "The account's automations (emails sent to a contact one after another, on a delay, started by a trigger) with their steps and how many contacts are enrolled, active, finished and replied. Includes each automation's id.",
    kind: "read",
    access: READ,
    input: z.object({ domain: domainFilter }),
    run: async (ctx, a) => {
      const rows = await acrossDomains(await mainDomains(ctx, a.domain), (d) => sequences.listSequences(ctx.account.id, d.id));
      return {
        automations: await Promise.all(rows.map(async ({ row, domain }) => {
          const s = await sequences.serializeSequence(row);
          return {
            id: s.id, domain, name: s.name, status: s.status, enrolled: s.enrolled, active: s.active, completed: s.completed, replied: s.replied,
            steps: s.steps.map((st, i) => ({ step: i + 1, delay: `${st.delay} ${st.delayUnit}`, subject: st.subject, sent: st.sent, opened: st.opened, replied: st.replied })),
          };
        })),
      };
    },
  }),
  tool({
    name: "automations_enroll",
    title: "Enroll a contact in an automation",
    description: "Put a contact into an active automation, by contact id or email (the contact is created if it does not exist). The automation then emails them on its schedule.",
    kind: "send",
    access: WRITE,
    input: z.object({ automation_id: z.string().optional().describe("Automation id, seq_…"), sequence_id: z.string().optional().describe("Old name for automation_id"), ...contactRef, name: z.string().optional().describe("Name, when the contact is new") }),
    run: async (ctx, a) => {
      const seq = await sequences.getSequence(ctx.account.id, automationId(a));
      await assertDomain(ctx, seq.domainId, "automation");
      let contactId = a.contact_id;
      if (!contactId) {
        if (!a.email) throw ApiError.badRequest("validation_error", "contact_id or email is required");
        contactId = (await contacts.upsertContact(ctx.account.id, seq.domainId, { email: a.email, name: a.name, source: "api" }, { updateExisting: false })).contact.id;
      }
      const row = await sequences.enroll(ctx.account.id, seq.id, contactId);
      return { enrolled: !!row, contact_id: contactId, automation_id: seq.id, note: row ? undefined : "not enrolled: the contact is already in this automation or has unsubscribed" };
    },
  }),
  tool({
    name: "automations_stop",
    title: "Remove a contact from an automation",
    description: "Take a contact out of an automation so no further steps are sent.",
    kind: "write",
    destructive: true,
    access: WRITE,
    input: z.object({ automation_id: z.string().optional().describe("Automation id, seq_…"), sequence_id: z.string().optional().describe("Old name for automation_id"), ...contactRef }),
    run: async (ctx, a) => {
      const seq = await sequences.getSequence(ctx.account.id, automationId(a));
      await assertDomain(ctx, seq.domainId, "automation");
      if (!a.contact_id && !a.email) throw ApiError.badRequest("validation_error", "contact_id or email is required");
      const contact = a.contact_id ? await contacts.getContact(ctx.account.id, a.contact_id) : await contacts.findByEmail(seq.domainId, a.email!.trim().toLowerCase());
      const row = contact && (await sequences.activeEnrollment(seq.id, contact.id));
      if (!row) return { stopped: false, note: "the contact has no active enrollment in this automation" };
      await sequences.exit(row.id, "exited");
      return { stopped: true, contact_id: row.contactId, automation_id: seq.id };
    },
  }),
  tool({
    name: "templates_list",
    title: "List templates",
    description: "The account's email templates with their subject and the {{placeholders}} each one takes. An email can be sent from a template by its id or name.",
    kind: "read",
    access: READ,
    input: z.object({ domain: domainFilter }),
    run: async (ctx, a) => {
      const rows = await acrossDomains(await mainDomains(ctx, a.domain), (d) => templates.listTemplates(ctx.account.id, d.id));
      return { templates: rows.map(({ row, domain }) => ({ id: row.id, domain, name: row.name, subject: row.subject, variables: row.variables, updated_at: row.updatedAt.toISOString() })) };
    },
  }),
  tool({
    name: "templates_get",
    title: "Get a template",
    description: "One template with its subject, HTML and text bodies.",
    kind: "read",
    access: READ,
    input: z.object({ id: z.string().describe("Template id, tpl_…") }),
    run: async (ctx, a) => {
      const row = await templates.getTemplate(ctx.account.id, a.id);
      await assertDomain(ctx, row.domainId, "template");
      const t = templates.serializeTemplate(row);
      return { id: t.id, name: t.name, subject: t.subject, variables: t.variables, text: t.text, html: clipHtml(t.html), updated_at: t.updatedAt };
    },
  }),
  tool({
    name: "templates_upsert",
    title: "Create or update a template",
    description: "Create a template, or update one by id or by name. Only the fields you pass change. Use {{name}} placeholders; they are filled from the variables given when sending.",
    kind: "write",
    destructive: true,
    access: WRITE,
    input: z.object({
      domain: z.string().optional().describe("Domain name, e.g. example.com. Optional when the key reaches one domain."),
      id: z.string().optional().describe("Template id to update; without it the template is matched by name"),
      name: z.string().min(1),
      subject: z.string().optional(),
      html: z.string().optional(),
      text: z.string().optional(),
    }),
    run: async (ctx, { domain, id, ...input }) => {
      let existing = id ? await templates.getTemplate(ctx.account.id, id) : undefined;
      if (existing) await assertDomain(ctx, existing.domainId, "template");
      const d = existing ? null : await mainDomain(ctx, domain);
      if (d) existing = (await templates.listTemplates(ctx.account.id, d.id)).find((t) => t.name === input.name);
      const row = existing
        ? await templates.updateTemplate(ctx.account.id, existing.id, input)
        : await templates.createTemplate(ctx.account.id, d!.id, { name: input.name, subject: input.subject ?? "", html: input.html ?? "", text: input.text ?? "" });
      return { created: !existing, template: { id: row.id, name: row.name, subject: row.subject, variables: row.variables } };
    },
  }),
  tool({
    name: "campaigns_list",
    title: "List campaigns",
    description: "The account's campaigns (one email to a topic or segment, sent now or scheduled), newest first, with status and results: recipients, delivered, opened, clicked, bounced, unsubscribed.",
    kind: "read",
    access: READ,
    input: z.object({ domain: domainFilter, status: z.enum(["draft", "scheduled", "sending", "sent", "canceled"]).optional() }),
    run: async (ctx, a) => {
      const rows = (await acrossDomains(await mainDomains(ctx, a.domain), (d) => broadcasts.listBroadcasts(ctx.account.id, d.id))).filter(({ row }) => !a.status || row.status === a.status);
      const list = await Promise.all(rows.map(async ({ row, domain }) => {
        const b = await broadcasts.serializeBroadcast(row);
        return { id: b.id, domain, name: b.name, subject: b.subject, status: b.status, recipients: b.recipients, delivered: b.delivered, opened: b.opened, clicked: b.clicked, bounced: b.bounced, unsubscribed: b.unsubscribed, scheduled_for: b.scheduledFor ?? null, sent_at: b.sentAt ?? null, created_at: b.createdAt };
      }));
      return { campaigns: list.sort((x, y) => y.created_at.localeCompare(x.created_at)) };
    },
  }),
];
