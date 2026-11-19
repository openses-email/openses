import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as templates from "@/services/templates";
import * as domains from "@/services/domains";
import * as emails from "@/services/emails";
import { fromAddresses } from "@/services/inboxes";
import { formatFrom, resolveSenders } from "@/services/sending";

const body = z.object({ name: z.string().min(1).max(120), subject: z.string().max(998).default(""), html: z.string().default(""), text: z.string().default("") });

export const templateRoutes = new Hono<AppEnv>()
  .get("/", zValidator("query", z.object({ domainId: z.string() })), async (c) => {
    const rows = await templates.listTemplates(c.get("account").id, c.req.valid("query").domainId);
    return c.json(rows.map(templates.serializeTemplate));
  })
  .post("/", zValidator("json", body.extend({ domainId: z.string() })), async (c) => {
    const { domainId, ...input } = c.req.valid("json");
    await domains.getDomain(c.get("account").id, domainId);
    return c.json(templates.serializeTemplate(await templates.createTemplate(c.get("account").id, domainId, input)), 201);
  })
  /** Sends the editor's current (unsaved) content to one address, rendered with the sample values. */
  .post("/test", zValidator("json", z.object({ domainId: z.string(), from: z.string().optional(), to: z.string().email(), subject: z.string().max(998), html: z.string(), text: z.string().default(""), variables: z.record(z.string(), z.string()).default({}) })), async (c) => {
    const account = c.get("account");
    const b = c.req.valid("json");
    const domain = await domains.getDomain(account.id, b.domainId);
    const from = b.from || (await fromAddresses(account.id, b.domainId))[0]!;
    const [sender] = await resolveSenders(account.id, b.domainId, [from]);
    const fill = (s: string) => templates.render(s, b.variables);
    const email = await emails.send(account, {
      from: formatFrom(sender!.address, domain.fromName), to: [b.to], replyTo: sender!.replyTo ? [sender!.replyTo] : undefined,
      subject: `[Test] ${fill(b.subject)}`, html: fill(b.html) || undefined, text: fill(b.text) || undefined, tags: { template_test: "1" }, source: "dashboard",
    });
    return c.json(emails.serializeEmail(email));
  })
  .get("/:id", async (c) => c.json(templates.serializeTemplate(await templates.getTemplate(c.get("account").id, c.req.param("id")))))
  .patch("/:id", zValidator("json", body.partial()), async (c) => c.json(templates.serializeTemplate(await templates.updateTemplate(c.get("account").id, c.req.param("id"), c.req.valid("json")))))
  .post("/:id/duplicate", async (c) => c.json(templates.serializeTemplate(await templates.duplicateTemplate(c.get("account").id, c.req.param("id"))), 201))
  .delete("/:id", async (c) => { await templates.removeTemplate(c.get("account").id, c.req.param("id")); return c.body(null, 204); });
