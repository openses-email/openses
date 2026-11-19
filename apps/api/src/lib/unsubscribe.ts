import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/env";

/**
 * Unsubscribe links carry the contact id and an HMAC so the page cannot be used to change
 * someone else's preferences. `ENCRYPTION_KEY` is the HMAC key; links stay valid until it changes.
 */
export function unsubscribeToken(contactId: string): string {
  const mac = createHmac("sha256", env.ENCRYPTION_KEY).update(contactId).digest("base64url").slice(0, 32);
  return Buffer.from(`${contactId}.${mac}`).toString("base64url");
}

export function contactIdFromToken(token: string): string | null {
  const raw = Buffer.from(token, "base64url").toString();
  const dot = raw.lastIndexOf(".");
  if (dot < 1) return null;
  const contactId = raw.slice(0, dot);
  const given = raw.slice(dot + 1);
  const expected = createHmac("sha256", env.ENCRYPTION_KEY).update(contactId).digest("base64url").slice(0, 32);
  if (given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) return null;
  return contactId;
}

/** `base` is the domain's link domain origin when it has one (services/link-domains.ts), else the API. */
export function unsubscribeUrl(contactId: string, base: string = env.API_URL): string {
  return `${base}/u/${unsubscribeToken(contactId)}`;
}

/** RFC 2369 + RFC 8058 headers for a marketing email to this contact. */
export function unsubscribeHeaders(contactId: string, base?: string): Record<string, string> {
  return { "List-Unsubscribe": `<${unsubscribeUrl(contactId, base)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}
