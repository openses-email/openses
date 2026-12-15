import { and, asc, eq, jobs, lte, sql } from "@openses/db";
import type { Job } from "@openses/db";
import { db } from "@/db";
import { sendScheduled } from "./emails";
import { deliver } from "./webhooks";
import * as broadcasts from "./broadcasts";
import { enrollAudienceNow, runStep } from "./sequences";
import * as linkDomains from "./link-domains";
import { triageThread } from "./triage";

const LOCK_TIMEOUT_MS = 5 * 60_000;
const BATCH = 100;
/** A cron tick keeps draining batches for this long, then leaves the rest to the next tick. */
const TICK_BUDGET_MS = 4 * 60_000;

type Handler = (payload: unknown) => Promise<void>;

/** Everything the runner knows how to do, keyed by `jobs.type`. */
const HANDLERS: Record<string, Handler> = {
  "email.send": async (payload) => {
    const { emailId } = payload as { emailId: string };
    await sendScheduled(emailId);
  },
  "webhook.deliver": async (payload) => {
    const { deliveryId } = payload as { deliveryId: string };
    await deliver(deliveryId);
  },
  "broadcast.start": async (payload) => {
    const { broadcastId } = payload as { broadcastId: string };
    await broadcasts.start(broadcastId);
  },
  "broadcast.run": async (payload) => {
    const { broadcastId } = payload as { broadcastId: string };
    await broadcasts.run(broadcastId);
  },
  "link.advance": async (payload) => {
    const { domainId } = payload as { domainId: string };
    await linkDomains.advance(domainId);
  },
  "link.remove": async (payload) => {
    const { domainId } = payload as { domainId: string };
    await linkDomains.removeStep(domainId);
  },
  "inbox.triage": async (payload) => {
    const { accountId, threadId } = payload as { accountId: string; threadId: string };
    await triageThread(accountId, threadId);
  },
  "sequence.step": async (payload) => {
    const { enrollmentId } = payload as { enrollmentId: string };
    await runStep(enrollmentId);
  },
  "sequence.enroll_audience": async (payload) => {
    const { accountId, sequenceId, perHour } = payload as { accountId: string; sequenceId: string; perHour?: number };
    await enrollAudienceNow(accountId, sequenceId, { perHour });
  },
};

/**
 * Drains due jobs in batches until the table is quiet or the tick's time budget is spent.
 * Ticks overlap safely: each batch is claimed with `FOR UPDATE SKIP LOCKED`.
 */
export async function runDueJobs(budgetMs = TICK_BUDGET_MS): Promise<number> {
  const started = Date.now();
  let total = 0;
  for (;;) {
    const ran = await runBatch(new Date());
    total += ran;
    if (ran < BATCH || Date.now() - started > budgetMs) return total;
  }
}

/** Claims one batch of due jobs, runs them concurrently, and reschedules failures with exponential backoff. */
async function runBatch(now: Date): Promise<number> {
  const claimed = await db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.status, "pending"), lte(jobs.runAt, now)))
      .orderBy(asc(jobs.runAt))
      .limit(BATCH)
      .for("update", { skipLocked: true });
    const stale = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.status, "running"), lte(jobs.lockedAt, new Date(now.getTime() - LOCK_TIMEOUT_MS))))
      .limit(BATCH)
      .for("update", { skipLocked: true });
    const rows = [...due, ...stale];
    if (rows.length) {
      await tx.update(jobs).set({ status: "running", lockedAt: now, attempts: sql`${jobs.attempts} + 1` }).where(sql`${jobs.id} in ${rows.map((r) => r.id)}`);
    }
    return rows;
  });

  await Promise.all(claimed.map((job) => runOne(job)));
  return claimed.length;
}

async function runOne(job: Job): Promise<void> {
  const handler = HANDLERS[job.type];
  try {
    if (!handler) throw new Error(`no handler for job type ${job.type}`);
    await handler(job.payload);
    await db.update(jobs).set({ status: "done", lockedAt: null }).where(eq(jobs.id, job.id));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const attempts = job.attempts + 1;
    const exhausted = attempts >= job.maxAttempts;
    const delayMs = Math.min(2 ** attempts, 60) * 60_000;
    await db
      .update(jobs)
      .set({ status: exhausted ? "failed" : "pending", lockedAt: null, lastError: message, runAt: exhausted ? job.runAt : new Date(Date.now() + delayMs) })
      .where(eq(jobs.id, job.id));
  }
}
