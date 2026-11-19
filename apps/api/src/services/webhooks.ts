import { createHmac } from "node:crypto";
import { and, asc, desc, eq, jobs, webhookDeliveries, webhooks } from "@openses/db";
import type { Email, Webhook, WebhookDelivery } from "@openses/db";
import { db } from "@/db";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { assertPublicUrl, postToPublicUrl } from "@/lib/public-fetch";
import { randomToken } from "@/lib/crypto";

/** Public event names, keyed by the internal event type. */
export const EVENT_NAMES: Record<string, string> = {
  send: "email.sent", delivery: "email.delivered", bounce: "email.bounced", complaint: "email.complained",
  reject: "email.rejected", delivery_delay: "email.delayed", rendering_failure: "email.failed",
  open: "email.opened", click: "email.clicked", subscription: "email.subscription", received: "email.received",
};

export const SIGNATURE_HEADER = "x-openses-signature";
const TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 6;

export interface WebhookInput { url: string; description?: string; events: string[]; active?: boolean }

export function listWebhooks(accountId: string): Promise<Webhook[]> {
  return db.query.webhooks.findMany({ where: eq(webhooks.accountId, accountId), orderBy: asc(webhooks.createdAt) });
}

export async function getWebhook(accountId: string, id: string): Promise<Webhook> {
  const row = await db.query.webhooks.findFirst({ where: and(eq(webhooks.id, id), eq(webhooks.accountId, accountId)) });
  if (!row) throw ApiError.notFound("webhook");
  return row;
}

function newSecret(): string {
  return `whsec_${randomToken(32)}`;
}

export async function createWebhook(accountId: string, input: WebhookInput): Promise<Webhook> {
  await assertPublicUrl(input.url);
  const [row] = await db.insert(webhooks).values({ id: ids.webhook(), accountId, url: input.url, description: input.description ?? "", events: input.events, active: input.active ?? true, secret: newSecret() }).returning();
  return row!;
}

export async function updateWebhook(accountId: string, id: string, input: Partial<WebhookInput>): Promise<Webhook> {
  await getWebhook(accountId, id);
  if (input.url !== undefined) await assertPublicUrl(input.url);
  const [row] = await db.update(webhooks).set(input).where(eq(webhooks.id, id)).returning();
  return row!;
}

export async function rotateSecret(accountId: string, id: string): Promise<string> {
  await getWebhook(accountId, id);
  const secret = newSecret();
  await db.update(webhooks).set({ secret }).where(eq(webhooks.id, id));
  return secret;
}

export async function removeWebhook(accountId: string, id: string): Promise<void> {
  await getWebhook(accountId, id);
  await db.delete(webhooks).where(eq(webhooks.id, id));
}

export function listDeliveries(webhookId: string, limit = 50): Promise<WebhookDelivery[]> {
  return db.query.webhookDeliveries.findMany({ where: eq(webhookDeliveries.webhookId, webhookId), orderBy: desc(webhookDeliveries.createdAt), limit });
}

/** Deliveries of every endpoint for one email, for the email detail page. */
export async function deliveriesForEmail(accountId: string, emailId: string) {
  const rows = await db
    .select({ d: webhookDeliveries, url: webhooks.url })
    .from(webhookDeliveries)
    .innerJoin(webhooks, eq(webhooks.id, webhookDeliveries.webhookId))
    .where(and(eq(webhookDeliveries.accountId, accountId), eq(webhookDeliveries.emailId, emailId)))
    .orderBy(desc(webhookDeliveries.createdAt));
  return rows.map((r) => ({ ...serializeDelivery(r.d), url: r.url }));
}

/** The body an endpoint receives. `type` is the public event name; `data` describes the email. */
export function buildPayload(eventType: string, email: Pick<Email, "id" | "domainId" | "region" | "from" | "to" | "cc" | "subject" | "tags" | "sesMessageId" | "source" | "sourceRef" | "createdAt">, detail: string | null, occurredAt: Date, extra: Record<string, unknown> = {}) {
  return {
    type: EVENT_NAMES[eventType] ?? eventType,
    created_at: occurredAt.toISOString(),
    data: {
      email_id: email.id,
      domain_id: email.domainId,
      region: email.region,
      from: email.from,
      to: email.to,
      cc: email.cc,
      subject: email.subject,
      tags: email.tags,
      message_id: email.sesMessageId,
      source: email.source,
      source_ref: email.sourceRef,
      sent_at: email.createdAt.toISOString(),
      detail,
      ...extra,
    },
  };
}

/** Queues one delivery per active endpoint subscribed to the event. */
export async function enqueue(accountId: string, eventType: string, payload: unknown, emailId: string | null): Promise<void> {
  const endpoints = (await listWebhooks(accountId)).filter((w) => w.active && w.events.includes(eventType));
  for (const w of endpoints) await queueDelivery(w, eventType, payload, emailId);
}

async function queueDelivery(w: Webhook, eventType: string, payload: unknown, emailId: string | null, runAt = new Date()): Promise<WebhookDelivery> {
  const [row] = await db.insert(webhookDeliveries).values({ id: ids.delivery(), webhookId: w.id, accountId: w.accountId, emailId, event: eventType, payload }).returning();
  await db.insert(jobs).values({ id: ids.job(), accountId: w.accountId, type: "webhook.deliver", payload: { deliveryId: row!.id }, runAt, maxAttempts: MAX_ATTEMPTS });
  return row!;
}

/** `t=<unix seconds>,v1=<hex hmac-sha256 of "<t>.<body>">`, verified with the endpoint's secret. */
export function sign(secret: string, body: string, timestamp = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${mac}`;
}

/** Runs one delivery attempt. Throws on failure so the jobs runner retries with backoff. */
export async function deliver(deliveryId: string): Promise<void> {
  const delivery = await db.query.webhookDeliveries.findFirst({ where: eq(webhookDeliveries.id, deliveryId) });
  if (!delivery || delivery.deliveredAt) return;
  const endpoint = await db.query.webhooks.findFirst({ where: eq(webhooks.id, delivery.webhookId) });
  if (!endpoint || !endpoint.active) return;

  const body = JSON.stringify({ id: delivery.id, ...(delivery.payload as object) });
  const started = Date.now();
  let status: number | null = null;
  let error: string | null = null;
  try {
    const res = await postToPublicUrl(endpoint.url, {
      headers: {
        "content-type": "application/json",
        "user-agent": "OpenSES-Webhooks/1.0",
        [SIGNATURE_HEADER]: sign(endpoint.secret, body),
        "x-openses-event": (delivery.payload as { type?: string }).type ?? delivery.event,
        "x-openses-delivery": delivery.id,
      },
      body,
      timeoutMs: TIMEOUT_MS,
    });
    status = res.status;
    if (!res.ok) error = res.status >= 300 && res.status < 400 ? `endpoint answered ${res.status}; redirects are not followed` : `endpoint answered ${res.status}`;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  await db.update(webhookDeliveries).set({
    status, error, durationMs: Date.now() - started, attempt: delivery.attempt + 1, deliveredAt: error ? null : new Date(),
  }).where(eq(webhookDeliveries.id, delivery.id));
  if (error) throw new Error(error);
}

/** Queues the same payload again as a new delivery. */
export async function replay(accountId: string, webhookId: string, deliveryId: string): Promise<WebhookDelivery> {
  const w = await getWebhook(accountId, webhookId);
  const src = await db.query.webhookDeliveries.findFirst({ where: and(eq(webhookDeliveries.id, deliveryId), eq(webhookDeliveries.webhookId, w.id)) });
  if (!src) throw ApiError.notFound("delivery");
  return queueDelivery(w, src.event, src.payload, src.emailId);
}

/** Sends a sample `email.delivered` payload so the endpoint can be checked before real traffic. */
export async function sendTest(accountId: string, webhookId: string): Promise<WebhookDelivery> {
  const w = await getWebhook(accountId, webhookId);
  const now = new Date();
  const payload = buildPayload("delivery", {
    id: "em_test", domainId: "dom_test", region: "us-east-1", from: "hello@example.com", to: ["jane@example.com"], cc: [],
    subject: "Test event from OpenSES", tags: { tag: "test" }, sesMessageId: "0000-test", source: "api", sourceRef: null, createdAt: now,
  }, "250 2.0.0 OK (test)", now, { test: true });
  return queueDelivery(w, "delivery", payload, null);
}

export function serializeDelivery(d: WebhookDelivery) {
  return {
    id: d.id,
    event: d.event,
    at: d.createdAt.toISOString(),
    status: d.status ?? 0,
    durationMs: d.durationMs ?? 0,
    attempt: d.attempt,
    emailId: d.emailId ?? "",
    error: d.error ?? undefined,
    delivered: !!d.deliveredAt,
  };
}

export function serializeWebhook(w: Webhook, deliveries: WebhookDelivery[] = []) {
  return {
    id: w.id,
    url: w.url,
    description: w.description,
    events: w.events,
    active: w.active,
    secret: w.secret,
    createdAt: w.createdAt.toISOString(),
    deliveries: deliveries.map(serializeDelivery),
  };
}

