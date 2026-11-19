// Fixed-window counters in Postgres, so a limit holds across Lambda instances and restarts.
import type { Context } from "hono";
import { rateLimits, sql } from "@openses/db";
import { db } from "@/db";
import { env } from "@/env";
import { ApiError } from "@/lib/errors";

/**
 * The caller's address from X-Forwarded-For. Each proxy appends the peer it saw, so the entries
 * a client can forge are on the left: the trusted one is TRUSTED_PROXY_HOPS from the right
 * (0 when the API is reached directly through one proxy, 1 behind a CDN in front of that).
 * Null when there is no header, e.g. a bare Node process with no proxy.
 */
export function clientIp(c: Context): string | null {
  // CloudFront states the viewer's address itself in this header when its origin request policy
  // forwards it; unlike X-Forwarded-For, a client cannot add to it.
  const viewer = c.req.header("cloudfront-viewer-address");
  if (viewer) return viewer.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  const hops = (c.req.header("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!hops.length) return null;
  return hops[Math.max(0, hops.length - 1 - env.TRUSTED_PROXY_HOPS)] ?? null;
}

/** Counts one use of `key`; throws 429 once `limit` uses fall inside `windowSeconds`. */
export async function rateLimit(key: string, limit: number, windowSeconds: number, message = "too many attempts; try again later"): Promise<void> {
  const fresh = sql`${rateLimits.windowStart} < now() - make_interval(secs => ${windowSeconds})`;
  const [row] = await db.insert(rateLimits).values({ key, count: 1 })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: { count: sql`case when ${fresh} then 1 else ${rateLimits.count} + 1 end`, windowStart: sql`case when ${fresh} then now() else ${rateLimits.windowStart} end` },
    })
    .returning({ count: rateLimits.count });
  if ((row?.count ?? 0) > limit) throw new ApiError(429, "rate_limited", message);
}

/** A per-address limit; skipped when the caller's address is unknown. */
export async function rateLimitIp(c: Context, name: string, limit: number, windowSeconds: number): Promise<void> {
  const ip = clientIp(c);
  if (ip) await rateLimit(`${name}:ip:${ip}`, limit, windowSeconds);
}
