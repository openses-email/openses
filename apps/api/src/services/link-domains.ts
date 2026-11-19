import { DeleteCertificateCommand, DescribeCertificateCommand, RequestCertificateCommand } from "@aws-sdk/client-acm";
import { CreateDistributionWithTagsCommand, DeleteDistributionCommand, GetDistributionCommand, GetDistributionConfigCommand, UpdateDistributionCommand } from "@aws-sdk/client-cloudfront";
import { ChangeResourceRecordSetsCommand, ListHostedZonesByNameCommand } from "@aws-sdk/client-route-53";
import { and, domains, eq, jobs } from "@openses/db";
import type { Domain, LinkRecord } from "@openses/db";
import type { AwsClients } from "@openses/ses";
import { db } from "@/db";
import { env } from "@/env";
import { resolve, sameValue } from "@/lib/dns";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { clientsFor } from "./aws";
import { notifyAccountEvent } from "./notify";

/**
 * Link domains: a host on the customer's own domain (`links.example.com`) that serves the domain's
 * unsubscribe links, so marketing email never links to the OpenSES host and a blocklisting stays
 * with the sender. Everything lives in the customer's AWS account: an ACM certificate (us-east-1,
 * as CloudFront requires) and a CloudFront distribution that forwards `/u/*` to this API and answers
 * 404 for anything else. DNS goes in Route 53 when the zone is there, otherwise the customer adds it.
 *
 * Setup runs as `link.advance` jobs: certificate → distribution → active. Removal runs as
 * `link.remove` jobs, since a distribution must be disabled and redeployed before it can be deleted.
 */

/**
 * Every certificate and distribution OpenSES creates carries this tag. The role's policy
 * (infra/openses-connect.yaml) only lets OpenSES touch resources that have it.
 */
const TAG = { Key: "openses", Value: "link-domain" };

/** AWS managed policies. */
const CACHING_DISABLED = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad";
const ALL_VIEWER_EXCEPT_HOST = "b689b0a8-53d0-40ab-baf2-68738e2966ac";
/** A check path the /u routes answer; proves DNS, certificate and forwarding together. */
export const CHECK_PATH = "/u/_check";
export const CHECK_BODY = "openses-link-ok";
/** Give up on DNS after this long; the customer can start again. */
const SETUP_TIMEOUT_MS = 72 * 3_600_000;

const HOST_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function trimDot(s: string): string {
  return s.replace(/\.$/, "").toLowerCase();
}

function awsError(err: unknown): string {
  const e = err as { name?: string; message?: string };
  if (e?.name === "AccessDenied" || e?.name === "AccessDeniedException" || /not authorized/i.test(e?.message ?? "")) {
    return "The AWS role OpenSES uses is missing the link-domain permissions (ACM, CloudFront). Accounts connected before link domains need them added to the role.";
  }
  return e?.message ?? String(err);
}

async function enqueue(domain: Pick<Domain, "id" | "accountId">, type: "link.advance" | "link.remove", delayMs: number): Promise<void> {
  await db.insert(jobs).values({ id: ids.job(), accountId: domain.accountId, type, payload: { domainId: domain.id }, runAt: new Date(Date.now() + delayMs), maxAttempts: 3 });
}

async function save(id: string, patch: Partial<typeof domains.$inferInsert>): Promise<Domain> {
  const [row] = await db.update(domains).set(patch).where(eq(domains.id, id)).returning();
  return row!;
}

/** Creates or updates a CNAME in the Route 53 zone that holds the name, when the account has one. */
async function upsertRoute53(aws: AwsClients, name: string, value: string, action: "UPSERT" | "DELETE" = "UPSERT"): Promise<boolean> {
  try {
    const labels = name.split(".");
    const out = await aws.route53.send(new ListHostedZonesByNameCommand({ DNSName: labels.slice(-2).join("."), MaxItems: 100 }));
    const zone = (out.HostedZones ?? [])
      .filter((z) => !z.Config?.PrivateZone && (name === trimDot(z.Name ?? "") || name.endsWith(`.${trimDot(z.Name ?? "")}`)))
      .sort((a, b) => (b.Name?.length ?? 0) - (a.Name?.length ?? 0))[0];
    if (!zone?.Id) return false;
    await aws.route53.send(new ChangeResourceRecordSetsCommand({
      HostedZoneId: zone.Id,
      ChangeBatch: { Comment: "OpenSES link domain", Changes: [{ Action: action, ResourceRecordSet: { Name: name, Type: "CNAME", TTL: 300, ResourceRecords: [{ Value: value }] } }] },
    }));
    return true;
  } catch {
    return false; // No zone, no permission, or not Route 53: the customer adds the record.
  }
}

async function cnameOk(name: string, value: string): Promise<boolean> {
  try { return (await resolve(name, "CNAME")).some((v) => sameValue(v, value)); } catch { return false; }
}

/** Starts setting up `host` as the domain's link domain. */
export async function start(accountId: string, domain: Domain, rawHost: string): Promise<Domain> {
  if (domain.aliasOf) throw ApiError.badRequest("alias_domain", "set the link domain on the main domain; its aliases share it");
  if (domain.linkHost && domain.linkStatus !== "failed") throw new ApiError(409, "link_domain_exists", "remove the current link domain first");
  if (domain.linkHost && domain.linkStatus === "failed") await purge(domain);
  const host = trimDot(rawHost.trim());
  if (!HOST_RE.test(host) || !host.endsWith(`.${domain.name}`)) throw ApiError.badRequest("invalid_link_host", `use a subdomain of ${domain.name}, such as links.${domain.name}`);
  if (host === `${domain.mailFromSubdomain}.${domain.name}` || (domain.inboundSubdomain && host === `${domain.inboundSubdomain}.${domain.name}`)) {
    throw ApiError.badRequest("invalid_link_host", "that subdomain is already used for sending or receiving; pick another, such as links");
  }
  const aws = await clientsFor(accountId, domain.region);
  let arn: string | undefined;
  try {
    const out = await aws.acm.send(new RequestCertificateCommand({
      DomainName: host, ValidationMethod: "DNS", IdempotencyToken: domain.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 32),
      Tags: [TAG],
    }));
    arn = out.CertificateArn;
  } catch (err) {
    throw new ApiError(400, "link_domain_aws", awsError(err));
  }
  const row = await save(domain.id, {
    linkHost: host, linkStatus: "certificate", linkCertArn: arn ?? null, linkDistributionId: null, linkDistributionHost: null,
    linkRecords: [], linkError: null, linkStartedAt: new Date(),
  });
  await enqueue(row, "link.advance", 5_000);
  return row;
}

/**
 * One step of setup. The background job re-enqueues itself until the link domain is active or
 * failed; "Check now" runs a step with `reschedule: false` so it never starts a second chain.
 */
export async function advance(domainId: string, { reschedule = true }: { reschedule?: boolean } = {}): Promise<void> {
  const domain = await db.query.domains.findFirst({ where: eq(domains.id, domainId) });
  if (!domain?.linkHost || (domain.linkStatus !== "certificate" && domain.linkStatus !== "distribution")) return;
  const host = domain.linkHost;
  if (domain.linkStartedAt && Date.now() - domain.linkStartedAt.getTime() > SETUP_TIMEOUT_MS) {
    await save(domain.id, { linkStatus: "failed", linkError: "Timed out waiting for the DNS records. Check them and start again." });
    return;
  }
  const next = async (delayMs: number) => { if (reschedule) await enqueue(domain, "link.advance", delayMs); };
  const aws = await clientsFor(domain.accountId, domain.region);
  const records = domain.linkRecords.map((r) => ({ ...r }));
  try {
    if (domain.linkStatus === "certificate") {
      const cert = (await aws.acm.send(new DescribeCertificateCommand({ CertificateArn: domain.linkCertArn! }))).Certificate;
      const rr = cert?.DomainValidationOptions?.[0]?.ResourceRecord;
      if (rr?.Name && rr.Value && !records.some((r) => r.purpose === "certificate")) {
        const name = trimDot(rr.Name), value = trimDot(rr.Value);
        records.push({ purpose: "certificate", type: "CNAME", name, value, auto: await upsertRoute53(aws, name, value), ok: false });
      }
      for (const r of records) if (r.purpose === "certificate") r.ok = cert?.Status === "ISSUED" || (await cnameOk(r.name, r.value));
      if (cert?.Status === "ISSUED") {
        const dist = await aws.cloudfront.send(new CreateDistributionWithTagsCommand({
          DistributionConfigWithTags: { DistributionConfig: distributionConfig(domain, host, domain.linkCertArn!), Tags: { Items: [TAG] } },
        }));
        const distHost = trimDot(dist.Distribution?.DomainName ?? "");
        records.push({ purpose: "link", type: "CNAME", name: host, value: distHost, auto: await upsertRoute53(aws, host, distHost), ok: false });
        await save(domain.id, { linkStatus: "distribution", linkDistributionId: dist.Distribution?.Id ?? null, linkDistributionHost: distHost, linkRecords: records, linkError: null });
        await next(60_000);
        return;
      }
      if (cert?.Status && cert.Status !== "PENDING_VALIDATION") {
        await save(domain.id, { linkStatus: "failed", linkRecords: records, linkError: `The certificate could not be issued (${cert.Status.toLowerCase().replace(/_/g, " ")}).` });
        return;
      }
      await save(domain.id, { linkRecords: records, linkError: null });
      await next(30_000);
      return;
    }

    // distribution: wait for CloudFront to deploy and the CNAME to point at it, then prove the path.
    const dist = await aws.cloudfront.send(new GetDistributionCommand({ Id: domain.linkDistributionId! }));
    for (const r of records) if (r.purpose === "link") r.ok = await cnameOk(r.name, r.value);
    const deployed = dist.Distribution?.Status === "Deployed";
    if (deployed && records.every((r) => r.ok || r.purpose === "certificate") && (await reachable(host))) {
      // Only the step that flips the status announces it, even if two steps overlap.
      const [won] = await db.update(domains).set({ linkStatus: "active", linkRecords: records, linkError: null })
        .where(and(eq(domains.id, domain.id), eq(domains.linkStatus, "distribution"))).returning({ id: domains.id });
      if (won) await notifyAccountEvent(domain.accountId, "🔗 Link domain active", { Domain: domain.name, Host: host });
      return;
    }
    await save(domain.id, { linkRecords: records, linkError: deployed && records.every((r) => r.ok) ? `https://${host} does not answer yet.` : null });
    await next(60_000);
  } catch (err) {
    const message = awsError(err);
    const permanent = /missing the link-domain permissions/.test(message);
    // Records stay as last saved: a step that failed half-way must not overwrite them.
    await save(domain.id, { linkError: message, ...(permanent ? { linkStatus: "failed" as const } : {}) });
    if (!permanent) await next(120_000);
  }
}

async function reachable(host: string): Promise<boolean> {
  try {
    const res = await fetch(`https://${host}${CHECK_PATH}`, { redirect: "manual", signal: AbortSignal.timeout(8_000) });
    return res.status === 200 && (await res.text()).trim() === CHECK_BODY;
  } catch {
    return false;
  }
}

function distributionConfig(domain: Domain, host: string, certArn: string) {
  const apiHost = new URL(env.API_URL).host;
  const origin = { HTTPPort: 80, HTTPSPort: 443, OriginProtocolPolicy: "https-only" as const, OriginSslProtocols: { Quantity: 1, Items: ["TLSv1.2" as const] }, OriginReadTimeout: 30, OriginKeepaliveTimeout: 5 };
  const getHead = { Quantity: 2, Items: ["GET" as const, "HEAD" as const] };
  return {
    CallerReference: `${domain.id}-${Date.now()}`,
    Comment: `OpenSES link domain ${host}`.slice(0, 128),
    Enabled: true,
    Aliases: { Quantity: 1, Items: [host] },
    Origins: {
      Quantity: 2,
      Items: [
        { Id: "openses", DomainName: apiHost, OriginPath: "", CustomOriginConfig: origin },
        // Anything outside /u/ lands on a path the unsubscribe routes answer with 404.
        { Id: "not-found", DomainName: apiHost, OriginPath: "/u/_none", CustomOriginConfig: origin },
      ],
    },
    DefaultCacheBehavior: {
      TargetOriginId: "not-found", ViewerProtocolPolicy: "redirect-to-https" as const, CachePolicyId: CACHING_DISABLED, Compress: true,
      AllowedMethods: { ...getHead, CachedMethods: getHead },
    },
    CacheBehaviors: {
      Quantity: 1,
      Items: [{
        PathPattern: "/u/*", TargetOriginId: "openses", ViewerProtocolPolicy: "redirect-to-https" as const,
        CachePolicyId: CACHING_DISABLED, OriginRequestPolicyId: ALL_VIEWER_EXCEPT_HOST, Compress: true,
        AllowedMethods: { Quantity: 7, Items: ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"] as ("GET" | "HEAD" | "OPTIONS" | "PUT" | "POST" | "PATCH" | "DELETE")[], CachedMethods: getHead },
      }],
    },
    ViewerCertificate: { ACMCertificateArn: certArn, SSLSupportMethod: "sni-only" as const, MinimumProtocolVersion: "TLSv1.2_2021" as const },
    PriceClass: "PriceClass_100" as const,
    HttpVersion: "http2and3" as const,
    IsIPV6Enabled: true,
  };
}

/** Starts removing the link domain. Unsubscribe links go back to the OpenSES host at once. */
export async function remove(accountId: string, domain: Domain): Promise<Domain> {
  if (!domain.linkHost) return domain;
  if (!domain.linkDistributionId) {
    await purge(domain);
    return (await db.query.domains.findFirst({ where: and(eq(domains.id, domain.id), eq(domains.accountId, accountId)) }))!;
  }
  const row = await save(domain.id, { linkStatus: "removing", linkError: null });
  await enqueue(row, "link.remove", 1_000);
  return row;
}

/** One step of removal: disable the distribution, wait for it, delete it, then the certificate and records. */
export async function removeStep(domainId: string): Promise<void> {
  const domain = await db.query.domains.findFirst({ where: eq(domains.id, domainId) });
  if (!domain || domain.linkStatus !== "removing") return;
  const aws = await clientsFor(domain.accountId, domain.region);
  try {
    if (domain.linkDistributionId) {
      const cfg = await aws.cloudfront.send(new GetDistributionConfigCommand({ Id: domain.linkDistributionId }));
      if (cfg.DistributionConfig?.Enabled) {
        await aws.cloudfront.send(new UpdateDistributionCommand({ Id: domain.linkDistributionId, IfMatch: cfg.ETag, DistributionConfig: { ...cfg.DistributionConfig, Enabled: false } }));
        await enqueue(domain, "link.remove", 120_000);
        return;
      }
      const dist = await aws.cloudfront.send(new GetDistributionCommand({ Id: domain.linkDistributionId }));
      if (dist.Distribution?.Status !== "Deployed") { await enqueue(domain, "link.remove", 120_000); return; }
      await aws.cloudfront.send(new DeleteDistributionCommand({ Id: domain.linkDistributionId, IfMatch: dist.ETag }));
    }
    await purge(domain);
  } catch (err) {
    const e = err as { name?: string };
    if (e?.name === "NoSuchDistribution") { await purge(domain); return; }
    await save(domain.id, { linkError: awsError(err) });
    await enqueue(domain, "link.remove", 300_000);
  }
}

/** Deletes the certificate and the Route 53 records OpenSES created, then clears the link domain. */
async function purge(domain: Domain): Promise<void> {
  try {
    const aws = await clientsFor(domain.accountId, domain.region);
    for (const r of domain.linkRecords) if (r.auto) await upsertRoute53(aws, r.name, r.value, "DELETE");
    if (domain.linkCertArn) await aws.acm.send(new DeleteCertificateCommand({ CertificateArn: domain.linkCertArn })).catch(() => {});
  } catch { /* Leftovers cost nothing; never block clearing the link domain. */ }
  await save(domain.id, {
    linkHost: null, linkStatus: null, linkCertArn: null, linkDistributionId: null, linkDistributionHost: null,
    linkRecords: [], linkError: null, linkStartedAt: null,
  });
  linkBases.delete(domain.id);
}

/** Checks right away instead of waiting for the next scheduled step (the dashboard's Check button). */
export async function checkNow(domain: Domain): Promise<void> {
  if (domain.linkStatus === "certificate" || domain.linkStatus === "distribution") await advance(domain.id, { reschedule: false });
}

const linkBases = new Map<string, { base: string; at: number }>();

/**
 * The origin unsubscribe links use for contacts of this domain: its active link domain, or the
 * OpenSES API. Cached for a minute per process; sends look it up once per contact.
 */
export async function linkBaseFor(domainId: string): Promise<string> {
  const hit = linkBases.get(domainId);
  if (hit && Date.now() - hit.at < 60_000) return hit.base;
  const row = await db.query.domains.findFirst({ where: eq(domains.id, domainId), columns: { linkHost: true, linkStatus: true } });
  const base = row?.linkHost && row.linkStatus === "active" ? `https://${row.linkHost}` : env.API_URL;
  linkBases.set(domainId, { base, at: Date.now() });
  return base;
}

export function serializeLink(row: Domain) {
  return {
    host: row.linkHost,
    status: row.linkStatus,
    records: row.linkRecords as LinkRecord[],
    error: row.linkError,
    startedAt: row.linkStartedAt?.toISOString() ?? null,
  };
}
