import { and, emails, eq, isNotNull, lt, or, sql, webhookDeliveries } from "@openses/db";
import { db } from "@/db";
import { pruneApiLogs } from "./api-usage";
import { pruneAudit } from "./audit";
import { pruneOAuth } from "./oauth";

const DELIVERIES_PER_ENDPOINT = 200;
const DELIVERY_SUCCESS_DAYS = 30;

/**
 * Housekeeping that keeps the database proportional to what the dashboard shows rather than to
 * everything that ever happened. Run hourly by the cron; every step is idempotent.
 */
export async function runMaintenance(): Promise<void> {
  await pruneWebhookDeliveries();
  await pruneApiLogs();
  await pruneAudit();
  await pruneOAuth();
  await db.execute(sql`delete from rate_limits where window_start < now() - interval '1 day'`);
  await clearExpiredBodies();
}

/** Keeps the newest deliveries per endpoint, and successful ones only for a month. */
export async function pruneWebhookDeliveries(): Promise<void> {
  await db.execute(sql`
    delete from ${webhookDeliveries} where id in (
      select id from (select id, row_number() over (partition by webhook_id order by created_at desc) as rn from ${webhookDeliveries}) ranked where rn > ${DELIVERIES_PER_ENDPOINT}
    )`);
  await db.delete(webhookDeliveries).where(and(isNotNull(webhookDeliveries.deliveredAt), lt(webhookDeliveries.createdAt, new Date(Date.now() - DELIVERY_SUCCESS_DAYS * 86_400_000))));
}

/** Clears html and text of emails older than the account's body retention. Metadata and the timeline stay. */
export async function clearExpiredBodies(): Promise<number> {
  const rows = await db.query.accounts.findMany({ columns: { id: true, privacy: true } });
  let cleared = 0;
  for (const acc of rows) {
    const days = acc.privacy.bodyRetentionDays;
    if (!days) continue;
    const cutoff = new Date(Date.now() - days * 86_400_000);
    const result = await db.update(emails).set({ html: null, text: null })
      .where(and(eq(emails.accountId, acc.id), lt(emails.createdAt, cutoff), or(isNotNull(emails.html), isNotNull(emails.text))))
      .returning({ id: emails.id });
    cleared += result.length;
  }
  return cleared;
}

