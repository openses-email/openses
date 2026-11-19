import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as emails from "@/services/emails";
import * as stats from "@/services/stats";
import * as webhooks from "@/services/webhooks";
import { splitAddresses } from "@/lib/addresses";

const filter = z.object({
  domainId: z.string(),
  q: z.string().optional(),
  status: z.string().optional(),
  tag: z.string().optional(),
  from: z.string().optional(),
  days: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().max(100).optional(),
});

/** What the dashboard's Send dialog posts. Address fields are comma separated strings. */
const compose = z.object({
  from: z.string().min(3),
  to: z.string().min(3),
  cc: z.string().optional(),
  bcc: z.string().optional(),
  replyTo: z.string().optional(),
  subject: z.string().max(998).default(""),
  html: z.string().optional(),
  text: z.string().optional(),
  tag: z.string().max(256).optional(),
  sendAt: z.string().optional(),
  attachments: z.array(z.object({ filename: z.string(), content: z.string(), contentType: z.string().optional() })).optional(),
  templateId: z.string().nullable().optional(),
  variables: z.record(z.string(), z.string()).optional(),
});

export const emailRoutes = new Hono<AppEnv>()
  .get("/", zValidator("query", filter), async (c) => {
    const { domainId, status, ...f } = c.req.valid("query");
    const scope = await stats.domainScope(c.get("account").id, domainId);
    const statusFilter = status && status !== "all" ? (status as emails.EmailFilter["status"]) : undefined;
    return c.json(await emails.list(c.get("account").id, scope, { ...f, status: statusFilter }));
  })
  .get("/tags", zValidator("query", z.object({ domainId: z.string() })), async (c) => {
    const scope = await stats.domainScope(c.get("account").id, c.req.valid("query").domainId);
    return c.json(await emails.tags(c.get("account").id, scope));
  })
  .post("/", zValidator("json", compose), async (c) => {
    const body = c.req.valid("json");
    const row = await emails.send(c.get("account"), {
      from: body.from,
      to: splitAddresses(body.to),
      cc: splitAddresses(body.cc),
      bcc: splitAddresses(body.bcc),
      replyTo: splitAddresses(body.replyTo),
      subject: body.subject,
      html: body.html,
      text: body.text,
      tags: body.tag ? { tag: body.tag } : undefined,
      scheduledAt: body.sendAt,
      attachments: body.attachments,
      templateId: body.templateId ?? undefined,
      variables: body.variables,
      source: "dashboard",
    });
    return c.json(emails.serializeEmail(row), 201);
  })
  .get("/:id", async (c) => {
    return c.json(emails.serializeEmail(await emails.get(c.get("account").id, c.req.param("id"))));
  })
  .get("/:id/deliveries", async (c) => c.json(await webhooks.deliveriesForEmail(c.get("account").id, c.req.param("id"))))
  .post("/:id/cancel", async (c) => {
    const row = await emails.cancel(c.get("account").id, c.req.param("id"));
    return c.json(emails.serializeEmail(row));
  });
