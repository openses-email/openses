import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as keys from "@/services/api-keys";
import * as usage from "@/services/api-usage";
import { adminOnly } from "@/auth/roles";
import { audit } from "@/services/audit";

const create = z.object({
  name: z.string().min(1).max(120),
  access: z.enum(["full", "send", "read"]).default("full"),
  domainId: z.string().nullable().default(null),
  expiresAt: z.string().datetime().nullable().default(null),
});

export const apiKeyRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const [rows, counts] = await Promise.all([keys.listKeys(c.get("account").id), usage.requestsLast30Days(c.get("account").id)]);
    return c.json(rows.map((k) => keys.serializeKey(k, counts[k.id] ?? 0)));
  })
  .get("/requests", async (c) => c.json(await usage.recentErrors(c.get("account").id)))
  .post("/", adminOnly, zValidator("json", create), async (c) => {
    const { row, key } = await keys.createKey(c.get("account").id, c.req.valid("json"));
    await audit(c, "api_key.created", row.id, { name: row.name, access: row.access });
    return c.json({ ...keys.serializeKey(row), key }, 201);
  })
  .delete("/:id", adminOnly, async (c) => {
    await keys.revokeKey(c.get("account").id, c.req.param("id"));
    await audit(c, "api_key.revoked", c.req.param("id"));
    return c.body(null, 204);
  });
