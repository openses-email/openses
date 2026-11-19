import { Hono } from "hono";
import { z } from "zod";
import type { Template } from "@openses/db";
import type { AppEnv } from "@/context";
import { requireApiKey } from "@/auth/middleware";
import { acrossDomains, allowedDomains, assertDomain, mainDomain, mainDomains, scopeOf } from "@/auth/scope";
import { validate } from "@/lib/validate";
import * as templates from "@/services/templates";

const summary = (t: Template, domain: string) => ({ id: t.id, name: t.name, subject: t.subject, variables: t.variables, domain, updated_at: t.updatedAt.toISOString() });

const upsertBody = z.object({ domain: z.string().optional(), name: z.string().min(1).max(200), subject: z.string().max(998), html: z.string().default(""), text: z.string().default("") });

/** `GET /v1/templates` lists templates; `GET /v1/templates/:id` adds the bodies; `PUT /v1/templates` creates or updates one by name. */
export const v1Templates = new Hono<AppEnv>()
  .get("/", requireApiKey("read"), validate("query", z.object({ domain: z.string().optional() })), async (c) => {
    const accountId = c.get("account").id;
    const rows = await acrossDomains(await mainDomains(scopeOf(c), c.req.valid("query").domain), (d) => templates.listTemplates(accountId, d.id));
    return c.json({ data: rows.map(({ row, domain }) => summary(row, domain)) });
  })
  .get("/:id", requireApiKey("read"), async (c) => {
    const scope = scopeOf(c);
    const row = await templates.getTemplate(scope.account.id, c.req.param("id"));
    await assertDomain(scope, row.domainId, "template");
    const domain = (await allowedDomains(scope)).find((d) => d.id === row.domainId)?.name ?? "";
    return c.json({ ...summary(row, domain), html: row.html, text: row.text });
  })
  .put("/", requireApiKey("manage"), validate("json", upsertBody), async (c) => {
    const { domain: name, ...input } = c.req.valid("json");
    const scope = scopeOf(c);
    const d = await mainDomain(scope, name);
    const existing = (await templates.listTemplates(scope.account.id, d.id)).find((t) => t.name === input.name);
    const row = existing ? await templates.updateTemplate(scope.account.id, existing.id, input) : await templates.createTemplate(scope.account.id, d.id, input);
    return c.json({ created: !existing, template: summary(row, d.name) }, existing ? 200 : 201);
  });
