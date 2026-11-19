/**
 * Normalises the JSON SES publishes to the configuration set's SNS topic into one shape.
 * Field names follow the SES event publishing documentation.
 */
export type EventType =
  | "send" | "delivery" | "open" | "click" | "bounce" | "complaint"
  | "reject" | "delivery_delay" | "rendering_failure" | "subscription";

export interface NormalisedEvent {
  type: EventType;
  sesMessageId: string;
  occurredAt: Date;
  /** One line for the timeline. */
  detail: string | null;
  /** Addresses that must be suppressed because of this event, with the reason. */
  suppress: { address: string; reason: "bounce" | "complaint" }[];
  raw: unknown;
}

interface SesEvent {
  eventType?: string;
  mail?: { messageId?: string; timestamp?: string; destination?: string[] };
  bounce?: { bounceType?: string; bounceSubType?: string; timestamp?: string; bouncedRecipients?: { emailAddress?: string; diagnosticCode?: string }[] };
  complaint?: { complaintFeedbackType?: string; timestamp?: string; complainedRecipients?: { emailAddress?: string }[] };
  delivery?: { timestamp?: string; recipients?: string[]; smtpResponse?: string };
  reject?: { reason?: string };
  open?: { timestamp?: string; userAgent?: string };
  click?: { timestamp?: string; link?: string };
  failure?: { errorMessage?: string; templateName?: string };
  deliveryDelay?: { timestamp?: string; delayType?: string; delayedRecipients?: { emailAddress?: string; diagnosticCode?: string }[] };
  subscription?: { timestamp?: string; contactList?: string };
}

const TYPES: Record<string, EventType> = {
  Send: "send", Delivery: "delivery", Open: "open", Click: "click", Bounce: "bounce", Complaint: "complaint",
  Reject: "reject", DeliveryDelay: "delivery_delay", RenderingFailure: "rendering_failure", Subscription: "subscription",
};

export function normaliseSesEvent(raw: unknown): NormalisedEvent | null {
  const ev = raw as SesEvent;
  const type = ev.eventType ? TYPES[ev.eventType] : undefined;
  const sesMessageId = ev.mail?.messageId;
  if (!type || !sesMessageId) return null;

  const when = (ts?: string) => new Date(ts ?? ev.mail?.timestamp ?? Date.now());
  const suppress: NormalisedEvent["suppress"] = [];
  let detail: string | null = null;
  let occurredAt = when();

  switch (type) {
    case "bounce": {
      const b = ev.bounce;
      occurredAt = when(b?.timestamp);
      const first = b?.bouncedRecipients?.[0];
      detail = [b?.bounceType, b?.bounceSubType].filter(Boolean).join(" / ") + (first?.diagnosticCode ? `: ${first.diagnosticCode}` : "");
      if (b?.bounceType === "Permanent") {
        for (const r of b.bouncedRecipients ?? []) if (r.emailAddress) suppress.push({ address: r.emailAddress, reason: "bounce" });
      }
      break;
    }
    case "complaint": {
      const c = ev.complaint;
      occurredAt = when(c?.timestamp);
      detail = c?.complaintFeedbackType ?? "complaint";
      for (const r of c?.complainedRecipients ?? []) if (r.emailAddress) suppress.push({ address: r.emailAddress, reason: "complaint" });
      break;
    }
    case "delivery":
      occurredAt = when(ev.delivery?.timestamp);
      detail = ev.delivery?.smtpResponse ?? null;
      break;
    case "reject":
      detail = ev.reject?.reason ?? null;
      break;
    case "open":
      occurredAt = when(ev.open?.timestamp);
      detail = ev.open?.userAgent ?? null;
      break;
    case "click":
      occurredAt = when(ev.click?.timestamp);
      detail = ev.click?.link ?? null;
      break;
    case "rendering_failure":
      detail = ev.failure?.errorMessage ?? null;
      break;
    case "delivery_delay": {
      const d = ev.deliveryDelay;
      occurredAt = when(d?.timestamp);
      detail = [d?.delayType, d?.delayedRecipients?.[0]?.diagnosticCode].filter(Boolean).join(": ") || null;
      break;
    }
    case "subscription":
      occurredAt = when(ev.subscription?.timestamp);
      break;
    case "send":
      break;
  }
  return { type, sesMessageId, occurredAt, detail, suppress, raw };
}
