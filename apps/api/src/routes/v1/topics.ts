import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "@/context";
import { requireApiKey } from "@/auth/middleware";
import { acrossDomains, mainDomains, scopeOf } from "@/auth/scope";
import { validate } from "@/lib/validate";
import * as topics from "@/services/topics";

/** `GET /v1/topics`: the topics contacts subscribe to, with subscriber counts. */
export const v1Topics = new Hono<AppEnv>()
  .get("/", requireApiKey("read"), validate("query", z.object({ domain: z.string().optional() })), async (c) => {
    const accountId = c.get("account").id;
    const mains = await mainDomains(scopeOf(c), c.req.valid("query").domain);
    const rows = await acrossDomains(mains, async (d) => {
      const list = await topics.listTopics(accountId, d.id);
      const counts = await topics.subscriberCounts(d.id, list.map((t) => t.id));
      return list.map((t) => ({ id: t.id, name: t.name, slug: t.slug, description: t.description, default: t.defaultOptIn, subscribers: counts[t.id] ?? 0 }));
    });
    return c.json({ data: rows.map(({ row, domain }) => ({ ...row, domain })) });
  });
