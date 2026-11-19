// Requests to addresses a customer chose (webhook endpoints). The customer must not be able to
// point the server at itself, its private network or a cloud metadata service, so the host has
// to resolve to public addresses only, the connection goes to exactly the addresses that were
// checked, and redirects are never followed.
import { lookup as dnsLookup } from "node:dns";
import { BlockList, isIP } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { env } from "@/env";
import { ApiError } from "@/lib/errors";

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64], ["2001:db8::", 32], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(net, bits, "ipv6");

/** Whether an IP literal is a public, routable address. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family !== 6) return false;
  // ::ffff:10.0.0.1 is the IPv4 address 10.0.0.1.
  const mapped = address.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return !blocked.check(mapped[1]!, "ipv4");
  if (/^::ffff:/i.test(address)) return false;
  return !blocked.check(address, "ipv6");
}

/** Development may post to a receiver on the same machine; a deployed instance never does. */
const enforce = env.NODE_ENV === "production";

function resolveAll(hostname: string): Promise<{ address: string; family: number }[]> {
  return new Promise((resolve, reject) => dnsLookup(hostname, { all: true }, (err, list) => (err ? reject(err) : resolve(list))));
}

/**
 * Checks a customer-supplied URL before it is stored: https, no credentials, and a host that
 * resolves to public addresses. Delivery checks again, since DNS can change afterwards.
 */
export async function assertPublicUrl(raw: string): Promise<void> {
  let url: URL;
  try { url = new URL(raw); } catch { throw ApiError.badRequest("invalid_url", "enter a valid URL"); }
  if (!enforce) return;
  if (url.protocol !== "https:") throw ApiError.badRequest("invalid_url", "the URL must use https");
  if (url.username || url.password) throw ApiError.badRequest("invalid_url", "the URL must not contain a username or password");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  if (isIP(host)) addresses = [host];
  else {
    try { addresses = (await resolveAll(host)).map((a) => a.address); } catch { throw ApiError.badRequest("invalid_url", `${host} does not resolve`); }
  }
  if (!addresses.length || !addresses.every(isPublicAddress)) throw ApiError.badRequest("invalid_url", "the URL must point at a public address");
}

/** Connects only to public addresses: the lookup that picks the address is the one that checks it. */
const agent = new Agent({
  connect: {
    lookup(hostname, options, callback) {
      dnsLookup(hostname, { all: true }, (err, list) => {
        if (err) return callback(err, "", 0);
        if (enforce && (!list.length || !list.every((a) => isPublicAddress(a.address)))) {
          return callback(Object.assign(new Error(`${hostname} resolves to a private address`), { code: "EPRIVATE" }), "", 0);
        }
        if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: typeof list) => void)(null, list);
        callback(null, list[0]!.address, list[0]!.family);
      });
    },
  },
});

/** POSTs to a customer's endpoint. Never follows a redirect, never reaches a private address. */
export async function postToPublicUrl(raw: string, init: { headers: Record<string, string>; body: string; timeoutMs: number }): Promise<{ status: number; ok: boolean }> {
  await assertPublicUrl(raw);
  const res = await undiciFetch(raw, { method: "POST", headers: init.headers, body: init.body, redirect: "manual", signal: AbortSignal.timeout(init.timeoutMs), dispatcher: agent });
  // Drop the body: nothing in it is used, and an unread body keeps the socket busy.
  await res.body?.cancel().catch(() => {});
  return { status: res.status, ok: res.ok };
}
