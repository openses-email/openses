import { randomBytes } from "node:crypto";

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

/** Prefixed, URL-safe random id such as `dom_k3v8x…`. */
export function id(prefix: string, length = 20): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i]! % ALPHABET.length];
  return `${prefix}_${out}`;
}

export const ids = {
  user: () => id("usr"),
  invitation: () => id("inv"),
  session: () => id("ses", 32),
  account: () => id("acc"),
  connection: () => id("con"),
  region: () => id("reg"),
  domain: () => id("dom"),
  apiKey: () => id("key"),
  oauthClient: () => id("oc", 24),
  email: () => id("em"),
  event: () => id("evt"),
  job: () => id("job"),
  token: () => id("tok", 32),
  template: () => id("tpl"),
  webhook: () => id("wh"),
  delivery: () => id("dl"),
  suppression: () => id("sup"),
  inbox: () => id("ibx"),
  thread: () => id("thr"),
  message: () => id("msg"),
  topic: () => id("top"),
  contact: () => id("ct"),
  segment: () => id("seg"),
  broadcast: () => id("bc"),
  recipient: () => id("br"),
  sequence: () => id("seq"),
  step: () => id("st"),
  enrollment: () => id("en"),
  apiError: () => id("ae"),
  audit: () => id("au"),
  senderRule: () => id("sr"),
};
