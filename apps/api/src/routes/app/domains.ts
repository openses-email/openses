import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as domains from "@/services/domains";
import * as linkDomains from "@/services/link-domains";
import { sentLast30Days } from "@/services/stats";
import { adminOnly } from "@/auth/roles";
import { audit } from "@/services/audit";

const add = z.object({ name: z.string().min(3).max(253), region: z.string(), aliasOf: z.string().nullable().default(null), inboundSubdomain: z.string().max(253).nullable().optional() });
const patch = z.object({ fromName: z.string().max(120).optional(), tracking: z.boolean().optional(), inbound: z.boolean().optional(), inboundSubdomain: z.string().max(253).nullable().optional(), aliasOf: z.string().nullable().optional() });

export const domainRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const acc = c.get("account");
    const [rows, sent] = await Promise.all([domains.listDomains(acc.id), sentLast30Days(acc.id)]);
    return c.json(rows.map((d) => domains.serializeDomain(d, sent[d.id] ?? 0)));
  })
  .get("/ses-identities", async (c) => c.json(await domains.sesIdentities(c.get("account").id)))
  .post("/", adminOnly, zValidator("json", add), async (c) => {
    const row = await domains.addDomain(c.get("account").id, c.req.valid("json"));
    await audit(c, "domain.added", row.name, { region: row.region });
    return c.json(domains.serializeDomain(row), 201);
  })
  .get("/:id", async (c) => {
    const row = await domains.getDomain(c.get("account").id, c.req.param("id"));
    return c.json(domains.serializeDomain(row));
  })
  .post("/:id/check", async (c) => {
    const row = await domains.getDomain(c.get("account").id, c.req.param("id"));
    return c.json(domains.serializeDomain(await domains.checkDomain(row)));
  })
  // ----- link domain: unsubscribe links on the customer's own subdomain (services/link-domains.ts) -----
  .put("/:id/link-domain", adminOnly, zValidator("json", z.object({ host: z.string().min(4).max(253) })), async (c) => {
    const acc = c.get("account");
    const row = await linkDomains.start(acc.id, await domains.getDomain(acc.id, c.req.param("id")), c.req.valid("json").host);
    await audit(c, "link_domain.started", row.linkHost ?? "", { domain: row.name });
    return c.json(domains.serializeDomain(row));
  })
  .post("/:id/link-domain/check", async (c) => {
    const acc = c.get("account");
    await linkDomains.checkNow(await domains.getDomain(acc.id, c.req.param("id")));
    return c.json(domains.serializeDomain(await domains.getDomain(acc.id, c.req.param("id"))));
  })
  .delete("/:id/link-domain", adminOnly, async (c) => {
    const acc = c.get("account");
    const row = await linkDomains.remove(acc.id, await domains.getDomain(acc.id, c.req.param("id")));
    await audit(c, "link_domain.removed", row.name, {});
    return c.json(domains.serializeDomain(row));
  })
  .patch("/:id", adminOnly, zValidator("json", patch), async (c) => {
    const row = await domains.updateDomain(c.get("account").id, c.req.param("id"), c.req.valid("json"));
    await audit(c, "domain.updated", row.name, c.req.valid("json") as Record<string, unknown>);
    return c.json(domains.serializeDomain(row));
  })
  .delete("/:id", adminOnly, async (c) => {
    await domains.removeDomain(c.get("account").id, c.req.param("id"), { deleteIdentity: c.req.query("deleteIdentity") === "true" });
    await audit(c, "domain.removed", c.req.param("id"), { deleteIdentity: c.req.query("deleteIdentity") === "true" });
    return c.body(null, 204);
  });
