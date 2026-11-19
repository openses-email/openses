import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as suppressions from "@/services/suppressions";
import { audit } from "@/services/audit";
import { PAGE_SIZE } from "@/lib/paging";

export const suppressionRoutes = new Hono<AppEnv>()
  .get("/", zValidator("query", z.object({ q: z.string().optional(), reason: z.enum(["bounce", "complaint", "manual"]).optional(), page: z.coerce.number().int().positive().optional() })), async (c) => {
    const acc = c.get("account");
    const { page = 1, ...f } = c.req.valid("query");
    const [{ rows, total }, counts] = await Promise.all([suppressions.pageSuppressions(acc.id, f, page, PAGE_SIZE), suppressions.counts(acc.id)]);
    return c.json({ rows: rows.map(suppressions.serializeSuppression), counts, total, page, pageSize: PAGE_SIZE });
  })
  .post("/", zValidator("json", z.object({ email: z.string().email(), detail: z.string().max(200).default("") })), async (c) => {
    const { email, detail } = c.req.valid("json");
    const row = await suppressions.addManual(c.get("account").id, email, detail);
    await audit(c, "suppression.added", email);
    return c.json(suppressions.serializeSuppression(row), 201);
  })
  .post("/sync", async (c) => c.json(await suppressions.sync(c.get("account").id)))
  .delete("/:id", async (c) => { await suppressions.remove(c.get("account").id, c.req.param("id")); await audit(c, "suppression.removed", c.req.param("id")); return c.body(null, 204); });
