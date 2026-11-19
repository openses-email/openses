import {
  CreateReceiptRuleCommand, CreateReceiptRuleSetCommand, DeleteReceiptRuleCommand, DescribeActiveReceiptRuleSetCommand, DescribeReceiptRuleSetCommand,
  SetActiveReceiptRuleSetCommand, UpdateReceiptRuleCommand, type SESClient,
} from "@aws-sdk/client-ses";
import {
  CreateBucketCommand, GetObjectCommand, HeadBucketCommand, PutBucketPolicyCommand, PutObjectCommand, PutPublicAccessBlockCommand, type S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/** One receipt rule set per account and region holds a rule per receiving domain. */
export const RECEIPT_RULE_SET = "openses";

function errName(err: unknown): string | undefined {
  return typeof err === "object" && err !== null ? (err as { name?: string }).name : undefined;
}

/** Bucket the customer's account keeps inbound mail in. One per region; the name is derived, never stored secretly. */
export function inboundBucketName(awsAccountId: string, region: string): string {
  return `openses-inbound-${awsAccountId}-${region}`;
}

/**
 * Creates the inbound bucket if it is missing, blocks public access and lets SES in this
 * account write to it. Safe to call again.
 */
export async function ensureInboundBucket(s3: S3Client, bucket: string, awsAccountId: string, region: string): Promise<void> {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: bucket }));
  } catch (err) {
    if (errName(err) !== "NotFound" && errName(err) !== "NoSuchBucket") throw err;
    await s3.send(new CreateBucketCommand({ Bucket: bucket, ...(region === "us-east-1" ? {} : { CreateBucketConfiguration: { LocationConstraint: region as never } }) }));
  }
  await s3.send(new PutPublicAccessBlockCommand({ Bucket: bucket, PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true } }));
  await s3.send(new PutBucketPolicyCommand({
    Bucket: bucket,
    Policy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [{
        Sid: "AllowSesPuts",
        Effect: "Allow",
        Principal: { Service: "ses.amazonaws.com" },
        Action: "s3:PutObject",
        Resource: `arn:aws:s3:::${bucket}/*`,
        Condition: { StringEquals: { "aws:SourceAccount": awsAccountId } },
      }],
    }),
  }));
}

/**
 * The receipt rule set to put domain rules in. SES allows one active rule set per region, so
 * when another system (another tool, the console) already has one active, OpenSES adds its rules
 * there instead of taking over. Otherwise the `openses` set is created and activated.
 */
export async function ensureReceiptRuleSet(ses: SESClient): Promise<string> {
  const active = await ses.send(new DescribeActiveReceiptRuleSetCommand({}));
  if (active.Metadata?.Name) return active.Metadata.Name;
  try {
    await ses.send(new CreateReceiptRuleSetCommand({ RuleSetName: RECEIPT_RULE_SET }));
  } catch (err) {
    if (errName(err) !== "AlreadyExistsException") throw err;
  }
  await ses.send(new SetActiveReceiptRuleSetCommand({ RuleSetName: RECEIPT_RULE_SET }));
  return RECEIPT_RULE_SET;
}

export interface DomainReceiptRule { ruleSet: string; domain: string; bucket: string; topicArn: string }

/** Stores every message for `domain` in the bucket and tells the region's topic about it. */
export async function putDomainReceiptRule(ses: SESClient, input: DomainReceiptRule): Promise<void> {
  const Rule = {
    Name: `openses-${input.domain}`,
    Enabled: true,
    Recipients: [input.domain],
    ScanEnabled: true,
    TlsPolicy: "Optional" as const,
    Actions: [{ S3Action: { BucketName: input.bucket, ObjectKeyPrefix: `inbound/${input.domain}/`, TopicArn: input.topicArn } }],
  };
  try {
    // After the existing rules, so another system's rules keep their order and precedence.
    const existing = await ses.send(new DescribeReceiptRuleSetCommand({ RuleSetName: input.ruleSet }));
    const last = existing.Rules?.filter((r) => r.Name !== Rule.Name).at(-1)?.Name;
    await ses.send(new CreateReceiptRuleCommand({ RuleSetName: input.ruleSet, Rule, After: last }));
  } catch (err) {
    if (errName(err) !== "AlreadyExistsException") throw err;
    await ses.send(new UpdateReceiptRuleCommand({ RuleSetName: input.ruleSet, Rule }));
  }
}

/** Removes the domain's rule from the active rule set, if it is there. */
export async function deleteDomainReceiptRule(ses: SESClient, domain: string): Promise<void> {
  const active = await ses.send(new DescribeActiveReceiptRuleSetCommand({}));
  const ruleSet = active.Metadata?.Name;
  if (!ruleSet) return;
  try {
    await ses.send(new DeleteReceiptRuleCommand({ RuleSetName: ruleSet, RuleName: `openses-${domain}` }));
  } catch (err) {
    if (errName(err) !== "RuleDoesNotExistException" && errName(err) !== "RuleSetDoesNotExistException") throw err;
  }
}

export async function getObjectBytes(s3: S3Client, bucket: string, key: string): Promise<Uint8Array> {
  const out = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!out.Body) throw new Error(`empty object ${bucket}/${key}`);
  return out.Body.transformToByteArray();
}

export async function putObject(s3: S3Client, bucket: string, key: string, body: Uint8Array, contentType: string): Promise<void> {
  await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
}

/**
 * A time-limited link to a stored object: the raw message for `email.received` webhooks, or an
 * attachment. With `downloadAs` the browser saves the file under that name instead of showing it.
 */
export function presignObject(s3: S3Client, bucket: string, key: string, expiresInSeconds = 3600, downloadAs?: string): Promise<string> {
  const disposition = downloadAs ? `attachment; filename*=UTF-8''${encodeURIComponent(downloadAs)}` : undefined;
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentDisposition: disposition }), { expiresIn: expiresInSeconds });
}
