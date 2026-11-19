import { and, asc, domains, eq } from "@openses/db";
import type { DnsCheck, Domain, RecordStatus } from "@openses/db";
import {
  DKIM_SELECTOR, createDomainIdentity, deleteIdentity, dkimTxtRecord, ensureMailFrom, generateDkimKeyPair,
  getIdentityStatus, listIdentities, type IdentityStatus,
} from "@openses/ses";
import { db } from "@/db";
import { receivingHost } from "@/lib/addresses";
import { open, seal } from "@/lib/crypto";
import { resolve, resolveMx, resolveTxt, sameValue } from "@/lib/dns";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { clientsFor, readyRegion } from "./aws";
import { serializeLink } from "./link-domains";
import { listRegions } from "./regions";
import { disableReceiving, enableReceiving } from "./receiving";
import { notifyAccountEvent } from "./notify";

const MAIL_FROM_SUBDOMAIN = "send";
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export interface DnsRecord {
  type: "CNAME" | "MX" | "TXT";
  name: string;
  value: string;
  status: RecordStatus;
  purpose: "DKIM" | "MAIL FROM" | "DMARC" | "Receiving";
}

export function normaliseDomainName(input: string): string {
  const name = input.trim().toLowerCase().replace(/\.$/, "");
  if (!HOSTNAME.test(name)) throw ApiError.badRequest("invalid_domain", `"${input}" is not a valid domain name`);
  return name;
}

const SUBDOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * The receiving subdomain as stored: `mail`, or null for the domain itself. Accepts the label, the
 * full host (`mail.example.com`), an empty string or `@`.
 */
export function normaliseInboundSubdomain(input: string | null | undefined, domain: { name: string; mailFromSubdomain?: string }): string | null {
  let sub = (input ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (sub.endsWith(`.${domain.name}`)) sub = sub.slice(0, -(domain.name.length + 1));
  if (!sub || sub === "@" || sub === domain.name) return null;
  if (!SUBDOMAIN.test(sub) || `${sub}.${domain.name}`.length > 253) throw ApiError.badRequest("invalid_subdomain", `"${input}" is not a valid subdomain`);
  if (sub === domain.mailFromSubdomain) throw ApiError.badRequest("subdomain_in_use", `${sub}.${domain.name} is the MAIL FROM domain; pick another subdomain for receiving`);
  return sub;
}

/** A name or receiving host can belong to one domain only, or inbound mail could not be routed. */
async function assertHostFree(accountId: string, host: string, exceptId?: string): Promise<void> {
  const taken = (await listDomains(accountId)).find((d) => d.id !== exceptId && (d.name === host || receivingHost(d) === host));
  if (taken) throw new ApiError(409, "host_in_use", `${host} is already used by ${taken.name}`);
}

export function listDomains(accountId: string): Promise<Domain[]> {
  return db.query.domains.findMany({ where: eq(domains.accountId, accountId), orderBy: asc(domains.createdAt) });
}

export async function getDomain(accountId: string, domainId: string): Promise<Domain> {
  const row = await db.query.domains.findFirst({ where: and(eq(domains.id, domainId), eq(domains.accountId, accountId)) });
  if (!row) throw ApiError.notFound("domain");
  return row;
}

export interface AddDomainInput {
  name: string;
  region: string;
  aliasOf: string | null;
  /** Receive on this subdomain instead of the domain itself once receiving is turned on. */
  inboundSubdomain?: string | null;
}

/**
 * Adds a domain to an enabled region.
 *
 * - A domain new to SES gets our DKIM key. The same name added to a second region reuses the
 *   key, so one TXT record verifies every region.
 * - A domain already verified in SES (by another tool, by the AWS console) is adopted as it is: we
 *   never replace DKIM another system signs with.
 */
export async function addDomain(accountId: string, input: AddDomainInput): Promise<Domain> {
  const name = normaliseDomainName(input.name);
  const regionRow = await readyRegion(accountId, input.region);

  const duplicate = await db.query.domains.findFirst({
    where: and(eq(domains.accountId, accountId), eq(domains.name, name), eq(domains.region, regionRow.region)),
  });
  if (duplicate) throw new ApiError(409, "domain_exists", `${name} is already added in ${regionRow.region}`);
  const inboundSubdomain = normaliseInboundSubdomain(input.inboundSubdomain, { name, mailFromSubdomain: MAIL_FROM_SUBDOMAIN });
  const receivesElsewhere = (await listDomains(accountId)).find((d) => d.inboundSubdomain && receivingHost(d) === name);
  if (receivesElsewhere) throw new ApiError(409, "host_in_use", `${name} is the receiving subdomain of ${receivesElsewhere.name}`);
  if (inboundSubdomain) await assertHostFree(accountId, `${inboundSubdomain}.${name}`);

  if (input.aliasOf) {
    const main = await getDomain(accountId, input.aliasOf);
    if (main.aliasOf) throw ApiError.badRequest("alias_of_alias", "an alias must point at a main domain");
  }

  const { ses } = await clientsFor(accountId, regionRow.region);
  const current = await getIdentityStatus(ses, name);
  const adopt = current.exists && current.verifiedForSending && current.dkimOrigin !== "none";

  let dkim: Pick<typeof domains.$inferInsert, "dkimSelector" | "dkimPublicKey" | "dkimPrivateKeyEnc" | "dkimTokens">;
  if (adopt) {
    dkim = { dkimSelector: current.dkimOrigin === "external" ? current.dkimTokens[0] ?? null : null, dkimPublicKey: null, dkimPrivateKeyEnc: null, dkimTokens: current.dkimOrigin === "aws" ? current.dkimTokens : [] };
  } else {
    const key = await reusableKey(accountId, name) ?? generateDkimKeyPair(DKIM_SELECTOR);
    await createDomainIdentity(ses, { domain: name, selector: key.selector, privateKeyPem: key.privateKeyPem });
    dkim = { dkimSelector: key.selector, dkimPublicKey: key.publicKeyPem, dkimPrivateKeyEnc: seal(key.privateKeyPem), dkimTokens: [] };
  }
  const mailFromDomain = await ensureMailFrom(ses, name, `${MAIL_FROM_SUBDOMAIN}.${name}`);

  const [row] = await db
    .insert(domains)
    .values({
      id: ids.domain(),
      accountId,
      name,
      region: regionRow.region,
      aliasOf: input.aliasOf,
      inboundSubdomain,
      mailFromSubdomain: mailFromDomain.endsWith(`.${name}`) ? mailFromDomain.slice(0, -(name.length + 1)) : MAIL_FROM_SUBDOMAIN,
      ...dkim,
    })
    .returning();
  await notifyAccountEvent(accountId, "🌐 Domain added", { Domain: name, Region: regionRow.region, Identity: adopt ? "already verified in SES" : "new" });
  return checkDomain(row!);
}

/** The key pair already used for this name in another region, if any. */
async function reusableKey(accountId: string, name: string) {
  const sibling = await db.query.domains.findFirst({ where: and(eq(domains.accountId, accountId), eq(domains.name, name)) });
  if (!sibling?.dkimSelector || !sibling.dkimPublicKey || !sibling.dkimPrivateKeyEnc) return null;
  return { selector: sibling.dkimSelector, publicKeyPem: sibling.dkimPublicKey, privateKeyPem: open(sibling.dkimPrivateKeyEnc) };
}

/** Asks SES and DNS where the domain stands and saves the answer. */
export async function checkDomain(row: Domain): Promise<Domain> {
  const { ses } = await clientsFor(row.accountId, row.region);
  const [identity, dns] = await Promise.all([getIdentityStatus(ses, row.name), checkDns(row)]);
  const status = identity.verifiedForSending ? "verified" : identity.dkim === "failed" ? "failed" : "pending";
  const [updated] = await db
    .update(domains)
    .set({
      status,
      dkimStatus: identity.dkim,
      mailFromStatus: identity.mailFrom,
      dns,
      lastCheckedAt: new Date(),
      verifiedAt: status === "verified" ? row.verifiedAt ?? new Date() : row.verifiedAt,
    })
    .where(eq(domains.id, row.id))
    .returning();
  if (status === "verified" && row.status !== "verified") await notifyAccountEvent(row.accountId, "✅ Domain verified", { Domain: row.name, Region: row.region });
  return updated!;
}

/** Looks every expected record up over DNS-over-HTTPS. */
async function checkDns(row: Domain): Promise<DnsCheck> {
  const expected = dnsRecords(row);
  const check = async (rec: DnsRecord | undefined): Promise<RecordStatus> => {
    if (!rec) return "ok";
    // A TXT query on a CNAME name also returns the target's TXT, so CNAMEs are looked up as CNAMEs.
    const found = rec.type === "MX" ? await resolveMx(rec.name) : rec.type === "CNAME" ? await resolve(rec.name, "CNAME") : await resolveTxt(rec.name);
    const want = rec.type === "MX" ? rec.value.split(/\s+/).pop()! : rec.value;
    if (found.some((v) => sameValue(v, want))) return "ok";
    if (rec.type === "TXT" && rec.purpose === "DMARC") return found.some((v) => /^v=DMARC1/i.test(v)) ? "ok" : "missing";
    if (rec.type === "TXT" && rec.purpose === "MAIL FROM") return found.some((v) => /^v=spf1/i.test(v) && /amazonses\.com/i.test(v)) ? "ok" : found.length ? "wrong" : "missing";
    return found.length ? "wrong" : "missing";
  };
  const byPurpose = (purpose: DnsRecord["purpose"], type: DnsRecord["type"]) => expected.find((r) => r.purpose === purpose && r.type === type);
  const [dkim, mailFromMx, mailFromSpf, dmarc, receivingMx] = await Promise.all([
    check(expected.find((r) => r.purpose === "DKIM")),
    check(byPurpose("MAIL FROM", "MX")),
    check(byPurpose("MAIL FROM", "TXT")),
    check(byPurpose("DMARC", "TXT")),
    check(byPurpose("Receiving", "MX")),
  ]);
  return { dkim, mailFromMx, mailFromSpf, dmarc, receivingMx, checkedAt: new Date().toISOString() };
}

/** The records a domain owner must publish, with the last known status of each. */
export function dnsRecords(row: Domain): DnsRecord[] {
  const s = row.dns;
  const records: DnsRecord[] = [];
  if (row.dkimSelector && row.dkimPublicKey) {
    const txt = dkimTxtRecord(row.dkimSelector, row.dkimPublicKey);
    records.push({ type: "TXT", name: `${txt.name}.${row.name}`, value: txt.value, status: s?.dkim ?? "missing", purpose: "DKIM" });
  } else {
    for (const token of row.dkimTokens) {
      records.push({ type: "CNAME", name: `${token}._domainkey.${row.name}`, value: `${token}.dkim.amazonses.com`, status: s?.dkim ?? "missing", purpose: "DKIM" });
    }
  }
  const mailFrom = `${row.mailFromSubdomain}.${row.name}`;
  records.push(
    { type: "MX", name: mailFrom, value: `10 feedback-smtp.${row.region}.amazonses.com`, status: s?.mailFromMx ?? "missing", purpose: "MAIL FROM" },
    { type: "TXT", name: mailFrom, value: "v=spf1 include:amazonses.com ~all", status: s?.mailFromSpf ?? "missing", purpose: "MAIL FROM" },
    { type: "TXT", name: `_dmarc.${row.name}`, value: `v=DMARC1; p=none; rua=mailto:dmarc@${row.name}`, status: s?.dmarc ?? "missing", purpose: "DMARC" },
  );
  if (row.inbound) {
    records.push({ type: "MX", name: receivingHost(row), value: `10 inbound-smtp.${row.region}.amazonaws.com`, status: s?.receivingMx ?? "missing", purpose: "Receiving" });
  }
  return records;
}

export type DomainPatch = Partial<Pick<Domain, "fromName" | "tracking" | "inbound" | "aliasOf" | "inboundSubdomain">>;

export async function updateDomain(accountId: string, domainId: string, patch: DomainPatch): Promise<Domain> {
  const row = await getDomain(accountId, domainId);
  if (patch.aliasOf !== undefined && patch.aliasOf !== null) {
    if (patch.aliasOf === row.id) throw ApiError.badRequest("alias_of_self", "a domain cannot be an alias of itself");
    const main = await getDomain(accountId, patch.aliasOf);
    if (main.aliasOf) throw ApiError.badRequest("alias_of_alias", "an alias must point at a main domain");
    const dependants = await db.query.domains.findFirst({ where: and(eq(domains.accountId, accountId), eq(domains.aliasOf, row.id)) });
    if (dependants) throw ApiError.badRequest("has_aliases", "move this domain's aliases first");
  }
  const { inbound, inboundSubdomain, ...rest } = patch;
  let current = row;
  if (Object.keys(rest).length) {
    const [updated] = await db.update(domains).set(rest).where(eq(domains.id, row.id)).returning();
    current = updated!;
  }
  // Receiving means a receipt rule and a bucket in the customer's account, so it is provisioned, not just flagged.
  const receive = inbound ?? row.inbound;
  if (inboundSubdomain !== undefined) {
    const next = normaliseInboundSubdomain(inboundSubdomain, row);
    if (next !== current.inboundSubdomain) {
      if (next) await assertHostFree(accountId, `${next}.${row.name}`, row.id);
      // The rule is named after the host it receives for, so the old one goes before the host changes.
      if (current.inbound) current = await disableReceiving(current);
      const [updated] = await db.update(domains).set({ inboundSubdomain: next }).where(eq(domains.id, row.id)).returning();
      current = updated!;
    }
  }
  if (receive && !current.inbound) current = await checkDomain(await enableReceiving(current));
  if (!receive && current.inbound) current = await disableReceiving(current);
  return current;
}

/** Forgets the domain. The SES identity is kept unless asked, because other systems may send from it. */
export async function removeDomain(accountId: string, domainId: string, opts: { deleteIdentity: boolean }): Promise<void> {
  const row = await getDomain(accountId, domainId);
  const aliases = await db.query.domains.findFirst({ where: and(eq(domains.accountId, accountId), eq(domains.aliasOf, row.id)) });
  if (aliases) throw new ApiError(409, "has_aliases", "remove or move this domain's aliases first");
  if (row.linkHost) throw new ApiError(409, "has_link_domain", "remove the link domain first; its AWS resources have to be deleted");
  if (row.inbound) await disableReceiving(row);
  if (opts.deleteIdentity) {
    const { ses } = await clientsFor(accountId, row.region);
    await deleteIdentity(ses, row.name);
  }
  await db.delete(domains).where(eq(domains.id, row.id));
}

export interface SesIdentitySummary { name: string; region: string; status: "verified" | "pending"; added: boolean }

/** Domain identities found in every enabled region, for the import step. */
export async function sesIdentities(accountId: string): Promise<SesIdentitySummary[]> {
  const [regions, existing] = await Promise.all([listRegions(accountId), listDomains(accountId)]);
  const ready = regions.filter((r) => r.status === "ready");
  const lists = await Promise.all(ready.map(async (r) => {
    const { ses } = await clientsFor(accountId, r.region);
    const found = await listIdentities(ses);
    return found.filter((i) => i.type === "domain").map((i) => ({
      name: i.name,
      region: r.region,
      status: i.verified ? ("verified" as const) : ("pending" as const),
      added: existing.some((d) => d.name === i.name && d.region === r.region),
    }));
  }));
  return lists.flat().sort((a, b) => a.name.localeCompare(b.name));
}

export function serializeDomain(row: Domain, sent30d = 0) {
  return {
    id: row.id,
    name: row.name,
    region: row.region,
    status: row.status,
    dkim: row.dkimStatus,
    mailFrom: row.mailFromStatus,
    mailFromDomain: `${row.mailFromSubdomain}.${row.name}`,
    configSet: `openses-${row.accountId.replace(/^acc_/, "")}`,
    dmarc: row.dns?.dmarc === "ok" ? ("ok" as const) : ("missing" as const),
    aliasOf: row.aliasOf,
    inbound: row.inbound,
    inboundSubdomain: row.inboundSubdomain,
    inboundDomain: receivingHost(row),
    tracking: row.tracking,
    fromName: row.fromName,
    createdAt: row.createdAt.toISOString(),
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    sent30d,
    records: dnsRecords(row),
    link: serializeLink(row),
  };
}

export type { IdentityStatus };
