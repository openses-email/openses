import { Hono } from "hono";
import type { AppEnv } from "@/context";
import { requireApiKey } from "@/auth/middleware";
import { allowedDomains, scopeOf } from "@/auth/scope";

/** `GET /v1/domains`: the main domains and aliases the key can use. Aliases name their main domain. */
export const v1Domains = new Hono<AppEnv>()
  .get("/", requireApiKey("read"), async (c) => {
    const all = await allowedDomains(scopeOf(c));
    const nameOf = (id: string | null) => all.find((d) => d.id === id)?.name ?? null;
    return c.json({
      data: all.map((d) => ({
        id: d.id, name: d.name, status: d.status, region: d.region, alias_of: nameOf(d.aliasOf),
        aliases: all.filter((a) => a.aliasOf === d.id).map((a) => a.name), receiving: d.inbound, created_at: d.createdAt.toISOString(),
      })),
    });
  });
