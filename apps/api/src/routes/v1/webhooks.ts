import { Hono } from "hono";
import { z } from "zod";
import type { Webhook } from "@openses/db";
import type { AppEnv } from "@/context";
import { requireAccountWide, requireApiKey } from "@/auth/middleware";
import { validate } from "@/lib/validate";
import { audit } from "@/services/audit";
import * as webhooks from "@/services/webhooks";

/** Internal event type by public name (`email.delivered` → `delivery`). */
const EVENT_TYPES = Object.fromEntries(Object.entries(webhooks.EVENT_NAMES).map(([type, name]) => [name, type]));
const PUBLIC_EVENTS = Object.values(webhooks.EVENT_NAMES) as [string, ...string[]];

const createBody = z.object({
  url: z.string().url().refine((u) => u.startsWith("https://") || process.env.NODE_ENV !== "production", "webhook URLs must use https"),
  events: z.array(z.enum(PUBLIC_EVENTS)).min(1),
  description: z.string().max(200).optional(),
});

/** An endpoint as the API shows it: public event names, and no secret. */
const publicWebhook = (w: Webhook) => ({
  id: w.id, url: w.url, description: w.description, events: w.events.map((e) => webhooks.EVENT_NAMES[e] ?? e), active: w.active, created_at: w.createdAt.toISOString(),
});

/** Webhook endpoints receive events of every domain, so keys limited to one domain cannot manage them. */
export const v1Webhooks = new Hono<AppEnv>()
  .use("*", requireApiKey("manage"), requireAccountWide("webhooks"))
  .get("/", async (c) => c.json({ data: (await webhooks.listWebhooks(c.get("account").id)).map(publicWebhook) }))
  .post("/", validate("json", createBody), async (c) => {
    const { events, ...input } = c.req.valid("json");
    const w = await webhooks.createWebhook(c.get("account").id, { ...input, events: [...new Set(events.map((e) => EVENT_TYPES[e]!))] });
    await audit(c, "webhook.created", w.id, { url: w.url });
    // The secret signs every delivery; this response is the only place it is shown.
    return c.json({ ...publicWebhook(w), secret: w.secret }, 201);
  })
  .delete("/:id", async (c) => {
    await webhooks.removeWebhook(c.get("account").id, c.req.param("id"));
    await audit(c, "webhook.deleted", c.req.param("id"));
    return c.body(null, 204);
  });
