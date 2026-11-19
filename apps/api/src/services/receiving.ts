import { and, awsConnections, domains, eq, ne } from "@openses/db";
import type { Domain } from "@openses/db";
import { deleteDomainReceiptRule, ensureInboundBucket, ensureReceiptRuleSet, inboundBucketName, putDomainReceiptRule } from "@openses/ses";
import { db } from "@/db";
import { receivingHost } from "@/lib/addresses";
import { ApiError } from "@/lib/errors";
import { clientsFor, connectionOf, readyRegion } from "./aws";

/**
 * Receiving for one domain: a receipt rule in the customer's SES (in the region's active rule set)
 * that stores every message for the receiving host in a bucket they own and notifies the region's
 * topic, which already points at us. The host is the domain or its receiving subdomain; a
 * subdomain is covered by the domain's identity, so nothing new is verified.
 */
export async function enableReceiving(domain: Domain): Promise<Domain> {
  const region = await readyRegion(domain.accountId, domain.region);
  if (!region.topicArn) throw new ApiError(409, "region_not_ready", "the region has no event topic yet");
  const conn = await connectionOf(domain.accountId);
  if (!conn.awsAccountId) throw new ApiError(409, "aws_not_connected", "connect AWS first");
  // The rule is named after the host, so a second OpenSES account on the same AWS account would
  // overwrite the first one's rule and take its mail. Only one account receives for a host.
  const host = receivingHost(domain);
  const others = await db.select({ d: domains }).from(domains).innerJoin(awsConnections, eq(awsConnections.accountId, domains.accountId))
    .where(and(ne(domains.accountId, domain.accountId), eq(domains.inbound, true), eq(domains.region, domain.region), eq(awsConnections.awsAccountId, conn.awsAccountId)));
  if (others.some((o) => receivingHost(o.d) === host)) throw new ApiError(409, "receiving_in_use", `another account on this AWS account already receives mail for ${host}`);
  const { sesClassic, s3 } = await clientsFor(domain.accountId, domain.region);
  const bucket = inboundBucketName(conn.awsAccountId, domain.region);
  await ensureInboundBucket(s3, bucket, conn.awsAccountId, domain.region);
  const ruleSet = await ensureReceiptRuleSet(sesClassic);
  await putDomainReceiptRule(sesClassic, { ruleSet, domain: host, bucket, topicArn: region.topicArn });
  const [row] = await db.update(domains).set({ inbound: true, inboundBucket: bucket }).where(eq(domains.id, domain.id)).returning();
  return row!;
}

/** Removes the receipt rule. The bucket and the messages in it stay with the customer. */
export async function disableReceiving(domain: Domain): Promise<Domain> {
  const { sesClassic } = await clientsFor(domain.accountId, domain.region);
  await deleteDomainReceiptRule(sesClassic, receivingHost(domain));
  const [row] = await db.update(domains).set({ inbound: false }).where(eq(domains.id, domain.id)).returning();
  return row!;
}
