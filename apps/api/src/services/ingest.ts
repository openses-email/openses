import { awsRegions, emails, eq, sql } from "@openses/db";
import type { Email, TimelineEntry } from "@openses/db";
import { confirmSubscription, isReceivedNotification, normaliseSesEvent, verifySnsMessage, type NormalisedEvent, type SnsMessage } from "@openses/ses";
import { db } from "@/db";
import { ApiError } from "@/lib/errors";
import * as suppressions from "./suppressions";
import * as webhooks from "./webhooks";
import { onEmailOpened } from "./sequences";
import { handleReceived } from "./inbound";

/**
 * Entry point for the SNS HTTPS subscription of one region. The token in the URL identifies
 * the region; the SNS signature proves the sender; the topic ARN must be the one we created.
 */
export async function handleSnsMessage(token: string, msg: SnsMessage): Promise<void> {
  const region = await db.query.awsRegions.findFirst({ where: eq(awsRegions.ingestToken, token) });
  if (!region) throw ApiError.notFound("ingest endpoint");
  await verifySnsMessage(msg);
  if (region.topicArn && msg.TopicArn !== region.topicArn) throw ApiError.forbidden("unexpected topic");

  switch (msg.Type) {
    case "SubscriptionConfirmation":
      await confirmSubscription(msg);
      await db.update(awsRegions).set({ subscriptionArn: `confirmed:${msg.TopicArn}` }).where(eq(awsRegions.id, region.id));
      return;
    case "UnsubscribeConfirmation":
      await db.update(awsRegions).set({ subscriptionArn: null }).where(eq(awsRegions.id, region.id));
      return;
    case "Notification": {
      const body: unknown = JSON.parse(msg.Message);
      if (isReceivedNotification(body)) return handleReceived(region.accountId, region.region, body);
      const event = normaliseSesEvent(body);
      if (event) await recordEvent(region.accountId, event);
      return;
    }
  }
}

/** Status transitions the timeline may move an email through, in order of precedence. */
const RANK: Record<Email["status"], number> = {
  scheduled: 0, sent: 1, delayed: 2, delivered: 3, opened: 4, clicked: 5,
  bounced: 10, complained: 10, rejected: 10, failed: 10, canceled: 10,
};

const STATUS_FOR_EVENT: Partial<Record<NormalisedEvent["type"], Email["status"]>> = {
  send: "sent", delivery: "delivered", open: "opened", click: "clicked", bounce: "bounced",
  complaint: "complained", reject: "rejected", delivery_delay: "delayed", rendering_failure: "failed",
};

/** The sample user agent that mail security scanners send when they fetch images at delivery. */
const SCANNER_AGENT = /Edge\/12\.246/;
/** Image proxies that fetch on behalf of a person who opened the message. */
const PROXY_AGENT = /GoogleImageProxy|YahooMailProxy/i;
/** A fetch this soon after delivery is the receiving server, not a person. */
const SCAN_WINDOW_MS = 3000;

/**
 * Whether an open is a mail scanner fetching the images as the message arrives, and not the
 * recipient reading it. Receiving servers do this within a second or two of delivery.
 */
export function isAutomaticOpen(open: { userAgent?: string | null; at: Date }, deliveredAt: Date | null): boolean {
  const agent = open.userAgent ?? "";
  if (SCANNER_AGENT.test(agent)) return true;
  if (PROXY_AGENT.test(agent) || !deliveredAt) return false;
  return open.at.getTime() - deliveredAt.getTime() < SCAN_WINDOW_MS;
}

/** When the receiving server accepted the email; falls back to when it was sent. */
function deliveredAt(email: Email): Date | null {
  const delivery = email.timeline.find((e) => e.type === "delivery");
  return delivery ? new Date(delivery.at) : email.sentAt;
}

/**
 * Appends the event to the email's timeline and advances its status. Unknown message ids are
 * ignored. An automatic open stays in the timeline, marked as such, and counts for nothing else:
 * no Opened status, no sequence reaction, no webhook.
 */
export async function recordEvent(accountId: string, event: NormalisedEvent): Promise<void> {
  const email = await db.query.emails.findFirst({ where: eq(emails.sesMessageId, event.sesMessageId) });
  if (!email || email.accountId !== accountId) return;

  const automatic = event.type === "open" && isAutomaticOpen({ userAgent: event.detail, at: event.occurredAt }, deliveredAt(email));
  const entry: TimelineEntry = { type: event.type, at: event.occurredAt.toISOString(), ...(event.detail ? { detail: event.detail.slice(0, 500) } : {}), ...(automatic ? { automatic: true } : {}) };
  if (automatic) {
    await db.update(emails).set({ timeline: sql`${emails.timeline} || ${JSON.stringify([entry])}::jsonb` }).where(eq(emails.id, email.id));
    return;
  }
  const next = STATUS_FOR_EVENT[event.type];
  const advance = next && RANK[next] > RANK[email.status];
  await db.update(emails).set({
    timeline: sql`${emails.timeline} || ${JSON.stringify([entry])}::jsonb`,
    lastEventAt: event.occurredAt,
    ...(advance ? { status: next, error: event.type === "bounce" || event.type === "reject" ? event.detail : email.error } : {}),
  }).where(eq(emails.id, email.id));

  // SES already put hard bounces and complaints on its own list; mirror them so every region and the send path agree.
  for (const s of event.suppress) {
    await suppressions.record(accountId, { email: s.address, reason: s.reason, region: email.region, detail: event.detail, emailId: email.id });
  }

  if (event.type === "open" && email.source === "sequence") await onEmailOpened(email);

  await webhooks.enqueue(accountId, event.type, webhooks.buildPayload(event.type, email, event.detail, event.occurredAt), email.id);
}
