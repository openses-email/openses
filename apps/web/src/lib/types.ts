// Domain model of the dashboard. Everything in the top menu hangs off a Domain;
// Connection, Webhook, ApiKey, Member and Account are account-wide.

export type EmailStatus =
  | "scheduled" | "sent" | "delivered" | "opened" | "clicked"
  | "bounced" | "complained" | "rejected" | "delayed" | "failed" | "canceled";

export type EventType =
  | "send" | "delivery" | "open" | "click" | "bounce" | "complaint"
  | "reject" | "delivery_delay" | "rendering_failure" | "subscription" | "received";

export interface EmailEvent { id: string; type: EventType; at: string; detail?: string; automatic?: boolean }

export interface Email {
  id: string;
  domainId: string;
  from: string;
  to: string;
  cc?: string;
  bcc?: string;
  replyTo?: string;
  subject: string;
  attachments: Attachment[];
  status: EmailStatus;
  tag?: string;
  region: string;
  createdAt: string;
  scheduledFor?: string;
  html: string;
  text: string;
  messageId: string;
  apiKey: string;
  source: "api" | "dashboard" | "sequence" | "broadcast" | "inbox";
  sourceRef?: string;
  events: EmailEvent[];
}

export interface Attachment {
  filename: string;
  size: number;
  contentType: string;
  /** Base64 body, present until the email is sent. */
  content?: string;
  /** Download link, for attachments of received messages. */
  url?: string;
  /** Shown inside the HTML body rather than as a file. */
  inline?: boolean;
}

export interface DnsRecord { type: "CNAME" | "MX" | "TXT"; name: string; value: string; status: "ok" | "missing" | "wrong"; purpose: "DKIM" | "MAIL FROM" | "DMARC" | "Receiving" | "Tracking" }

export interface Domain {
  id: string;
  name: string;
  region: string;
  status: "verified" | "pending" | "failed";
  dkim: "verified" | "pending" | "failed";
  mailFrom: "verified" | "pending" | "not_set";
  /** The custom MAIL FROM domain, e.g. send.acme.com. */
  mailFromDomain?: string;
  /** The SES configuration set every send from this domain uses. */
  configSet?: string;
  dmarc: "ok" | "missing";
  /** Set when this domain is an alias of another (main) domain. Aliases share contacts, inboxes, templates and sequences with it. */
  aliasOf: string | null;
  inbound: boolean;
  /** Subdomain that receives mail instead of the domain itself, e.g. "mail". null = the domain. */
  inboundSubdomain: string | null;
  /** The host mail is received on: the domain, or its receiving subdomain. */
  inboundDomain: string;
  tracking: boolean;
  fromName: string;
  createdAt: string;
  lastCheckedAt?: string | null;
  sent30d: number;
  records: DnsRecord[];
  /** Unsubscribe links on the customer's own subdomain, served from their AWS account. */
  link: LinkDomain;
}

export type LinkStatus = "certificate" | "distribution" | "active" | "failed" | "removing";
export interface LinkDomain {
  host: string | null;
  status: LinkStatus | null;
  records: { purpose: "certificate" | "link"; type: "CNAME"; name: string; value: string; auto: boolean; ok: boolean }[];
  error: string | null;
  startedAt: string | null;
}

export interface Inbox {
  id: string;
  domainId: string;
  address: string;
  name: string;
  signature: string;
  /** Default Reply-To for mail sent from this inbox. null = the inbox address itself. */
  replyTo: string | null;
  /** Where mail for this inbox arrives when the domain receives on a subdomain; replies default to it. */
  receivingAddress: string | null;
  /** The same username on each alias domain, created automatically. */
  aliases: { domainId: string; address: string }[];
  notify: boolean;
  /** Read only by the people assigned to it; owners and admins manage it without reading it. */
  private: boolean;
  createdAt: string;
}

/** A person an inbox is assigned to. */
export interface InboxAssignee { userId: string; name: string; email: string; role: Role }
/** An inbox as the Inbox page lists it: `canRead` is false for a private inbox the viewer manages but is not assigned to. */
export type ListedInbox = Inbox & { unread: number; canRead: boolean; assignees?: InboxAssignee[] };
export type Role = "owner" | "admin" | "member" | "mailbox";

export interface ThreadMessage { id: string; from: string; fromName: string; to: string; cc?: string; at: string; text: string; html?: string; direction: "in" | "out"; attachments: Attachment[]; emailId?: string; delivery?: { status: EmailStatus; at: string | null; detail: string | null } }

export interface Thread {
  id: string;
  domainId: string;
  inboxId: string;
  subject: string;
  participants: string[];
  participantEmail: string;
  snippet: string;
  unread: boolean;
  archived: boolean;
  label?: string;
  spam: boolean;
  /** What inbox triage decided about the latest received message, and why. */
  triage?: TriageDecision;
  updatedAt: string;
  messages: ThreadMessage[];
  /** A reply written but not sent. One per thread, shared by everyone who can open it. A list row has only its first words. */
  draft?: ThreadDraft | null;
}

export interface ThreadDraft {
  text: string;
  html?: string;
  /** Who wrote it: a person, or the AI on their behalf. */
  source: "user" | "ai";
  updatedAt: string;
}

export interface Contact {
  id: string;
  domainId: string;
  email: string;
  name: string;
  company?: string;
  plan?: "free" | "pro" | "team";
  country?: string;
  /** Consent is per topic. No topics = receives transactional mail only. Set when they chose "unsubscribe from everything". */
  unsubscribedAt: string | null;
  topics: string[];
  properties: Record<string, string>;
  source: "api" | "import" | "form" | "inbound" | "dashboard";
  createdAt: string;
  lastEmailAt?: string;
  sequences: string[];
}

export type RuleField = "email" | "name" | "company" | "plan" | "country" | "source" | "topic" | "sequence" | "created_at" | "property";
export type RuleOp = "is" | "is_not" | "contains" | "starts_with" | "exists" | "not_exists" | "subscribed" | "unsubscribed" | "in" | "not_in" | "before" | "after";
export interface SegmentRule { id: string; field: RuleField; property?: string; op: RuleOp; value?: string }

export interface Segment {
  id: string;
  domainId: string;
  name: string;
  description?: string;
  rules: SegmentRule[];
  count: number;
  createdAt: string;
  updatedAt: string;
}

export interface Topic {
  id: string;
  domainId: string;
  name: string;
  slug: string;
  description: string;
  visible: boolean;
  defaultOptIn: boolean;
  subscribers: number;
}

export interface UnsubscribeSettings {
  domainId: string;
  listUnsubscribeHeader: boolean;
  pageTitle: string;
  pageText: string;
  logoUrl: string;
  allowTopics: boolean;
  redirectUrl: string;
  footerText: string;
}

/** Overall sending rate, spread round-robin across the chosen sender addresses. */
export type SendingSpeed = "auto" | "warmup" | "steady" | "fast";

export type BroadcastStatus = "draft" | "scheduled" | "sending" | "sent" | "canceled";
export interface Broadcast {
  id: string;
  domainId: string;
  name: string;
  subject: string;
  preheader: string;
  /** Sender addresses (inbox addresses on the domain and its aliases). Recipients are spread round-robin across them. */
  senders: string[];
  speed: SendingSpeed;
  replyTo: string;
  segmentId: string | null;
  topicId: string;
  templateId: string | null;
  html: string;
  status: BroadcastStatus;
  recipients: number;
  /** Emails handed to SES so far; the base for every rate on the broadcast. */
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  unsubscribed: number;
  bounced: number;
  scheduledFor?: string;
  sentAt?: string;
  createdAt: string;
}

export interface BroadcastRecipient { contactId: string; email: string; name: string; sender: string; status: EmailStatus; emailId: string | null }
/** Status filters on a broadcast's recipient list. */
export type RecipientFilter = "scheduled" | "sent" | "delivered" | "opened" | "clicked" | "bounced" | "failed";

export type TriggerType = "api" | "contact_created" | "segment_joined" | "topic_subscribed";
export interface SequenceStep {
  id: string;
  delay: number;
  delayUnit: "minutes" | "hours" | "days";
  subject: string;
  body: string;
  templateId: string | null;
  sent: number;
  opened: number;
  replied: number;
}

export interface Sequence {
  id: string;
  domainId: string;
  name: string;
  status: "active" | "paused" | "draft";
  senders: string[];
  speed: SendingSpeed;
  /** sales = follow-ups are threaded replies to the first email; marketing = each step is a standalone email. */
  mode: "sales" | "marketing";
  triggerType: TriggerType;
  triggerRef: string | null;
  stopOnReply: boolean;
  stopOnUnsubscribe: boolean;
  skipWeekends: boolean;
  /** With a segment trigger: a contact who stops matching the segment is taken out. */
  exitOnLeave: boolean;
  enrolled: number;
  active: number;
  completed: number;
  replied: number;
  /** Finished every step that existed at the time; a step added since has not reached them. */
  waiting: number;
  createdAt: string;
  steps: SequenceStep[];
}

export type AudienceGroup = "eligible" | "unsubscribed" | "suppressed" | "enrolled";
/** Who a sequence with a segment trigger would reach right now. */
export interface SequenceAudience { segment: { id: string; name: string }; matching: number; unsubscribed: number; suppressed: number; enrolled: number; willReceive: number; minutes: number }

export interface Enrollment { contactId: string; name: string; email: string; sender: string; step: number; status: "active" | "completed" | "replied" | "exited"; enrolledAt: string; nextAt?: string }

export interface Template {
  id: string;
  domainId: string;
  name: string;
  subject: string;
  html: string;
  text: string;
  variables: string[];
  createdAt: string;
  updatedAt: string;
}

export interface WebhookDelivery { id: string; event: EventType; at: string; status: number; durationMs: number; attempt: number; emailId: string }
export interface Webhook {
  id: string;
  url: string;
  description: string;
  events: EventType[];
  active: boolean;
  secret: string;
  createdAt: string;
  deliveries: WebhookDelivery[];
}

export type KeyAccess = "full" | "send" | "read";
export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  access: KeyAccess;
  domainId: string | null;
  expiresAt: string | null;
  createdAt: string;
  lastUsedAt?: string;
  requests30d: number;
}

export type TriageAction = "archive" | "spam" | "block";
export interface TriageDecision { action: "keep" | TriageAction; label: string | null; reason: string; by: "ai" | "rule"; model?: string; at: string; failed?: boolean }
/** Inbox triage setup. It runs on the provider key saved for AI writing. */
export interface TriageSettings { enabled: boolean; instructions: string; model: string | null; actions: TriageAction[]; labels: string[]; provider: AiProvider | null; defaultModel: string | null; exampleInstructions: string }
export interface TriagePreview { threadId: string; from: string; fromName: string; subject: string; now: "inbox" | "archived" | "spam"; action: "keep" | TriageAction | null; label: string | null; reason: string; error: string | null }
export interface SenderRule { id: string; pattern: string; kind: "block" | "allow"; source: "manual" | "ai"; reason: string | null; hits: number; lastHitAt: string | null; createdAt: string }

export type AiProvider = "anthropic" | "openai" | "deepseek";
/** AI writing setup. The provider key itself never leaves the API; `keyHint` is its last four characters. */
export interface AiSettings { configured: boolean; enabled: boolean; provider: AiProvider | null; model: string | null; keyHint: string | null }

export interface Member { id: string; name: string; email: string; role: Role; status: "active" | "invited"; joinedAt: string; inboxIds: string[] }

export interface Region {
  id: string;
  label: string;
  enabled: boolean;
  status?: "provisioning" | "ready" | "error" | null;
  error?: string | null;
  sandbox: boolean;
  quotaPerDay: number;
  sentToday: number;
  maxRate: number;
  bounceRate: number;
  complaintRate: number;
  configSet: string;
  topic: string;
  suppressed: number;
}

export interface Connection {
  id: string;
  method: "environment" | "role" | "keys";
  accountId: string;
  roleArn?: string;
  externalId?: string;
  accessKeyId?: string;
  regions: Region[];
  connectedAt: string;
  lastCheckedAt: string;
}

export interface Modules { inbox: boolean; marketing: boolean; sequences: boolean }

export interface Account {
  id: string;
  name: string;
  timezone: string;
  /** Optional layers. Transactional sending is always on. */
  modules: Modules;
  setupCompleted: boolean;
  privacy: { storeBodies: boolean; trackingDefault: boolean; listUnsubscribe: boolean; bodyRetentionDays?: number | null };
}

export interface Usage { emailsThisMonth: number; inboxes: number; contacts: number; members: number }

export interface User { id: string; name: string; email: string; avatarUrl?: string | null; createdAt?: string }

export interface DayStat { day: string; sent: number; delivered: number; opened: number; bounced: number; complained: number }

export interface ActivityItem { id: string; domainId: string; type: EventType | "inbound" | "enrolled" | "broadcast"; at: string; text: string; href?: string }

export interface Suppression { id: string; email: string; reason: "bounce" | "complaint" | "manual"; region: string; at: string; detail?: string; emailId?: string }

export interface ApiRequest { id: string; at: string; method: "GET" | "POST" | "PUT" | "DELETE"; path: string; status: number; keyName: string; durationMs: number; error?: string }

export interface Checklist { domainVerified: boolean; apiKey: boolean; firstEmail: boolean; webhook: boolean; inbox: boolean; dismissed: boolean }

export interface AuditEntry { id: string; at: string; who: string; action: string; target: string; meta: Record<string, unknown>; ip?: string }
