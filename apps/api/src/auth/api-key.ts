import type { Context } from "hono";
import { accounts, and, apiKeys, eq, isNull } from "@openses/db";
import type { ApiKey } from "@openses/db";
import { db } from "@/db";
import { env } from "@/env";
import { randomToken, sha256 } from "@/lib/crypto";
import type { Principal } from "@/context";

/** Characters of the key shown in the dashboard, enough to tell keys apart. */
const VISIBLE_PREFIX = 12;

export function generateApiKey(): { key: string; prefix: string; hash: string } {
  const key = `${env.API_KEY_PREFIX}${randomToken(32)}`;
  return { key, prefix: key.slice(0, VISIBLE_PREFIX), hash: sha256(key) };
}

/** The key in `Authorization: Bearer <key>`, if any. */
export function bearerKey(c: Context): string | undefined {
  return c.req.header("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
}

/** Looks up a bearer key. Returns null for a missing, unknown, revoked or expired key. */
export function principalFromApiKey(c: Context): Promise<Principal | null> {
  return principalFromKey(bearerKey(c));
}

export async function principalFromKey(key: string | undefined): Promise<Principal | null> {
  if (!key) return null;
  const rows = await db
    .select({ apiKey: apiKeys, account: accounts })
    .from(apiKeys)
    .innerJoin(accounts, eq(accounts.id, apiKeys.accountId))
    .where(and(eq(apiKeys.hash, sha256(key)), isNull(apiKeys.revokedAt)))
    .limit(1);
  const hit = rows[0];
  if (!hit) return null;
  if (hit.apiKey.expiresAt && hit.apiKey.expiresAt < new Date()) return null;
  touch(hit.apiKey);
  return { kind: "api_key", account: hit.account, apiKey: hit.apiKey };
}

/** Records last use at most once a minute per key; not awaited by the request. */
function touch(key: ApiKey): void {
  if (key.lastUsedAt && Date.now() - key.lastUsedAt.getTime() < 60_000) return;
  db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, key.id)).catch(() => {});
}

/** Which access levels may perform an operation. */
export const ACCESS = {
  send: new Set(["full", "send"]),
  read: new Set(["full", "read"]),
  manage: new Set(["full"]),
} as const;
