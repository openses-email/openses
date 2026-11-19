import { Hono } from "hono";
import { z } from "zod";
import type { Suppression } from "@openses/db";
import type { AppEnv } from "@/context";
import { requireAccountWide, requireApiKey } from "@/auth/middleware";
import { validate } from "@/lib/validate";
import { ApiError } from "@/lib/errors";
import { audit } from "@/services/audit";
import * as suppressions from "@/services/suppressions";

const publicSuppression = (s: Suppression) => ({ id: s.id, email: s.email, reason: s.reason, region: s.region, detail: s.detail ?? null, email_id: s.emailId ?? null, created_at: s.createdAt.toISOString() });

/** The list covers every domain of the account, so keys limited to one domain cannot use it. */
const accountWide = requireAccountWide("the suppression list");

export const v1Suppressions = new Hono<AppEnv>()
  .get("/", requireApiKey("read"), accountWide, validate("query", z.object({ q: z.string().optional(), reason: z.enum(["bounce", "complaint", "manual"]).optional(), limit: z.coerce.number().int().positive().max(500).default(100), page: z.coerce.number().int().positive().default(1) })), async (c) => {
    const { limit, page, ...f } = c.req.valid("query");
    const accountId = c.get("account").id;
    const [{ rows, total }, counts] = await Promise.all([suppressions.pageSuppressions(accountId, f, page, limit), suppressions.counts(accountId)]);
    return c.json({ data: rows.map(publicSuppression), total, page, limit, counts });
  })
  .post("/", requireApiKey("manage"), accountWide, validate("json", z.object({ email: z.string().email(), note: z.string().max(200).optional() })), async (c) => {
    const { email, note } = c.req.valid("json");
    const row = await suppressions.addManual(c.get("account").id, email.trim().toLowerCase(), note ?? "Added through the API");
    await audit(c, "suppression.added", row.email);
    return c.json(publicSuppression(row), 201);
  })
  .delete("/:email", requireApiKey("manage"), accountWide, async (c) => {
    const accountId = c.get("account").id;
    const email = c.req.param("email").trim().toLowerCase();
    const row = (await suppressions.listSuppressions(accountId, { q: email })).find((s) => s.email === email);
    if (!row) throw ApiError.notFound("suppression");
    await suppressions.remove(accountId, row.id);
    await audit(c, "suppression.removed", email);
    return c.body(null, 204);
  });
