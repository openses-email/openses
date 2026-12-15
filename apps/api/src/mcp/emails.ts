import { z } from "zod";
import { splitAddresses } from "@/lib/addresses";
import * as emails from "@/services/emails";
import { assertMaySendFrom } from "@/services/inboxes";
import { keyAccess } from "@/auth/inbox-access";
import * as suppressions from "@/services/suppressions";
import { assertAccountWide, assertDomain, assertSendFrom, domainIds } from "@/auth/scope";
import { READ, WRITE, tool } from "./tool";

/** Longest HTML body returned by a tool; agents read the text part. */
export const MAX_HTML = 20_000;
export const clipHtml = (html: string) => (html.length > MAX_HTML ? `${html.slice(0, MAX_HTML)}…` : html);

type EmailRow = ReturnType<typeof emails.serializeEmail>;

const emailSummary = (e: EmailRow) => ({ id: e.id, status: e.status, from: e.from, to: e.to, subject: e.subject, tag: e.tag ?? null, created_at: e.createdAt, scheduled_at: e.scheduledFor ?? null });

const emailDetail = (e: EmailRow) => ({
  ...emailSummary(e),
  cc: e.cc ?? null,
  reply_to: e.replyTo ?? null,
  message_id: e.messageId || null,
  source: e.source,
  error: e.error ?? null,
  text: e.text,
  html: clipHtml(e.html),
  attachments: e.attachments.map((a) => a.filename),
  events: e.events.map((ev) => ({ type: ev.type, at: ev.at, detail: ev.detail ?? null })),
});

const suppression = (s: ReturnType<typeof suppressions.serializeSuppression>) => ({ id: s.id, email: s.email, reason: s.reason, detail: s.detail ?? null, at: s.at });

const addresses = z.union([z.string(), z.array(z.string())]);

export const emailTools = [
  tool({
    name: "emails_send",
    title: "Send an email",
    description: "Send an email from a verified domain of the account. Give html, text or a template. Returns the email id and status. Answers to it do not land in an inbox; inbox conversations have their own compose and reply.",
    kind: "send",
    access: ["full", "send"],
    input: z.object({
      from: z.string().min(3).describe('Sender, "Name <you@example.com>" or a bare address on a verified domain'),
      to: addresses.describe("One address, a comma-separated list or an array"),
      cc: addresses.optional(),
      bcc: addresses.optional(),
      reply_to: addresses.optional(),
      subject: z.string().max(998).optional(),
      html: z.string().optional(),
      text: z.string().optional(),
      template: z.string().optional().describe("Template id or name; subject and body come from it"),
      variables: z.record(z.string(), z.string()).optional().describe("Values for the template's {{placeholders}}"),
      tag: z.string().optional().describe("A label to find the email by later"),
      scheduled_at: z.string().optional().describe("ISO 8601 time to send at; omit to send now"),
      idempotency_key: z.string().max(200).optional().describe("Any string unique to this email. Sending again with the same key returns the first email instead of sending twice, so a retry is safe."),
    }),
    run: async (ctx, a) => {
      await assertSendFrom(ctx, a.from);
      await assertMaySendFrom(ctx.account.id, a.from, await keyAccess(ctx));
      const row = await emails.send(ctx.account, {
        from: a.from, to: splitAddresses(a.to), cc: splitAddresses(a.cc), bcc: splitAddresses(a.bcc), replyTo: splitAddresses(a.reply_to),
        subject: a.subject ?? "", html: a.html, text: a.text, templateId: a.template, variables: a.variables,
        tags: a.tag ? { tag: a.tag } : {}, scheduledAt: a.scheduled_at, idempotencyKey: a.idempotency_key, source: "api", apiKeyId: ctx.apiKey.id,
      });
      return emailSummary(emails.serializeEmail(row));
    },
  }),
  tool({
    name: "emails_search",
    title: "Search sent emails",
    description: "Search the log of sent emails, newest first, by recipient, sender or subject text, status, tag and age.",
    kind: "read",
    access: READ,
    input: z.object({
      domain: z.string().optional().describe("Limit to one domain name; all domains otherwise"),
      q: z.string().optional().describe("Text in the recipient, sender or subject, or an email id"),
      status: z.enum(["scheduled", "sent", "delivered", "opened", "clicked", "bounced", "complained", "rejected", "delayed", "failed", "canceled"]).optional(),
      tag: z.string().optional(),
      days: z.number().int().positive().max(365).optional().describe("Only emails from the last N days"),
      limit: z.number().int().positive().max(100).optional().describe("Default 25"),
      page: z.number().int().positive().optional(),
    }),
    run: async (ctx, a) => {
      const page = await emails.list(ctx.account.id, await domainIds(ctx, a.domain), { q: a.q, status: a.status, tag: a.tag, days: a.days, pageSize: a.limit, page: a.page });
      return { total: page.total, page: page.page, limit: page.pageSize, emails: page.rows.map(emailSummary) };
    },
  }),
  tool({
    name: "emails_get",
    title: "Get an email",
    description: "One email with its body and full timeline of events (sent, delivered, opened, clicked, bounced, complained).",
    kind: "read",
    access: READ,
    input: z.object({ id: z.string().describe("Email id, em_…") }),
    run: async (ctx, a) => {
      const row = await emails.get(ctx.account.id, a.id);
      await assertDomain(ctx, row.domainId, "email");
      return emailDetail(emails.serializeEmail(row));
    },
  }),
  tool({
    name: "emails_cancel",
    title: "Cancel a scheduled email",
    description: "Cancel an email that is scheduled and has not been sent yet.",
    kind: "delete",
    access: ["full", "send"],
    input: z.object({ id: z.string().describe("Email id, em_…") }),
    run: async (ctx, a) => {
      const row = await emails.get(ctx.account.id, a.id);
      await assertDomain(ctx, row.domainId, "email");
      return emailSummary(emails.serializeEmail(await emails.cancel(ctx.account.id, row.id)));
    },
  }),
  tool({
    name: "suppressions_list",
    title: "List suppressed addresses",
    description: "Addresses the account does not send to, newest first: hard bounces, complaints and ones added by hand. Emails to them are rejected.",
    kind: "read",
    access: READ,
    input: z.object({
      q: z.string().optional().describe("Text in the address"),
      reason: z.enum(["bounce", "complaint", "manual"]).optional(),
      limit: z.number().int().positive().max(500).optional().describe("Default 100"),
    }),
    run: async (ctx, a) => {
      const [rows, counts] = await Promise.all([suppressions.listSuppressions(ctx.account.id, { q: a.q, reason: a.reason }, a.limit ?? 100), suppressions.counts(ctx.account.id)]);
      return { counts, suppressions: rows.map((r) => suppression(suppressions.serializeSuppression(r))) };
    },
  }),
  tool({
    name: "suppressions_add",
    title: "Suppress an address",
    description: "Stop all sending to an address, in every region of the account.",
    kind: "write",
    access: WRITE,
    input: z.object({ email: z.string().email(), note: z.string().max(200).optional().describe("Why, for the record") }),
    run: async (ctx, a) => {
      assertAccountWide(ctx, "the suppression list");
      return suppression(suppressions.serializeSuppression(await suppressions.addManual(ctx.account.id, a.email.trim().toLowerCase(), a.note ?? "Added through MCP")));
    },
  }),
  tool({
    name: "suppressions_remove",
    title: "Unsuppress an address",
    description: "Take an address off the suppression list so it can be sent to again. Do this only when the address is known to work; sending to a bad address again hurts the domain's reputation.",
    kind: "write",
    destructive: true,
    access: WRITE,
    input: z.object({ email: z.string().email() }),
    run: async (ctx, a) => {
      assertAccountWide(ctx, "the suppression list");
      const email = a.email.trim().toLowerCase();
      const row = (await suppressions.listSuppressions(ctx.account.id, { q: email })).find((s) => s.email === email);
      if (!row) return { removed: false, note: `${email} is not suppressed` };
      await suppressions.remove(ctx.account.id, row.id);
      return { removed: true, email };
    },
  }),
];
