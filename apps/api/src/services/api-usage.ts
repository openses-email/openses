import { and, apiKeyUsage, apiKeys, apiRequestErrors, desc, eq, gte, sql } from "@openses/db";
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "@/context";
import { db } from "@/db";
import { ids } from "@/lib/ids";

/**
 * API usage without a row per call: one counter row per key and UTC day, plus a short ring of
 * failed calls per key so a broken integration can still be debugged from the dashboard.
 */
export const recordApiUsage = createMiddleware<AppEnv>(async (c, next) => {
  const started = Date.now();
  await next();
  const principal = c.var.principal as AppEnv["Variables"]["principal"] | undefined;
  if (!principal || principal.kind !== "api_key") return;
  const status = c.res.status;
  const failed = status >= 400;
  const day = new Date().toISOString().slice(0, 10);
  const work: Promise<unknown>[] = [
    db.insert(apiKeyUsage).values({ apiKeyId: principal.apiKey.id, day, requests: 1, errors: failed ? 1 : 0 })
      .onConflictDoUpdate({ target: [apiKeyUsage.apiKeyId, apiKeyUsage.day], set: { requests: sql`${apiKeyUsage.requests} + 1`, errors: sql`${apiKeyUsage.errors} + ${failed ? 1 : 0}` } }),
  ];
  if (failed) {
    const message = await c.res.clone().json().then((b) => (b as { error?: { message?: string } })?.error?.message ?? "").catch(() => "");
    work.push(db.insert(apiRequestErrors).values({ id: ids.apiError(), accountId: principal.account.id, apiKeyId: principal.apiKey.id, method: c.req.method, path: new URL(c.req.url).pathname, status, message: message.slice(0, 500), durationMs: Date.now() - started }));
  }
  await Promise.all(work).catch((err) => console.error("api usage", err));
});

/** Requests in the last 30 days per key. */
export async function requestsLast30Days(accountId: string): Promise<Record<string, number>> {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const rows = await db.select({ apiKeyId: apiKeyUsage.apiKeyId, n: sql<number>`sum(${apiKeyUsage.requests})::int` })
    .from(apiKeyUsage).innerJoin(apiKeys, eq(apiKeys.id, apiKeyUsage.apiKeyId))
    .where(and(eq(apiKeys.accountId, accountId), gte(apiKeyUsage.day, since))).groupBy(apiKeyUsage.apiKeyId);
  return Object.fromEntries(rows.map((r) => [r.apiKeyId, r.n]));
}

/** The most recent failed calls of the account, newest first. */
export async function recentErrors(accountId: string, limit = 100) {
  const rows = await db.select({ e: apiRequestErrors, keyName: apiKeys.name }).from(apiRequestErrors)
    .leftJoin(apiKeys, eq(apiKeys.id, apiRequestErrors.apiKeyId))
    .where(eq(apiRequestErrors.accountId, accountId)).orderBy(desc(apiRequestErrors.createdAt)).limit(limit);
  return rows.map((r) => ({ id: r.e.id, at: r.e.createdAt.toISOString(), method: r.e.method, path: r.e.path, status: r.e.status, keyName: r.keyName ?? "—", durationMs: r.e.durationMs, error: r.e.message || undefined }));
}

/** Keeps the newest `keep` errors per key and drops usage counters older than a year. */
export async function pruneApiLogs(keep = 100): Promise<void> {
  await db.execute(sql`
    delete from ${apiRequestErrors} where id in (
      select id from (select id, row_number() over (partition by api_key_id order by created_at desc) as rn from ${apiRequestErrors}) ranked where rn > ${keep}
    )`);
  await db.delete(apiKeyUsage).where(sql`${apiKeyUsage.day} < ${new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10)}`);
}

