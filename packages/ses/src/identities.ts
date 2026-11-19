import {
  CreateEmailIdentityCommand, DeleteEmailIdentityCommand, GetEmailIdentityCommand, ListEmailIdentitiesCommand,
  PutEmailIdentityDkimSigningAttributesCommand,
  PutEmailIdentityMailFromAttributesCommand, type SESv2Client, type DkimStatus, type MailFromDomainStatus, type IdentityInfo,
} from "@aws-sdk/client-sesv2";
import { pemToBase64 } from "./dkim";

export type Verification = "pending" | "verified" | "failed";
export type MailFromVerification = "not_set" | "pending" | "verified" | "failed";

export interface IdentityStatus {
  exists: boolean;
  verifiedForSending: boolean;
  dkim: Verification;
  /** Whether SES has our key (BYODKIM) or its own (Easy DKIM). */
  dkimOrigin: "external" | "aws" | "none";
  /** Easy DKIM: the three CNAME tokens. BYODKIM: the selector. */
  dkimTokens: string[];
  mailFrom: MailFromVerification;
  mailFromDomain: string | null;
}

export interface CreateDomainIdentityInput {
  domain: string;
  selector: string;
  privateKeyPem: string;
}

function isAlreadyExists(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { name?: string }).name === "AlreadyExistsException";
}

/**
 * Registers a domain in SES signed with our DKIM key. An identity that already exists is
 * switched to our key, so only call this for domains that are new or never verified; a
 * verified identity another system signs with must be adopted as it is.
 */
export async function createDomainIdentity(ses: SESv2Client, input: CreateDomainIdentityInput): Promise<void> {
  const signing = { DomainSigningSelector: input.selector, DomainSigningPrivateKey: pemToBase64(input.privateKeyPem) };
  try {
    await ses.send(new CreateEmailIdentityCommand({ EmailIdentity: input.domain, DkimSigningAttributes: signing }));
  } catch (err) {
    if (!isAlreadyExists(err)) throw err;
    await ses.send(new PutEmailIdentityDkimSigningAttributesCommand({
      EmailIdentity: input.domain, SigningAttributesOrigin: "EXTERNAL", SigningAttributes: signing,
    }));
  }
}

/** Sets the custom MAIL FROM domain unless the identity already has one. */
export async function ensureMailFrom(ses: SESv2Client, domain: string, mailFromDomain: string): Promise<string> {
  const current = await getIdentityStatus(ses, domain);
  if (current.mailFromDomain) return current.mailFromDomain;
  await ses.send(new PutEmailIdentityMailFromAttributesCommand({
    EmailIdentity: domain, MailFromDomain: mailFromDomain, BehaviorOnMxFailure: "USE_DEFAULT_VALUE",
  }));
  return mailFromDomain;
}

function mapDkim(status: DkimStatus | undefined): Verification {
  switch (status) {
    case "SUCCESS": return "verified";
    case "FAILED": return "failed";
    default: return "pending"; // PENDING, TEMPORARY_FAILURE, NOT_STARTED
  }
}

function mapMailFrom(status: MailFromDomainStatus | undefined, domain: string | undefined): MailFromVerification {
  if (!domain) return "not_set";
  switch (status) {
    case "SUCCESS": return "verified";
    case "FAILED": return "failed";
    default: return "pending";
  }
}

/** Reads what SES currently thinks about a domain. */
export async function getIdentityStatus(ses: SESv2Client, domain: string): Promise<IdentityStatus> {
  try {
    const out = await ses.send(new GetEmailIdentityCommand({ EmailIdentity: domain }));
    const origin = out.DkimAttributes?.SigningAttributesOrigin;
    return {
      exists: true,
      verifiedForSending: out.VerifiedForSendingStatus ?? false,
      dkim: mapDkim(out.DkimAttributes?.Status),
      dkimOrigin: origin === "EXTERNAL" ? "external" : origin ? "aws" : "none",
      dkimTokens: out.DkimAttributes?.Tokens ?? [],
      mailFrom: mapMailFrom(out.MailFromAttributes?.MailFromDomainStatus, out.MailFromAttributes?.MailFromDomain),
      mailFromDomain: out.MailFromAttributes?.MailFromDomain ?? null,
    };
  } catch (err) {
    if (typeof err === "object" && err !== null && (err as { name?: string }).name === "NotFoundException") {
      return { exists: false, verifiedForSending: false, dkim: "pending", dkimOrigin: "none", dkimTokens: [], mailFrom: "not_set", mailFromDomain: null };
    }
    throw err;
  }
}

export interface SesIdentity { name: string; type: "domain" | "email"; verified: boolean }

/** All identities in one region, for the import step of setup. */
export async function listIdentities(ses: SESv2Client): Promise<SesIdentity[]> {
  const found: SesIdentity[] = [];
  let next: string | undefined;
  do {
    const out = await ses.send(new ListEmailIdentitiesCommand({ NextToken: next, PageSize: 100 }));
    for (const it of out.EmailIdentities ?? []) found.push(toIdentity(it));
    next = out.NextToken;
  } while (next);
  return found;
}

function toIdentity(it: IdentityInfo): SesIdentity {
  return { name: it.IdentityName ?? "", type: it.IdentityType === "EMAIL_ADDRESS" ? "email" : "domain", verified: it.SendingEnabled ?? false };
}

/** Removes the identity from SES. The domain's DNS records are untouched. */
export async function deleteIdentity(ses: SESv2Client, domain: string): Promise<void> {
  try {
    await ses.send(new DeleteEmailIdentityCommand({ EmailIdentity: domain }));
  } catch (err) {
    if (typeof err === "object" && err !== null && (err as { name?: string }).name === "NotFoundException") return;
    throw err;
  }
}
