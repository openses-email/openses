import { and, count, desc, eq, ilike, inArray, sql, suppressions } from "@openses/db";
import type { Suppression } from "@openses/db";
import { listSuppressed, suppressAddress, unsuppressAddress } from "@openses/ses";
import { db } from "@/db";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { clientsFor } from "./aws";
import { listRegions } from "./regions";

type Reason = Suppression["reason"];

export interface SuppressionFilter { q?: string; reason?: Reason }

const matching = (accountId: string, f: SuppressionFilter) =>
  and(eq(suppressions.accountId, accountId), f.reason ? eq(suppressions.reason, f.reason) : undefined, f.q ? ilike(suppressions.email, `%${f.q}%`) : undefined);

export async function listSuppressions(accountId: string, f: SuppressionFilter = {}, limit = 500, offset = 0): Promise<Suppression[]> {
  return db.query.suppressions.findMany({ where: matching(accountId, f), orderBy: [desc(suppressions.createdAt), desc(suppressions.id)], limit, offset });
}

/** One page of the list, newest first, with how many addresses match in all. */
export async function pageSuppressions(accountId: string, f: SuppressionFilter, page: number, pageSize: number): Promise<{ rows: Suppression[]; total: number }> {
  const [rows, [t]] = await Promise.all([
    listSuppressions(accountId, f, pageSize, (page - 1) * pageSize),
    db.select({ n: count() }).from(suppressions).where(matching(accountId, f)),
  ]);
  return { rows, total: t?.n ?? 0 };
}

export async function counts(accountId: string): Promise<Record<Reason, number>> {
  const rows = await db.select({ reason: suppressions.reason, n: count() }).from(suppressions).where(eq(suppressions.accountId, accountId)).groupBy(suppressions.reason);
  const out: Record<Reason, number> = { bounce: 0, complaint: 0, manual: 0 };
  for (const r of rows) out[r.reason] = r.n;
  return out;
}

/** Suppressed addresses per region, for the Settings › AWS cards. */
export async function countsByRegion(accountId: string): Promise<Record<string, number>> {
  const rows = await db.select({ region: suppressions.region, n: count() }).from(suppressions).where(eq(suppressions.accountId, accountId)).groupBy(suppressions.region);
  return Object.fromEntries(rows.map((r) => [r.region, r.n]));
}

/** The addresses among `recipients` this account must not send to. */
export async function suppressedAmong(accountId: string, recipients: string[]): Promise<string[]> {
  const lower = recipients.map((r) => r.toLowerCase());
  if (!lower.length) return [];
  const rows = await db.select({ email: suppressions.email }).from(suppressions).where(and(eq(suppressions.accountId, accountId), inArray(sql`lower(${suppressions.email})`, lower)));
  return rows.map((r) => r.email);
}

async function readyRegionCodes(accountId: string): Promise<string[]> {
  return (await listRegions(accountId)).filter((r) => r.status === "ready").map((r) => r.region);
}

/** Records an address locally without touching SES; used for events SES already acted on. */
export async function record(accountId: string, input: { email: string; reason: Reason; region: string; detail?: string | null; emailId?: string | null }): Promise<void> {
  await db.insert(suppressions)
    .values({ id: ids.suppression(), accountId, email: input.email.toLowerCase(), reason: input.reason, region: input.region, detail: input.detail ?? null, emailId: input.emailId ?? null })
    .onConflictDoNothing({ target: [suppressions.accountId, suppressions.email] });
}

/** Adds an address by hand, locally and on the SES list of every enabled region. */
export async function addManual(accountId: string, email: string, detail: string): Promise<Suppression> {
  const regions = await readyRegionCodes(accountId);
  if (!regions.length) throw new ApiError(409, "region_not_enabled", "enable a region first");
  for (const region of regions) {
    const { ses } = await clientsFor(accountId, region);
    await suppressAddress(ses, email, "manual");
  }
  await record(accountId, { email, reason: "manual", region: regions[0]!, detail });
  const row = await db.query.suppressions.findFirst({ where: and(eq(suppressions.accountId, accountId), eq(suppressions.email, email.toLowerCase())) });
  return row!;
}

/** Removes an address locally and from SES in every enabled region. */
export async function remove(accountId: string, id: string): Promise<void> {
  const row = await db.query.suppressions.findFirst({ where: and(eq(suppressions.id, id), eq(suppressions.accountId, accountId)) });
  if (!row) throw ApiError.notFound("suppression");
  for (const region of await readyRegionCodes(accountId)) {
    const { ses } = await clientsFor(accountId, region);
    await unsuppressAddress(ses, row.email);
  }
  await db.delete(suppressions).where(eq(suppressions.id, id));
}

/**
 * Pulls the SES list of every enabled region into the local table and pushes local entries
 * SES does not have (an address bounced in one region is suppressed everywhere).
 */
export async function sync(accountId: string): Promise<{ pulled: number; pushed: number }> {
  const regions = await readyRegionCodes(accountId);
  const local = await db.query.suppressions.findMany({ where: eq(suppressions.accountId, accountId) });
  const localSet = new Set(local.map((r) => r.email));
  let pulled = 0, pushed = 0;
  for (const region of regions) {
    const { ses } = await clientsFor(accountId, region);
    const remote = await listSuppressed(ses);
    const remoteSet = new Set(remote.map((r) => r.email.toLowerCase()));
    for (const r of remote) {
      if (!localSet.has(r.email.toLowerCase())) {
        await record(accountId, { email: r.email, reason: r.reason, region, detail: `on the SES list of ${region}` });
        localSet.add(r.email.toLowerCase());
        pulled++;
      }
    }
    for (const r of local) {
      if (!remoteSet.has(r.email)) {
        await suppressAddress(ses, r.email, r.reason);
        pushed++;
      }
    }
  }
  return { pulled, pushed };
}

export function serializeSuppression(row: Suppression) {
  return {
    id: row.id,
    email: row.email,
    reason: row.reason,
    region: row.region,
    at: row.createdAt.toISOString(),
    detail: row.detail ?? undefined,
    emailId: row.emailId ?? undefined,
  };
}
