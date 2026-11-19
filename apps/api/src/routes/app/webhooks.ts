import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import * as webhooks from "@/services/webhooks";
import { adminOnly } from "@/auth/roles";
import { audit } from "@/services/audit";

const EVENTS = ["send", "delivery", "open", "click", "bounce", "complaint", "reject", "delivery_delay", "rendering_failure", "subscription", "received"] as const;
const body = z.object({
  url: z.string().url().refine((u) => u.startsWith("https://") || process.env.NODE_ENV !== "production", "webhook URLs must use https"),
  description: z.string().max(200).optional(),
  events: z.array(z.enum(EVENTS)).min(1),
  active: z.boolean().optional(),
});

async function withDeliveries(w: Awaited<ReturnType<typeof webhooks.getWebhook>>) {
  return webhooks.serializeWebhook(w, await webhooks.listDeliveries(w.id));
}

export const webhookRoutes = new Hono<AppEnv>()
  // Endpoints carry signing secrets and decide where account data is posted.
  .use(adminOnly)
  .get("/", async (c) => {
    const rows = await webhooks.listWebhooks(c.get("account").id);
    return c.json(await Promise.all(rows.map((w) => withDeliveries(w))));
  })
  .post("/", zValidator("json", body), async (c) => {
    const w = await webhooks.createWebhook(c.get("account").id, c.req.valid("json"));
    await audit(c, "webhook.created", w.id, { url: w.url });
    return c.json(webhooks.serializeWebhook(w), 201);
  })
  .get("/:id", async (c) => c.json(await withDeliveries(await webhooks.getWebhook(c.get("account").id, c.req.param("id")))))
  .patch("/:id", zValidator("json", body.partial()), async (c) => {
    const w = await webhooks.updateWebhook(c.get("account").id, c.req.param("id"), c.req.valid("json"));
    await audit(c, "webhook.updated", w.id, c.req.valid("json") as Record<string, unknown>);
    return c.json(await withDeliveries(w));
  })
  .post("/:id/rotate", async (c) => {
    const secret = await webhooks.rotateSecret(c.get("account").id, c.req.param("id"));
    await audit(c, "webhook.secret_rotated", c.req.param("id"));
    return c.json({ secret });
  })
  .post("/:id/test", async (c) => c.json(webhooks.serializeDelivery(await webhooks.sendTest(c.get("account").id, c.req.param("id"))), 202))
  .post("/:id/deliveries/:deliveryId/replay", async (c) => c.json(webhooks.serializeDelivery(await webhooks.replay(c.get("account").id, c.req.param("id"), c.req.param("deliveryId"))), 202))
  .delete("/:id", async (c) => { await webhooks.removeWebhook(c.get("account").id, c.req.param("id")); await audit(c, "webhook.deleted", c.req.param("id")); return c.body(null, 204); });
