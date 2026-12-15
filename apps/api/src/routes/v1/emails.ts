import { Hono, type Context } from "hono";
import { z } from "zod";
import { emailStatusEnum } from "@openses/db";
import type { AppEnv } from "@/context";
import { requireApiKey } from "@/auth/middleware";
import { assertDomain, assertSendFrom, domainIds, scopeOf } from "@/auth/scope";
import { validate } from "@/lib/validate";
import { splitAddresses } from "@/lib/addresses";
import * as emails from "@/services/emails";
import { assertMaySendFrom } from "@/services/inboxes";
import { keyAccess } from "@/auth/inbox-access";

const addressList = z.union([z.string(), z.array(z.string())]).optional();

/**
 * Public send request.
 */
const sendBody = z.object({
  from: z.string().min(3),
  to: z.union([z.string(), z.array(z.string()).min(1)]),
  cc: addressList,
  bcc: addressList,
  reply_to: addressList,
  subject: z.string().max(998).default(""),
  html: z.string().optional(),
  text: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  attachments: z.array(z.object({ filename: z.string(), content: z.string(), content_type: z.string().optional() })).max(20).optional(),
  tags: z.record(z.string(), z.string()).optional(),
  tag: z.string().optional(),
  scheduled_at: z.string().optional(),
  template: z.string().optional(),
  variables: z.record(z.string(), z.string()).optional(),
});

function publicEmail(row: ReturnType<typeof emails.serializeEmail>) {
  return {
    id: row.id,
    status: row.status,
    from: row.from,
    to: row.to.split(", "),
    subject: row.subject,
    message_id: row.messageId || null,
    created_at: row.createdAt,
    scheduled_at: row.scheduledFor ?? null,
    tags: row.tags,
    events: row.events.map((e) => ({ type: e.type, at: e.at, detail: e.detail ?? null })),
  };
}

async function handleSend(c: Context<AppEnv>) {
  const body = sendBody.parse(await c.req.json());
  const scope = scopeOf(c);
  await assertSendFrom(scope, body.from);
  await assertMaySendFrom(scope.account.id, body.from, await keyAccess(scope));
  const row = await emails.send(c.get("account"), {
    from: body.from,
    to: splitAddresses(body.to),
    cc: splitAddresses(body.cc),
    bcc: splitAddresses(body.bcc),
    replyTo: splitAddresses(body.reply_to),
    subject: body.subject,
    html: body.html,
    text: body.text,
    headers: body.headers,
    attachments: body.attachments?.map((a) => ({ filename: a.filename, content: a.content, contentType: a.content_type })),
    tags: { ...body.tags, ...(body.tag ? { tag: body.tag } : {}) },
    scheduledAt: body.scheduled_at,
    templateId: body.template,
    variables: body.variables,
    idempotencyKey: c.req.header("idempotency-key"),
    source: "api",
    apiKeyId: scope.apiKey.id,
  });
  return c.json(publicEmail(emails.serializeEmail(row)), row.status === "scheduled" ? 202 : 201);
}

const listQuery = z.object({
  domain: z.string().optional(),
  status: z.enum(emailStatusEnum.enumValues).optional(),
  tag: z.string().optional(),
  q: z.string().optional(),
  days: z.coerce.number().int().positive().max(365).optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  page: z.coerce.number().int().positive().optional(),
});

/** An email by id, not found outside the key's domains. */
async function emailFor(c: Context<AppEnv>) {
  const row = await emails.get(c.get("account").id, c.req.param("id")!);
  await assertDomain(scopeOf(c), row.domainId, "email");
  return row;
}

export const v1Emails = new Hono<AppEnv>()
  .post("/", requireApiKey("send"), handleSend)
  .post("/send", requireApiKey("send"), handleSend)
  .get("/", requireApiKey("read"), validate("query", listQuery), async (c) => {
    const { domain, limit, page, ...f } = c.req.valid("query");
    const result = await emails.list(c.get("account").id, await domainIds(scopeOf(c), domain), { ...f, pageSize: limit, page });
    return c.json({ data: result.rows.map(publicEmail), total: result.total, page: result.page, limit: result.pageSize });
  })
  .get("/:id", requireApiKey("read"), async (c) => c.json(publicEmail(emails.serializeEmail(await emailFor(c)))))
  .post("/:id/cancel", requireApiKey("send"), async (c) => {
    const row = await emailFor(c);
    return c.json(publicEmail(emails.serializeEmail(await emails.cancel(row.accountId, row.id))));
  });
