/**
 * OpenSES database schema.
 *
 * Every row belongs to an account. Domains are the working unit of the dashboard;
 * account-level configuration (AWS connection, regions, API keys, webhooks) hangs off
 * the account directly. All ids are prefixed random strings (see `@openses/api` ids).
 */
import { relations, sql } from "drizzle-orm";
import {
  boolean, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex,
} from "drizzle-orm/pg-core";

/** Link domain setup: certificate → distribution → DNS and end-to-end check → active. */
export type LinkStatus = "certificate" | "distribution" | "active" | "failed" | "removing";
export type LinkRecord = { purpose: "certificate" | "link"; type: "CNAME"; name: string; value: string; auto: boolean; ok: boolean };

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
};

// ---------------------------------------------------------------------------
// Identity and access
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  passwordHash: text("password_hash"),
  /** The profile picture from a sign-in provider (Google), shown as the user's avatar; null shows a default one. */
  avatarUrl: text("avatar_url"),
  /** Set when the address was proven or vouched for: an invitation link from the owner, or a sign-in method an extension adds. */
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  ...timestamps,
}, (t) => [uniqueIndex("users_email_idx").on(sql`lower(${t.email})`)]);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("sessions_user_idx").on(t.userId)]);

/** Fixed-window request counters (lib/rate-limit.ts), keyed by what is being limited. Pruned hourly. */
/**
 * Phones that receive push notifications for a user's inboxes (the iOS app). `token` is the APNs
 * device token; `sessionId` is the app session that registered it, so signing out removes it.
 */
export const pushDevices = pgTable("push_devices", {
  token: text("token").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  sessionId: text("session_id").references(() => sessions.id, { onDelete: "cascade" }),
  platform: text("platform").$type<"ios">().notNull().default("ios"),
  /** APNs environment the token belongs to: development builds and TestFlight/App Store differ. */
  sandbox: boolean("sandbox").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("push_devices_user_idx").on(t.userId)]);

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull().default(0),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull().defaultNow(),
});

/** External identities linked to a user, for sign-in methods an extension adds. */
export const userIdentities = pgTable("user_identities", {
  provider: text("provider").notNull(),
  subject: text("subject").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.provider, t.subject] }), index("user_identities_user_idx").on(t.userId)]);

export type Modules = { inbox: boolean; marketing: boolean; sequences: boolean };
/** `bodyRetentionDays` null keeps bodies forever; otherwise html and text are cleared after that many days. */
export type Privacy = { storeBodies: boolean; trackingDefault: boolean; listUnsubscribe: boolean; bodyRetentionDays?: number | null };

export const accounts = pgTable("accounts", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("UTC"),
  modules: jsonb("modules").$type<Modules>().notNull().default({ inbox: false, marketing: false, sequences: false }),
  privacy: jsonb("privacy").$type<Privacy>().notNull().default({ storeBodies: true, trackingDefault: false, listUnsubscribe: true, bodyRetentionDays: 30 }),
  setupCompletedAt: timestamp("setup_completed_at", { withTimezone: true }),
  ...timestamps,
});

/** Who changed what in the dashboard. Pruned by maintenance after 90 days. */
export const auditLog = pgTable("audit_log", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  userId: text("user_id"),
  userEmail: text("user_email").notNull().default(""),
  /** dotted verb, e.g. `api_key.created`, `domain.removed`, `account.exported`. */
  action: text("action").notNull(),
  /** Id or name of the thing changed. */
  target: text("target").notNull().default(""),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  ip: text("ip"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("audit_log_account_idx").on(t.accountId, t.createdAt)]);

/**
 * `mailbox`: a person with private inboxes only (an employee's own address). They see the
 * inboxes assigned to them in `inbox_members` and nothing else of the account.
 */
export const memberRoleEnum = pgEnum("member_role", ["owner", "admin", "member", "mailbox"]);

export const members = pgTable("members", {
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: memberRoleEnum("role").notNull().default("member"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.accountId, t.userId] })]);

/**
 * A pending invitation to join an account. Accepted by signing in with the invited address:
 * a new user joins instead of getting an account of their own, and an existing user whose own
 * account is still empty moves over. Users belong to one account in v1.
 */
export const invitations = pgTable("invitations", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: memberRoleEnum("role").notNull().default("member"),
  invitedBy: text("invited_by").references(() => users.id, { onDelete: "set null" }),
  /** SHA-256 of the secret in the invitation link; whoever opens the link may join. */
  tokenHash: text("token_hash"),
  /** Inboxes the person is given when they join, for the `mailbox` role. */
  inboxIds: jsonb("inbox_ids").$type<string[]>().notNull().default([]),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("invitations_account_email_idx").on(t.accountId, t.email), index("invitations_email_idx").on(t.email)]);

// ---------------------------------------------------------------------------
// AWS connection and regions
// ---------------------------------------------------------------------------

/**
 * How OpenSES obtains AWS credentials for this account.
 * - environment: the credentials of the process (Lambda execution role, or the AWS CLI profile in development).
 * - role: sts:AssumeRole into another AWS account with an External ID.
 * - keys: an IAM access key pair, stored encrypted.
 */
export const awsMethodEnum = pgEnum("aws_method", ["environment", "role", "keys"]);

export const awsConnections = pgTable("aws_connections", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  method: awsMethodEnum("method").notNull(),
  awsAccountId: text("aws_account_id"),
  roleArn: text("role_arn"),
  externalId: text("external_id"),
  accessKeyId: text("access_key_id"),
  /** AES-256-GCM sealed secret access key. Never returned by the API. */
  secretAccessKeyEnc: text("secret_access_key_enc"),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  ...timestamps,
}, (t) => [uniqueIndex("aws_connections_account_idx").on(t.accountId)]);

export const aiProviderEnum = pgEnum("ai_provider", ["anthropic", "openai", "deepseek"]);

/**
 * AI writing help for the inbox, on the account's own provider key. Drafts and rewrites go
 * straight from this API to that provider; nothing is sent anywhere else.
 */
export const aiSettings = pgTable("ai_settings", {
  accountId: text("account_id").primaryKey().references(() => accounts.id, { onDelete: "cascade" }),
  provider: aiProviderEnum("provider").notNull(),
  model: text("model").notNull(),
  /** AES-256-GCM sealed provider API key. Never returned by the API. */
  apiKeyEnc: text("api_key_enc").notNull(),
  /** Last four characters of the key, so people can tell which one is saved. */
  keyHint: text("key_hint").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  ...timestamps,
});

export const regionStatusEnum = pgEnum("region_status", ["provisioning", "ready", "error"]);

export type RegionHealth = {
  sandbox: boolean;
  sendingEnabled: boolean;
  quotaPerDay: number;
  sentLast24h: number;
  maxSendRate: number;
  bounceRate: number | null;
  complaintRate: number | null;
  checkedAt: string;
};

/** An enabled SES region: one configuration set and one SNS topic that delivers events to OpenSES. */
export const awsRegions = pgTable("aws_regions", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  region: text("region").notNull(),
  status: regionStatusEnum("status").notNull().default("provisioning"),
  configurationSet: text("configuration_set").notNull(),
  topicArn: text("topic_arn"),
  subscriptionArn: text("subscription_arn"),
  /** Secret path segment of the SNS HTTPS endpoint for this region. */
  ingestToken: text("ingest_token").notNull(),
  health: jsonb("health").$type<RegionHealth>(),
  error: text("error"),
  ...timestamps,
}, (t) => [uniqueIndex("aws_regions_account_region_idx").on(t.accountId, t.region), uniqueIndex("aws_regions_token_idx").on(t.ingestToken)]);

// ---------------------------------------------------------------------------
// Domains
// ---------------------------------------------------------------------------

export const verificationEnum = pgEnum("verification", ["pending", "verified", "failed"]);
export const mailFromEnum = pgEnum("mail_from_status", ["not_set", "pending", "verified", "failed"]);

export type RecordStatus = "ok" | "missing" | "wrong";
export type DnsCheck = { dkim: RecordStatus; mailFromMx: RecordStatus; mailFromSpf: RecordStatus; dmarc: RecordStatus; receivingMx: RecordStatus; checkedAt: string };

export const domains = pgTable("domains", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  region: text("region").notNull(),
  /** Main domain this one is an alias of. Aliases share inboxes, contacts, templates and sequences with it. */
  aliasOf: text("alias_of"),
  /**
   * DKIM. A domain OpenSES registered has our selector and RSA key pair (BYODKIM), the private
   * key sealed with the app encryption key. A domain adopted from SES keeps whatever DKIM it had:
   * `dkimTokens` holds the Easy DKIM CNAME tokens, or the selector of a key we do not own.
   */
  dkimSelector: text("dkim_selector"),
  dkimPublicKey: text("dkim_public_key"),
  dkimPrivateKeyEnc: text("dkim_private_key_enc"),
  dkimTokens: jsonb("dkim_tokens").$type<string[]>().notNull().default([]),
  mailFromSubdomain: text("mail_from_subdomain").notNull().default("send"),
  status: verificationEnum("status").notNull().default("pending"),
  dkimStatus: verificationEnum("dkim_status").notNull().default("pending"),
  mailFromStatus: mailFromEnum("mail_from_status").notNull().default("pending"),
  dns: jsonb("dns").$type<DnsCheck>(),
  fromName: text("from_name").notNull().default(""),
  tracking: boolean("tracking").notNull().default(false),
  inbound: boolean("inbound").notNull().default(false),
  /** S3 bucket in the customer's account that the receipt rule writes to, while receiving is on. */
  inboundBucket: text("inbound_bucket"),
  /**
   * Label(s) put in front of the name to get the host that receives mail, e.g. `mail` for
   * `mail.example.com`. Null receives on the domain itself. A subdomain leaves the domain's own
   * MX (Google Workspace, Microsoft 365) alone; it needs no SES identity of its own.
   */
  inboundSubdomain: text("inbound_subdomain"),
  /**
   * Link domain: a host on the customer's own domain (e.g. `links.example.com`) that serves this
   * domain's unsubscribe links through a CloudFront distribution in the customer's AWS account,
   * so marketing email never links to the OpenSES host. Null until the customer sets one up.
   */
  linkHost: text("link_host"),
  linkStatus: text("link_status").$type<LinkStatus>(),
  linkCertArn: text("link_cert_arn"),
  linkDistributionId: text("link_distribution_id"),
  linkDistributionHost: text("link_distribution_host"),
  /** DNS records the customer adds (or OpenSES added in Route 53): certificate validation and the CNAME. */
  linkRecords: jsonb("link_records").$type<LinkRecord[]>().notNull().default([]),
  linkError: text("link_error"),
  linkStartedAt: timestamp("link_started_at", { withTimezone: true }),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  ...timestamps,
}, (t) => [uniqueIndex("domains_account_name_region_idx").on(t.accountId, t.name, t.region), index("domains_account_idx").on(t.accountId)]);

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

export const keyAccessEnum = pgEnum("key_access", ["full", "send", "read"]);

export const apiKeys = pgTable("api_keys", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  /** First characters of the key, shown in the dashboard and used to look the key up. */
  prefix: text("prefix").notNull(),
  /** SHA-256 of the full key. The key itself is shown once and never stored. */
  hash: text("hash").notNull(),
  access: keyAccessEnum("access").notNull().default("full"),
  domainId: text("domain_id").references(() => domains.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("api_keys_hash_idx").on(t.hash), index("api_keys_account_idx").on(t.accountId)]);

/** MCP clients that registered themselves (OAuth dynamic client registration). Public clients: PKCE, no secret. */
export const oauthClients = pgTable("oauth_clients", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  redirectUris: jsonb("redirect_uris").$type<string[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** OAuth authorization codes: what the user approved, held for a minute until the client trades it for an API key. */
export const oauthCodes = pgTable("oauth_codes", {
  /** SHA-256 of the code. */
  hash: text("hash").primaryKey(),
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  redirectUri: text("redirect_uri").notNull(),
  codeChallenge: text("code_challenge").notNull(),
  access: keyAccessEnum("access").notNull(),
  domainId: text("domain_id").references(() => domains.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/** Requests per key per UTC day. One row a day per key instead of one per call. */
export const apiKeyUsage = pgTable("api_key_usage", {
  apiKeyId: text("api_key_id").notNull().references(() => apiKeys.id, { onDelete: "cascade" }),
  day: text("day").notNull(),
  requests: integer("requests").notNull().default(0),
  errors: integer("errors").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.apiKeyId, t.day] })]);

/** The last failed calls per key, for debugging integrations. Pruned to a short ring by maintenance. */
export const apiRequestErrors = pgTable("api_request_errors", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  apiKeyId: text("api_key_id").references(() => apiKeys.id, { onDelete: "cascade" }),
  method: text("method").notNull(),
  path: text("path").notNull(),
  status: integer("status").notNull(),
  message: text("message").notNull().default(""),
  durationMs: integer("duration_ms").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("api_request_errors_account_idx").on(t.accountId, t.createdAt)]);

// ---------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------

export const emailStatusEnum = pgEnum("email_status", [
  "scheduled", "sent", "delivered", "opened", "clicked", "bounced", "complained", "rejected", "delayed", "failed", "canceled",
]);
export const emailSourceEnum = pgEnum("email_source", ["api", "dashboard", "sequence", "broadcast", "inbox"]);

export type StoredAttachment = { filename: string; size: number; contentType: string };

export const emails = pgTable("emails", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  domainId: text("domain_id").notNull().references(() => domains.id, { onDelete: "cascade" }),
  region: text("region").notNull(),
  from: text("from").notNull(),
  to: jsonb("to").$type<string[]>().notNull(),
  cc: jsonb("cc").$type<string[]>().notNull().default([]),
  bcc: jsonb("bcc").$type<string[]>().notNull().default([]),
  replyTo: jsonb("reply_to").$type<string[]>().notNull().default([]),
  subject: text("subject").notNull(),
  html: text("html"),
  text: text("text"),
  headers: jsonb("headers").$type<Record<string, string>>().notNull().default({}),
  attachments: jsonb("attachments").$type<StoredAttachment[]>().notNull().default([]),
  tags: jsonb("tags").$type<Record<string, string>>().notNull().default({}),
  status: emailStatusEnum("status").notNull(),
  sesMessageId: text("ses_message_id"),
  apiKeyId: text("api_key_id").references(() => apiKeys.id, { onDelete: "set null" }),
  source: emailSourceEnum("source").notNull(),
  sourceRef: text("source_ref"),
  idempotencyKey: text("idempotency_key"),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  error: text("error"),
  /** SES events in order, appended by the ingest pipeline. Replaces a row-per-event table. */
  timeline: jsonb("timeline").$type<TimelineEntry[]>().notNull().default([]),
  lastEventAt: timestamp("last_event_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("emails_domain_created_idx").on(t.domainId, t.createdAt),
  index("emails_domain_last_event_idx").on(t.domainId, t.lastEventAt),
  uniqueIndex("emails_ses_message_idx").on(t.sesMessageId),
  uniqueIndex("emails_idempotency_idx").on(t.accountId, t.idempotencyKey),
]);

export type EventType =
  | "send" | "delivery" | "open" | "click" | "bounce" | "complaint" | "reject" | "delivery_delay" | "rendering_failure" | "subscription" | "received";

/** One entry of an email's timeline. Kept small on purpose: millions of emails must stay cheap to store. */
/** `automatic` marks an open made by a mail scanner at delivery, which is not the recipient reading it. */
export type TimelineEntry = { type: EventType; at: string; detail?: string; automatic?: boolean };

// ---------------------------------------------------------------------------
// Background jobs (scheduled sends, webhook deliveries, sequence steps)
// ---------------------------------------------------------------------------

export const jobStatusEnum = pgEnum("job_status", ["pending", "running", "done", "failed"]);

export const jobs = pgTable("jobs", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  payload: jsonb("payload").$type<unknown>().notNull(),
  runAt: timestamp("run_at", { withTimezone: true }).notNull(),
  status: jobStatusEnum("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(5),
  lockedAt: timestamp("locked_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("jobs_due_idx").on(t.status, t.runAt)]);

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

/** Reusable subject + body with `{{variables}}`, owned by a main domain. */
export const templates = pgTable("templates", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  domainId: text("domain_id").notNull().references(() => domains.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  subject: text("subject").notNull().default(""),
  html: text("html").notNull().default(""),
  text: text("text").notNull().default(""),
  /** Variable names found in subject and body, kept in sync on save. */
  variables: jsonb("variables").$type<string[]>().notNull().default([]),
  ...timestamps,
}, (t) => [index("templates_domain_idx").on(t.domainId)]);

// ---------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------

/** An HTTPS endpoint that receives signed event payloads. Account-wide; the payload names the domain. */
export const webhooks = pgTable("webhooks", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  description: text("description").notNull().default(""),
  /** Event types (see `eventTypeEnum`) this endpoint wants. */
  events: jsonb("events").$type<string[]>().notNull().default([]),
  active: boolean("active").notNull().default(true),
  /** HMAC-SHA256 signing secret, `whsec_` + 32 random bytes in base64url. Shown in the dashboard. */
  secret: text("secret").notNull(),
  ...timestamps,
}, (t) => [index("webhooks_account_idx").on(t.accountId)]);

/** One attempt to deliver one event to one endpoint. */
export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: text("id").primaryKey(),
  webhookId: text("webhook_id").notNull().references(() => webhooks.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  emailId: text("email_id").references(() => emails.id, { onDelete: "set null" }),
  event: text("event").notNull(),
  payload: jsonb("payload").$type<unknown>().notNull(),
  /** HTTP status of the last attempt, null while pending or when the request failed before a response. */
  status: integer("status"),
  durationMs: integer("duration_ms"),
  attempt: integer("attempt").notNull().default(0),
  error: text("error"),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("webhook_deliveries_webhook_idx").on(t.webhookId, t.createdAt), index("webhook_deliveries_email_idx").on(t.emailId)]);

// ---------------------------------------------------------------------------
// Suppressions
// ---------------------------------------------------------------------------

export const suppressionReasonEnum = pgEnum("suppression_reason", ["bounce", "complaint", "manual"]);

/**
 * Addresses this account must not send to. Mirrors the SES account-level suppression list of
 * every enabled region and is checked before each send.
 */
export const suppressions = pgTable("suppressions", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  reason: suppressionReasonEnum("reason").notNull(),
  /** Region whose event (or whose SES list) added it; manual entries use the region they were pushed to first. */
  region: text("region").notNull(),
  detail: text("detail"),
  emailId: text("email_id").references(() => emails.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("suppressions_account_email_idx").on(t.accountId, t.email)]);

// ---------------------------------------------------------------------------
// Inbox: inboxes, threads, messages
// ---------------------------------------------------------------------------

/** An address on a main domain that receives mail. Mirrored on every alias domain by local part. */
export const inboxes = pgTable("inboxes", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  domainId: text("domain_id").notNull().references(() => domains.id, { onDelete: "cascade" }),
  localPart: text("local_part").notNull(),
  name: text("name").notNull(),
  signature: text("signature").notNull().default(""),
  /** Default Reply-To for mail sent from this inbox; null means the inbox address itself. */
  replyTo: text("reply_to"),
  notify: boolean("notify").notNull().default(false),
  /**
   * A private inbox is read only by the people assigned to it in `inbox_members`, like a
   * personal mailbox. Owners and admins can manage it (assign people, delete it) but not read it.
   */
  private: boolean("private").notNull().default(false),
  ...timestamps,
}, (t) => [uniqueIndex("inboxes_domain_local_idx").on(t.domainId, t.localPart)]);

/** Who an inbox is assigned to. Several people may share one inbox, and a person may have several. */
export const inboxMembers = pgTable("inbox_members", {
  inboxId: text("inbox_id").notNull().references(() => inboxes.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.inboxId, t.userId] }), index("inbox_members_user_idx").on(t.userId)]);

export const threads = pgTable("threads", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  domainId: text("domain_id").notNull().references(() => domains.id, { onDelete: "cascade" }),
  inboxId: text("inbox_id").notNull().references(() => inboxes.id, { onDelete: "cascade" }),
  subject: text("subject").notNull(),
  /** The other party. Threads are one inbox talking to one address. */
  participantEmail: text("participant_email").notNull(),
  participantName: text("participant_name").notNull().default(""),
  snippet: text("snippet").notNull().default(""),
  unread: boolean("unread").notNull().default(false),
  archived: boolean("archived").notNull().default(false),
  label: text("label"),
  /** Junk: out of the inbox and its unread count, kept under Spam. Set by triage or by hand. */
  spam: boolean("spam").notNull().default(false),
  /** The last sorting decision made for this thread, shown so people can see why it moved. */
  triage: jsonb("triage").$type<TriageDecision>(),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
  ...timestamps,
}, (t) => [index("threads_inbox_idx").on(t.inboxId, t.lastMessageAt), index("threads_domain_idx").on(t.domainId)]);

/**
 * A reply that is written but not sent: one per thread, shared by everyone who reaches the thread.
 * It is gone once the reply is sent. `source` says who wrote it last, a person or the assistant.
 */
export const threadDrafts = pgTable("thread_drafts", {
  threadId: text("thread_id").primaryKey().references(() => threads.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  html: text("html"),
  source: text("source").$type<"user" | "ai">().notNull().default("user"),
  /** The person who wrote it last; empty for a draft the assistant or an API key wrote. */
  authorId: text("author_id").references(() => users.id, { onDelete: "set null" }),
  ...timestamps,
}, (t) => [index("thread_drafts_account_idx").on(t.accountId)]);

export type TriageAction = "keep" | "archive" | "spam" | "block";
/** `failed` marks an attempt the model could not finish; `reason` then says why, and the email stays where it was. */
export type TriageDecision = { action: TriageAction; label: string | null; reason: string; by: "ai" | "rule"; model?: string; at: string; failed?: boolean };

/**
 * Inbox triage: a model reads each received email against the account's own instructions and
 * labels it, archives it, marks it spam or blocks its sender. It runs on the provider key saved
 * in `ai_settings`; `actions` lists what it is allowed to do beyond keeping the email.
 */
export const triageSettings = pgTable("triage_settings", {
  accountId: text("account_id").primaryKey().references(() => accounts.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  instructions: text("instructions").notNull().default(""),
  /** Null uses the model chosen for AI writing. */
  model: text("model"),
  actions: jsonb("actions").$type<Exclude<TriageAction, "keep">[]>().notNull().default(["archive", "spam"]),
  labels: jsonb("labels").$type<string[]>().notNull().default(["support", "sales", "billing"]),
  ...timestamps,
});

/**
 * Senders with a fixed outcome. `block`: their mail is not filed at all (the raw message stays in
 * the bucket). `allow`: triage never moves their mail out of the inbox. `pattern` is an address,
 * or `@domain` for everyone at a domain.
 */
export const senderRules = pgTable("sender_rules", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  pattern: text("pattern").notNull(),
  kind: text("kind").$type<"block" | "allow">().notNull(),
  source: text("source").$type<"manual" | "ai">().notNull().default("manual"),
  reason: text("reason"),
  hits: integer("hits").notNull().default(0),
  lastHitAt: timestamp("last_hit_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("sender_rules_account_pattern_idx").on(t.accountId, t.pattern)]);

export const messageDirectionEnum = pgEnum("message_direction", ["in", "out"]);

export type MessageAttachment = {
  filename: string;
  size: number;
  contentType: string;
  /** S3 key in the inbound bucket, where received and sent files are kept. */
  key?: string;
  /** Content-ID of an inline part, so `cid:` references in the HTML can be resolved. */
  cid?: string;
  inline?: boolean;
};

export const messages = pgTable("messages", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  threadId: text("thread_id").notNull().references(() => threads.id, { onDelete: "cascade" }),
  direction: messageDirectionEnum("direction").notNull(),
  from: text("from").notNull(),
  fromName: text("from_name").notNull().default(""),
  to: jsonb("to").$type<string[]>().notNull(),
  cc: jsonb("cc").$type<string[]>().notNull().default([]),
  subject: text("subject").notNull(),
  text: text("text").notNull().default(""),
  html: text("html"),
  /** RFC 5322 Message-ID of this message, used to thread replies. One email to several inboxes is a row in each, with the same value. */
  messageId: text("message_id"),
  inReplyTo: text("in_reply_to"),
  references: jsonb("references").$type<string[]>().notNull().default([]),
  /** The outgoing email row, for messages we sent. */
  emailId: text("email_id").references(() => emails.id, { onDelete: "set null" }),
  /** The customer's bucket: raw MIME (with `s3Key`) for received messages, attachment copies for sent ones. */
  s3Bucket: text("s3_bucket"),
  s3Key: text("s3_key"),
  attachments: jsonb("attachments").$type<MessageAttachment[]>().notNull().default([]),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("messages_thread_idx").on(t.threadId, t.occurredAt), index("messages_message_id_idx").on(t.accountId, t.messageId)]);

// ---------------------------------------------------------------------------
// Contacts, topics, segments, unsubscribe page
// ---------------------------------------------------------------------------

/** A consent category. A contact receives a broadcast only when subscribed to its topic. */
export const topics = pgTable("topics", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  domainId: text("domain_id").notNull().references(() => domains.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  description: text("description").notNull().default(""),
  /** Shown on the hosted preference page. */
  visible: boolean("visible").notNull().default(true),
  /** New contacts are subscribed unless told otherwise. */
  defaultOptIn: boolean("default_opt_in").notNull().default(true),
  ...timestamps,
}, (t) => [uniqueIndex("topics_domain_slug_idx").on(t.domainId, t.slug)]);

export const contactSourceEnum = pgEnum("contact_source", ["api", "import", "form", "inbound", "dashboard"]);

export const contacts = pgTable("contacts", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  domainId: text("domain_id").notNull().references(() => domains.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  name: text("name").notNull().default(""),
  company: text("company").notNull().default(""),
  /** Free-form string properties (plan, country, anything the API sends). Segments can filter on them. */
  properties: jsonb("properties").$type<Record<string, string>>().notNull().default({}),
  /** Topic ids the contact consented to. Empty = transactional mail only. */
  topics: jsonb("topics").$type<string[]>().notNull().default([]),
  /** Set when the contact chose "unsubscribe from everything"; cleared when a topic is added again. */
  unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true }),
  source: contactSourceEnum("source").notNull(),
  lastEmailAt: timestamp("last_email_at", { withTimezone: true }),
  ...timestamps,
}, (t) => [uniqueIndex("contacts_domain_email_idx").on(t.domainId, sql`lower(${t.email})`), index("contacts_domain_created_idx").on(t.domainId, t.createdAt)]);

export type SegmentRule = { id: string; field: string; property?: string; op: string; value?: string };

/** A saved filter over a domain's contacts. All rules must match. */
export const segments = pgTable("segments", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  domainId: text("domain_id").notNull().references(() => domains.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  rules: jsonb("rules").$type<SegmentRule[]>().notNull().default([]),
  ...timestamps,
}, (t) => [index("segments_domain_idx").on(t.domainId)]);

/** The hosted unsubscribe / preference page of one domain. */
export const unsubscribeSettings = pgTable("unsubscribe_settings", {
  domainId: text("domain_id").primaryKey().references(() => domains.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  listUnsubscribeHeader: boolean("list_unsubscribe_header").notNull().default(true),
  pageTitle: text("page_title").notNull().default("Email preferences"),
  pageText: text("page_text").notNull().default("Choose what you want to hear about, or unsubscribe from everything."),
  logoUrl: text("logo_url").notNull().default(""),
  allowTopics: boolean("allow_topics").notNull().default(true),
  redirectUrl: text("redirect_url").notNull().default(""),
  footerText: text("footer_text").notNull().default(""),
  ...timestamps,
});

// ---------------------------------------------------------------------------
// Broadcasts
// ---------------------------------------------------------------------------

export const sendingSpeedEnum = pgEnum("sending_speed", ["auto", "warmup", "steady", "fast"]);
export const broadcastStatusEnum = pgEnum("broadcast_status", ["draft", "scheduled", "sending", "sent", "canceled"]);

export const broadcasts = pgTable("broadcasts", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  domainId: text("domain_id").notNull().references(() => domains.id, { onDelete: "cascade" }),
  name: text("name").notNull().default(""),
  subject: text("subject").notNull().default(""),
  preheader: text("preheader").notNull().default(""),
  /** Sender addresses on the domain or its aliases; recipients are spread round-robin across them. */
  senders: jsonb("senders").$type<string[]>().notNull().default([]),
  speed: sendingSpeedEnum("speed").notNull().default("auto"),
  /** Empty = each sender's inbox reply-to. */
  replyTo: text("reply_to").notNull().default(""),
  segmentId: text("segment_id").references(() => segments.id, { onDelete: "set null" }),
  topicId: text("topic_id").references(() => topics.id, { onDelete: "set null" }),
  templateId: text("template_id").references(() => templates.id, { onDelete: "set null" }),
  html: text("html").notNull().default(""),
  status: broadcastStatusEnum("status").notNull().default("draft"),
  /** Recipient count fixed when the send starts (estimate while a draft). */
  recipients: integer("recipients").notNull().default(0),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  startedAt: timestamp("started_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  ...timestamps,
}, (t) => [index("broadcasts_domain_idx").on(t.domainId, t.createdAt)]);

/** One recipient of one broadcast, with the sender address it was given and the resulting email. */
export const broadcastRecipients = pgTable("broadcast_recipients", {
  id: text("id").primaryKey(),
  broadcastId: text("broadcast_id").notNull().references(() => broadcasts.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  contactId: text("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  sender: text("sender").notNull(),
  emailId: text("email_id").references(() => emails.id, { onDelete: "set null" }),
  /** pending until sent; then mirrors the email's status through the ingest pipeline. */
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("broadcast_recipients_unique_idx").on(t.broadcastId, t.contactId), index("broadcast_recipients_status_idx").on(t.broadcastId, t.status)]);

// ---------------------------------------------------------------------------
// Sequences
// ---------------------------------------------------------------------------

export const sequenceStatusEnum = pgEnum("sequence_status", ["draft", "active", "paused"]);
export const sequenceModeEnum = pgEnum("sequence_mode", ["sales", "marketing"]);
export const triggerTypeEnum = pgEnum("trigger_type", ["api", "contact_created", "segment_joined", "topic_subscribed"]);
export const enrollmentStatusEnum = pgEnum("enrollment_status", ["active", "completed", "replied", "exited"]);

export const sequences = pgTable("sequences", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  domainId: text("domain_id").notNull().references(() => domains.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  status: sequenceStatusEnum("status").notNull().default("draft"),
  senders: jsonb("senders").$type<string[]>().notNull().default([]),
  speed: sendingSpeedEnum("speed").notNull().default("auto"),
  /** sales = follow-ups are replies in the first email's thread; marketing = every step stands alone. */
  mode: sequenceModeEnum("mode").notNull().default("sales"),
  triggerType: triggerTypeEnum("trigger_type").notNull().default("api"),
  /** Segment id or topic id the trigger watches, for segment_joined and topic_subscribed. */
  triggerRef: text("trigger_ref"),
  stopOnReply: boolean("stop_on_reply").notNull().default(true),
  stopOnUnsubscribe: boolean("stop_on_unsubscribe").notNull().default(true),
  skipWeekends: boolean("skip_weekends").notNull().default(false),
  /** With a segment trigger: a contact who no longer matches the segment leaves the sequence. */
  exitOnLeave: boolean("exit_on_leave").notNull().default(false),
  ...timestamps,
}, (t) => [index("sequences_domain_idx").on(t.domainId)]);

export const sequenceSteps = pgTable("sequence_steps", {
  id: text("id").primaryKey(),
  sequenceId: text("sequence_id").notNull().references(() => sequences.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  /** Wait after the previous step (or after enrollment for the first step). */
  delay: integer("delay").notNull().default(1),
  delayUnit: text("delay_unit").notNull().default("days"),
  subject: text("subject").notNull().default(""),
  body: text("body").notNull().default(""),
  templateId: text("template_id").references(() => templates.id, { onDelete: "set null" }),
  ...timestamps,
}, (t) => [index("sequence_steps_sequence_idx").on(t.sequenceId, t.position)]);

/** One contact going through one sequence. */
export const enrollments = pgTable("enrollments", {
  id: text("id").primaryKey(),
  sequenceId: text("sequence_id").notNull().references(() => sequences.id, { onDelete: "cascade" }),
  accountId: text("account_id").notNull().references(() => accounts.id, { onDelete: "cascade" }),
  contactId: text("contact_id").notNull().references(() => contacts.id, { onDelete: "cascade" }),
  /** The sender address this contact always hears from. */
  sender: text("sender").notNull(),
  /** 1-based position of the next step to send; steps.length + 1 once finished. */
  step: integer("step").notNull().default(1),
  status: enrollmentStatusEnum("status").notNull().default("active"),
  /** First email of the sequence, so sales-mode follow-ups thread under it. */
  firstEmailId: text("first_email_id").references(() => emails.id, { onDelete: "set null" }),
  firstMessageId: text("first_message_id"),
  firstSubject: text("first_subject"),
  nextAt: timestamp("next_at", { withTimezone: true }),
  enrolledAt: timestamp("enrolled_at", { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
}, (t) => [uniqueIndex("enrollments_unique_idx").on(t.sequenceId, t.contactId), index("enrollments_contact_idx").on(t.contactId)]);

/** Per-step counters, written by the step runner and the ingest pipeline. */
export const sequenceStepStats = pgTable("sequence_step_stats", {
  stepId: text("step_id").primaryKey().references(() => sequenceSteps.id, { onDelete: "cascade" }),
  sent: integer("sent").notNull().default(0),
  opened: integer("opened").notNull().default(0),
  replied: integer("replied").notNull().default(0),
});

// ---------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------

export const accountsRelations = relations(accounts, ({ many, one }) => ({
  members: many(members),
  domains: many(domains),
  regions: many(awsRegions),
  connection: one(awsConnections, { fields: [accounts.id], references: [awsConnections.accountId] }),
}));
export const membersRelations = relations(members, ({ one }) => ({
  account: one(accounts, { fields: [members.accountId], references: [accounts.id] }),
  user: one(users, { fields: [members.userId], references: [users.id] }),
}));
export const emailsRelations = relations(emails, ({ one }) => ({
  domain: one(domains, { fields: [emails.domainId], references: [domains.id] }),
}));

export type User = typeof users.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type AuditEntry = typeof auditLog.$inferSelect;
export type Member = typeof members.$inferSelect;
export type Invitation = typeof invitations.$inferSelect;
export type AwsConnection = typeof awsConnections.$inferSelect;
export type AwsRegion = typeof awsRegions.$inferSelect;
export type Domain = typeof domains.$inferSelect;
export type ApiKey = typeof apiKeys.$inferSelect;
export type OAuthClient = typeof oauthClients.$inferSelect;
export type AiSettings = typeof aiSettings.$inferSelect;
export type Email = typeof emails.$inferSelect;
export type ApiKeyUsage = typeof apiKeyUsage.$inferSelect;
export type ApiRequestError = typeof apiRequestErrors.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type Template = typeof templates.$inferSelect;
export type Webhook = typeof webhooks.$inferSelect;
export type WebhookDelivery = typeof webhookDeliveries.$inferSelect;
export type Suppression = typeof suppressions.$inferSelect;
export type Inbox = typeof inboxes.$inferSelect;
export type InboxMember = typeof inboxMembers.$inferSelect;
export type PushDevice = typeof pushDevices.$inferSelect;
export type Thread = typeof threads.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type ThreadDraft = typeof threadDrafts.$inferSelect;
export type TriageSettings = typeof triageSettings.$inferSelect;
export type SenderRule = typeof senderRules.$inferSelect;
export type Topic = typeof topics.$inferSelect;
export type Contact = typeof contacts.$inferSelect;
export type Segment = typeof segments.$inferSelect;
export type UnsubscribeSettings = typeof unsubscribeSettings.$inferSelect;
export type Broadcast = typeof broadcasts.$inferSelect;
export type BroadcastRecipient = typeof broadcastRecipients.$inferSelect;
export type Sequence = typeof sequences.$inferSelect;
export type SequenceStep = typeof sequenceSteps.$inferSelect;
export type Enrollment = typeof enrollments.$inferSelect;
