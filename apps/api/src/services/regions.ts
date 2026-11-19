import { and, awsRegions, eq } from "@openses/db";
import type { Account, AwsRegion, RegionHealth } from "@openses/db";
import { awsClients, deprovisionRegion, getAccountHealth, listIdentities, provisionRegion, requestProductionAccess } from "@openses/ses";
import { db } from "@/db";
import { env } from "@/env";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { connectionOf, credentialsOf } from "./aws";

/** Regions where SES is available, with the labels the dashboard shows. */
export const SES_REGIONS: Record<string, string> = {
  "us-east-1": "US East (N. Virginia)",
  "us-east-2": "US East (Ohio)",
  "us-west-1": "US West (N. California)",
  "us-west-2": "US West (Oregon)",
  "ca-central-1": "Canada (Central)",
  "eu-west-1": "Europe (Ireland)",
  "eu-west-2": "Europe (London)",
  "eu-west-3": "Europe (Paris)",
  "eu-central-1": "Europe (Frankfurt)",
  "eu-north-1": "Europe (Stockholm)",
  "eu-south-1": "Europe (Milan)",
  "ap-south-1": "Asia Pacific (Mumbai)",
  "ap-northeast-1": "Asia Pacific (Tokyo)",
  "ap-northeast-2": "Asia Pacific (Seoul)",
  "ap-northeast-3": "Asia Pacific (Osaka)",
  "ap-southeast-1": "Asia Pacific (Singapore)",
  "ap-southeast-2": "Asia Pacific (Sydney)",
  "ap-southeast-3": "Asia Pacific (Jakarta)",
  "sa-east-1": "South America (São Paulo)",
  "af-south-1": "Africa (Cape Town)",
  "me-south-1": "Middle East (Bahrain)",
  "il-central-1": "Israel (Tel Aviv)",
};

export function assertRegion(region: string): void {
  if (!(region in SES_REGIONS)) throw ApiError.badRequest("unknown_region", `${region} is not an SES region`);
}

/** Resource names are per account so two OpenSES accounts can share one AWS account. */
function resourceName(accountId: string): string {
  return `openses-${accountId.replace(/^acc_/, "")}`;
}

export function listRegions(accountId: string): Promise<AwsRegion[]> {
  return db.query.awsRegions.findMany({ where: eq(awsRegions.accountId, accountId), orderBy: awsRegions.region });
}

/**
 * Creates the configuration set, SNS topic and subscription for a region and records it.
 * A failed attempt is kept as `error` so the dashboard can show why and offer a retry.
 */
export async function enableRegion(accountId: string, region: string): Promise<AwsRegion> {
  assertRegion(region);
  const conn = await connectionOf(accountId);
  const existing = await db.query.awsRegions.findFirst({ where: and(eq(awsRegions.accountId, accountId), eq(awsRegions.region, region)) });

  const row = existing ?? (await db
    .insert(awsRegions)
    .values({ id: ids.region(), accountId, region, configurationSet: resourceName(accountId), ingestToken: ids.token() })
    .returning())[0]!;

  const clients = awsClients(credentialsOf(conn), region);
  try {
    const provisioned = await provisionRegion(clients, {
      awsAccountId: conn.awsAccountId ?? "",
      configurationSet: row.configurationSet,
      topicName: row.configurationSet,
      endpoint: `${env.API_URL}/ingest/sns/${row.ingestToken}`,
    });
    const health = await getAccountHealth(clients);
    const [updated] = await db
      .update(awsRegions)
      .set({ status: "ready", topicArn: provisioned.topicArn, subscriptionArn: provisioned.subscriptionArn, error: null, health: withTime(health) })
      .where(eq(awsRegions.id, row.id))
      .returning();
    return updated!;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const [updated] = await db.update(awsRegions).set({ status: "error", error: message }).where(eq(awsRegions.id, row.id)).returning();
    return updated!;
  }
}

/** Removes the region's configuration set and topic. Domains in the region must be removed first. */
export async function disableRegion(accountId: string, region: string): Promise<void> {
  const row = await db.query.awsRegions.findFirst({ where: and(eq(awsRegions.accountId, accountId), eq(awsRegions.region, region)) });
  if (!row) return;
  const inUse = await db.query.domains.findFirst({ where: (d, { and, eq }) => and(eq(d.accountId, accountId), eq(d.region, region)) });
  if (inUse) throw new ApiError(409, "region_in_use", `remove the domains in ${region} first`);
  const conn = await connectionOf(accountId);
  await deprovisionRegion(awsClients(credentialsOf(conn), region), row.configurationSet, row.topicArn);
  await db.delete(awsRegions).where(eq(awsRegions.id, row.id));
}

export async function refreshHealth(accountId: string, region: string): Promise<AwsRegion> {
  const row = await db.query.awsRegions.findFirst({ where: and(eq(awsRegions.accountId, accountId), eq(awsRegions.region, region)) });
  if (!row) throw ApiError.notFound("region");
  const conn = await connectionOf(accountId);
  const health = await getAccountHealth(awsClients(credentialsOf(conn), region));
  const [updated] = await db.update(awsRegions).set({ health: withTime(health) }).where(eq(awsRegions.id, row.id)).returning();
  return updated!;
}

/**
 * Asks AWS for production access. Without a website or use case we describe the typical
 * OpenSES setup: transactional mail from the account's domains, with bounce and complaint
 * handling through the configuration set.
 */
export async function requestProduction(account: Account, region: string, input: { websiteUrl?: string; useCase?: string }): Promise<void> {
  const conn = await connectionOf(account.id);
  const first = await db.query.domains.findFirst({ where: (d, { eq }) => eq(d.accountId, account.id) });
  const websiteUrl = input.websiteUrl ?? (first ? `https://${first.name}` : env.APP_URL);
  const useCase = input.useCase ?? [
    `${account.name} sends transactional email (account notifications, receipts, password resets) to its own users from ${first?.name ?? "its verified domains"}.`,
    "Recipients are customers who signed up for the service. Every message carries a List-Unsubscribe header where applicable.",
    "Bounces and complaints are delivered through an SES configuration set to an SNS topic and processed automatically: hard bounces and complaints are added to the account-level suppression list and never emailed again.",
    "Sending volume is a few hundred to a few thousand messages per day.",
  ].join(" ");
  await requestProductionAccess(awsClients(credentialsOf(conn), region), { websiteUrl, useCase, mailType: "TRANSACTIONAL" });
}

function withTime(h: Omit<RegionHealth, "checkedAt">): RegionHealth {
  return { ...h, checkedAt: new Date().toISOString() };
}

/** One region as the dashboard shows it. */
export function serializeRegion(code: string, row: AwsRegion | undefined, suppressed = 0) {
  const h = row?.health;
  return {
    id: code,
    label: SES_REGIONS[code] ?? code,
    enabled: !!row,
    status: row?.status ?? null,
    error: row?.error ?? null,
    sandbox: h?.sandbox ?? false,
    quotaPerDay: h?.quotaPerDay ?? 0,
    sentToday: h?.sentLast24h ?? 0,
    maxRate: h?.maxSendRate ?? 0,
    bounceRate: h?.bounceRate ?? 0,
    complaintRate: h?.complaintRate ?? 0,
    configSet: row?.configurationSet ?? "",
    topic: row?.topicArn ?? "",
    suppressed,
  };
}

/** Every SES region, enabled ones carrying their provisioning state and health. */
export function serializeRegions(rows: AwsRegion[], suppressedByRegion: Record<string, number> = {}) {
  return Object.keys(SES_REGIONS).map((code) => serializeRegion(code, rows.find((r) => r.region === code), suppressedByRegion[code] ?? 0));
}

export interface RegionProbe {
  id: string;
  label: string;
  /** False when SES answered with an error (region not opted in, no permission). */
  available: boolean;
  sandbox: boolean;
  quotaPerDay: number;
  /** Domain identities already in SES there, verified or not. */
  identities: number;
  verifiedIdentities: number;
  error?: string;
}

const probeCache = new Map<string, { at: number; rows: RegionProbe[] }>();
const PROBE_TTL_MS = 5 * 60_000;
const PROBE_TIMEOUT_MS = 8_000;

/**
 * Looks at every SES region with the account's credentials before anything is enabled, so the
 * setup wizard can say which regions already hold identities and which are in the sandbox.
 */
export async function probeRegions(accountId: string): Promise<RegionProbe[]> {
  const cached = probeCache.get(accountId);
  if (cached && Date.now() - cached.at < PROBE_TTL_MS) return cached.rows;
  const conn = await connectionOf(accountId);
  const creds = credentialsOf(conn);
  const rows = await Promise.all(Object.entries(SES_REGIONS).map(async ([id, label]): Promise<RegionProbe> => {
    const clients = awsClients(creds, id);
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), PROBE_TIMEOUT_MS));
    try {
      const [health, identities] = await Promise.race([Promise.all([getAccountHealth(clients), listIdentities(clients.ses)]), timeout]);
      const domains = identities.filter((i) => i.type === "domain");
      return { id, label, available: true, sandbox: health.sandbox, quotaPerDay: health.quotaPerDay, identities: domains.length, verifiedIdentities: domains.filter((i) => i.verified).length };
    } catch (err) {
      return { id, label, available: false, sandbox: false, quotaPerDay: 0, identities: 0, verifiedIdentities: 0, error: err instanceof Error ? err.message : String(err) };
    }
  }));
  probeCache.set(accountId, { at: Date.now(), rows });
  return rows;
}
