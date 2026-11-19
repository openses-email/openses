import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as account from "@/services/account";
import * as connection from "@/services/connection";
import * as regions from "@/services/regions";
import * as stats from "@/services/stats";
import * as suppressions from "@/services/suppressions";
import { ApiError } from "@/lib/errors";
import { ext } from "@/extensions";
import { adminOnly } from "@/auth/roles";
import { audit } from "@/services/audit";

const patch = z.object({
  name: z.string().min(1).max(120).optional(),
  timezone: z.string().max(64).optional(),
  modules: z.object({ inbox: z.boolean(), marketing: z.boolean(), sequences: z.boolean() }).partial().optional(),
  privacy: z.object({ storeBodies: z.boolean(), trackingDefault: z.boolean(), listUnsubscribe: z.boolean(), bodyRetentionDays: z.number().int().min(1).max(3650).nullable() }).partial().optional(),
  setupCompleted: z.boolean().optional(),
});

const connect = z.discriminatedUnion("method", [
  z.object({ method: z.literal("environment") }),
  z.object({ method: z.literal("role"), roleArn: z.string().regex(/^arn:aws:iam::\d{12}:role\/.+$/, "not a role ARN") }),
  z.object({ method: z.literal("keys"), accessKeyId: z.string().min(16).max(128), secretAccessKey: z.string().min(16).max(128) }),
]);

export const accountRoutes = new Hono<AppEnv>()
  .patch("/account", adminOnly, zValidator("json", patch), async (c) => {
    const row = await account.updateAccount(c.get("account"), c.req.valid("json"));
    await audit(c, "account.updated", row.id, c.req.valid("json") as Record<string, unknown>);
    return c.json(await account.serializeAccount(row));
  })

  .get("/usage", async (c) => c.json(await stats.accountUsage(c.get("account").id)))

  .get("/connection", async (c) => {
    const acc = c.get("account");
    const [conn, rows, suppressed, methods] = await Promise.all([connection.getConnection(acc.id), regions.listRegions(acc.id), suppressions.countsByRegion(acc.id), connection.connectionMethods(acc.id)]);
    return c.json({
      connection: conn ? connection.serializeConnection(conn) : null,
      methods,
      environmentAllowed: methods.includes("environment"),
      ...(await ext.connectionFields?.(acc)),
      regions: regions.serializeRegions(rows, suppressed),
    });
  })
  .put("/connection", adminOnly, zValidator("json", connect), async (c) => {
    const conn = await connection.connectAws(c.get("account").id, c.req.valid("json"));
    await audit(c, "aws.connected", conn.awsAccountId ?? "", { method: conn.method });
    return c.json(connection.serializeConnection(conn));
  })
  .post("/connection/test", async (c) => c.json(await connection.testConnection(c.get("account").id)))

  /** Every SES region as the account's credentials see it, for the setup wizard. */
  .get("/regions/probe", async (c) => c.json(await regions.probeRegions(c.get("account").id)))
  .put("/regions/:region", adminOnly, async (c) => {
    const row = await regions.enableRegion(c.get("account").id, c.req.param("region"));
    await audit(c, "region.enabled", c.req.param("region"));
    if (row.status === "error") throw new ApiError(502, "region_provisioning_failed", row.error ?? "provisioning failed");
    return c.json(regions.serializeRegion(row.region, row));
  })
  .delete("/regions/:region", adminOnly, async (c) => {
    await regions.disableRegion(c.get("account").id, c.req.param("region"));
    await audit(c, "region.disabled", c.req.param("region"));
    return c.body(null, 204);
  })
  .post("/regions/:region/refresh", async (c) => {
    const row = await regions.refreshHealth(c.get("account").id, c.req.param("region"));
    return c.json(regions.serializeRegion(row.region, row));
  })
  .post("/regions/:region/request-production", adminOnly, zValidator("json", z.object({ websiteUrl: z.string().url().optional(), useCase: z.string().min(20).max(5000).optional() })), async (c) => {
    await regions.requestProduction(c.get("account"), c.req.param("region"), c.req.valid("json"));
    return c.body(null, 204);
  })

  .get("/checklist/:domainId", async (c) => c.json(await stats.checklist(c.get("account"), c.req.param("domainId"))));
