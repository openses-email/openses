import { createVerify } from "node:crypto";

/** The envelope SNS posts to an HTTPS subscription. */
export interface SnsMessage {
  Type: "Notification" | "SubscriptionConfirmation" | "UnsubscribeConfirmation";
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: "1" | "2";
  Signature: string;
  SigningCertURL: string;
  Subject?: string;
  SubscribeURL?: string;
  Token?: string;
}

const certCache = new Map<string, Promise<string>>();

function fetchCertificate(url: string): Promise<string> {
  const u = new URL(url);
  if (u.protocol !== "https:" || !/^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/.test(u.hostname) || !u.pathname.endsWith(".pem")) {
    throw new Error(`Refusing to fetch SNS certificate from ${url}`);
  }
  let pending = certCache.get(url);
  if (!pending) {
    pending = fetch(url).then((r) => { if (!r.ok) throw new Error(`certificate fetch failed: ${r.status}`); return r.text(); });
    certCache.set(url, pending);
    pending.catch(() => certCache.delete(url));
  }
  return pending;
}

function canonicalString(msg: SnsMessage): string {
  const fields = msg.Type === "Notification"
    ? ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"]
    : ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];
  return fields
    .filter((f) => msg[f as keyof SnsMessage] !== undefined)
    .map((f) => `${f}\n${msg[f as keyof SnsMessage]}\n`)
    .join("");
}

/** Verifies the message really came from SNS. Throws when it did not. */
export async function verifySnsMessage(msg: SnsMessage): Promise<void> {
  const cert = await fetchCertificate(msg.SigningCertURL);
  const verifier = createVerify(msg.SignatureVersion === "2" ? "RSA-SHA256" : "RSA-SHA1");
  verifier.update(canonicalString(msg), "utf8");
  if (!verifier.verify(cert, msg.Signature, "base64")) throw new Error("SNS signature does not verify");
}

/** Confirms a pending HTTPS subscription by visiting the URL SNS sent. */
export async function confirmSubscription(msg: SnsMessage): Promise<void> {
  if (!msg.SubscribeURL) throw new Error("SubscriptionConfirmation without SubscribeURL");
  const u = new URL(msg.SubscribeURL);
  if (u.protocol !== "https:" || !/^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/.test(u.hostname)) throw new Error("Unexpected SubscribeURL host");
  const res = await fetch(msg.SubscribeURL);
  if (!res.ok) throw new Error(`subscription confirmation failed: ${res.status}`);
}
