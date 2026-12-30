// Dashboard API facade. Every function talks to the real server through `http`.
// Functions that belong to a domain take `domainId` first.
import { http, API_BASE, HttpError } from "@/lib/http";
import { DEMO_DOMAINS, setDemo } from "@/lib/demo";
import { featureUsed, identifyUser, journey, markLogin, resetUser, trackOnce } from "@/lib/journey";
import type { BroadcastRecipient, RecipientFilter,
  ApiKey, Attachment, Broadcast, KeyAccess, Modules, Suppression, Checklist, Connection, Contact, Domain, EmailStatus, Inbox, Region, Segment, SegmentRule, Sequence, SequenceAudience, AudienceGroup, SequenceStep, SendingSpeed, Template, Thread, ThreadDraft, Topic, UnsubscribeSettings, Webhook, Email, Enrollment, Account, User, Usage, DayStat, ActivityItem, Member, AiProvider, ListedInbox, InboxAssignee, Role, AiSettings, TriageSettings, TriagePreview, SenderRule, WebhookDelivery, ApiRequest, AuditEntry,
} from "@/lib/types";

export type Me = { user: User; account: Account; role: Role; domains: Domain[] };
/** Roles an admin can give: a mailbox user has only the inboxes assigned to them. */
export type GivenRole = Exclude<Role, "owner">;

/** The last known domain list, for synchronous helpers (the domain switcher reads it). */
export const state: { domains: Domain[]; account: Account | null; user: User | null; role: Role | null } = { domains: [], account: null, user: null, role: null };

/**
 * A mailbox user has their own inboxes and nothing else: the dashboard shows them the Inbox only.
 * Known before any page renders, because the route guard loads the session first.
 */
export const isMailbox = () => state.role === "mailbox";
/** Owners and admins manage the account, private inboxes included. */
export const isAdmin = () => state.role === "owner" || state.role === "admin";

/** The signed-in user's email: the default recipient of test sends. */
export const myEmail = () => state.user?.email ?? "";

function remember(me: Partial<Me>) {
  // No domain yet (Amazon SES not connected): the dashboard runs as a demo with sample data.
  if (me.account && me.role && me.role !== "mailbox") {
    const demo = !!me.account.setupCompleted && (me.domains?.length ?? 0) === 0;
    setDemo(demo);
    if (demo) me.domains = DEMO_DOMAINS as unknown as Me["domains"];
  }
  if (me.domains) state.domains = me.domains;
  if (me.account) state.account = me.account;
  if (me.user) { state.user = me.user; identifyUser(me.user); }
  if (me.role) state.role = me.role;
}

let session: Me | null | undefined;
export const auth = {
  /** Resolves the current session once per page load; route guards await it. */
  check: async (): Promise<Me | null> => {
    if (session !== undefined) return session;
    try { session = await http.get<Me>("/auth/me"); remember(session); } catch { session = null; }
    return session;
  },
  /** Which sign-in methods this instance offers. */
  methods: async () => http.get<{ password: boolean; signup: boolean } & Record<string, boolean>>("/auth/methods"),
  login: async (email: string, password: string) => { await http.post("/auth/login", { email, password }); markLogin("password"); session = undefined; },
  register: async (input: { name: string; email: string; password: string }) => { await http.post("/auth/register", input); session = undefined; },
  /** Who an invitation link is from, before the person joins. */
  invitation: async (token: string) => http.get<{ account: string; email: string; role: GivenRole }>(`/auth/invitation/${encodeURIComponent(token)}`),
  /** Drops the cached session, after a sign-in the page did itself. */
  forget: () => { session = undefined; },
  /** Joins through an invitation link with a name and a new password. */
  join: async (input: { token: string; name: string; password: string }) => { const r = await http.post<{ setupCompleted: boolean }>("/auth/invitation/accept", input); session = undefined; return r; },
  logout: async () => { await http.post("/auth/logout"); session = null; resetUser(); },
};

export type RegionProbe = { id: string; label: string; available: boolean; sandbox: boolean; quotaPerDay: number; identities: number; verifiedIdentities: number; error?: string };

export type ConnectInput = { method: "environment" } | { method: "role"; roleArn: string } | { method: "keys"; accessKeyId: string; secretAccessKey: string };

export interface EmailFilter { q?: string; status?: EmailStatus | "all"; tag?: string; from?: string; days?: number; source?: string; type?: string; page?: number; pageSize?: number }
/** One kind of transactional email (verification code, receipt…) and how it did over 90 days. */
export interface EmailType { key: string; name: string; subject: string; templateId: string | null; tag: string | null; sent: number; delivered: number; opened: number; bounced: number; lastSentAt: string }
export interface ContactFilter { q?: string; subscribed?: "yes" | "no"; topic?: string; segment?: string; source?: string; page?: number }
export type TriageConfig = Pick<TriageSettings, "instructions" | "model" | "actions" | "labels">;
export type ThreadFilter = { inboxId?: string; q?: string; unread?: boolean; archived?: boolean; spam?: boolean; sent?: boolean; drafts?: boolean; page?: number };
export type SendInput = { from: string; to: string; cc?: string; bcc?: string; replyTo?: string; subject: string; html?: string; text?: string; templateId?: string | null; variables?: Record<string, string>; tag?: string; sendAt?: string; attachments?: Attachment[] };

/** Sending speed presets. Rate is for the whole send, spread round-robin across the chosen senders. */
export const SPEEDS: { id: SendingSpeed; label: string; perHour: number | null; hint: string }[] = [
  { id: "steady", label: "Steady · 1,000/hour", perHour: 1_000, hint: "Safe for marketing to a warm list." },
  { id: "auto", label: "Auto", perHour: null, hint: "Fast up to 1,000 recipients, then 2,000 to 4,000 an hour depending on size." },
  { id: "warmup", label: "Warmup · 100/day", perHour: 100 / 24, hint: "New domains and inboxes. Builds reputation slowly." },
  { id: "fast", label: "Fast", perHour: null, hint: "As fast as your SES rate allows (14/s by default)." },
];
export function speedPerHour(speed: SendingSpeed, recipients: number): number | null {
  if (speed === "fast") return null;
  if (speed === "auto") return recipients <= 1_000 ? null : recipients <= 5_000 ? 2_000 : recipients <= 20_000 ? 3_000 : 4_000;
  return SPEEDS.find((x) => x.id === speed)!.perHour;
}
export function sendDuration(speed: SendingSpeed, recipients: number, maxRate = 14): string {
  const perHour = speedPerHour(speed, recipients) ?? maxRate * 2400; // 80% of the SES rate, 50 seconds of each minute
  const hours = recipients / perHour;
  if (hours < 1 / 60) return "under a minute";
  if (hours < 1) return `about ${Math.max(1, Math.round(hours * 60))} minutes`;
  if (hours < 48) return `about ${hours.toFixed(hours < 10 ? 1 : 0)} hours`;
  return `about ${Math.round(hours / 24)} days`;
}

export const api = {
  // ----- account -----
  me: async (): Promise<Me> => { const me = await http.get<Me>("/auth/me"); remember(me); session = me; return me; },
  updateAccount: async (patch: Partial<Pick<Account, "name" | "timezone">> & { modules?: Partial<Modules>; privacy?: Partial<Account["privacy"]>; setupCompleted?: boolean }) => {
    const acc = await http.patch<Account>("/account", patch);
    remember({ account: acc });
    // The route guard reads the cached session, so it must see the new account state (setup done, modules).
    if (session) session = { ...session, account: acc };
    return acc;
  },
  setModules: async (patch: Partial<Modules>) => (await api.updateAccount({ modules: patch })).modules,
  requestProduction: async (region: string, input: { websiteUrl?: string; useCase?: string } = {}) => { await http.post(`/regions/${region}/request-production`, input); },
  /** The AWS connection with every SES region; `connection` is null before AWS is connected. */
  connection: async () => http.get<{ connection: Connection | null; methods: ("environment" | "role" | "keys")[]; environmentAllowed: boolean; regions: Region[]; externalId?: string; cloudFormationUrl?: string | null; templateUrl?: string }>("/connection"),
  connectAws: async (input: ConnectInput) => http.put<Connection>("/connection", input),
  testConnection: async () => http.post<{ awsAccountId: string; arn: string }>("/connection/test"),
  /** What SES looks like in every region with the account's credentials, before enabling any. */
  probeRegions: async () => http.get<RegionProbe[]>("/regions/probe"),
  enableRegion: async (region: string) => http.put<Region>(`/regions/${region}`),
  disableRegion: async (region: string) => http.delete(`/regions/${region}`),
  refreshRegion: async (region: string) => http.post<Region>(`/regions/${region}/refresh`),
  members: async () => http.get<Member[]>("/members"),
  /** An invitation to join someone else's account, waiting for this user's answer. */
  myInvitation: async () => (await http.get<{ invitation: { id: string; account: string; invitedBy: string | null; role: GivenRole } | null }>("/members/invitation"))?.invitation ?? null,
  acceptInvitation: async () => http.post("/members/invitation/accept"),
  declineInvitation: async () => http.post("/members/invitation/decline"),
  /** `link` is the invitation link to pass on; null when the instance delivers invitations itself. */
  invite: async (email: string, role: GivenRole, inboxIds: string[] = []) => http.post<Member & { link: string | null }>("/members/invite", { email, role, inboxIds: role === "mailbox" ? inboxIds : undefined }),
  setMemberRole: async (id: string, role: GivenRole) => http.patch(`/members/${id}`, { role }),
  /** A token for the mobile app, handed over by the /mobile page after a web sign-in. */
  mobileToken: async () => http.post<{ token: string; expiresAt: string }>("/auth/mobile/token"),
  removeMember: async (id: string) => http.delete(`/members/${id}`),
  resendInvite: async (id: string) => http.post<{ link: string | null }>(`/members/${id}/resend`),
  aiSettings: async () => http.get<AiSettings>("/ai"),
  /** The chat models the key can use, asked of the provider. Without `apiKey` the saved key is used. */
  aiModels: async (provider: AiProvider, apiKey?: string) => http.post<{ models: { id: string; name: string }[] }>("/ai/models", { provider, apiKey: apiKey || undefined }),
  saveAiSettings: async (input: { provider: AiProvider; model: string; apiKey?: string; enabled: boolean }) => http.put<AiSettings>("/ai", { ...input, apiKey: input.apiKey || undefined }),
  removeAiSettings: async () => http.delete("/ai"),
  triageSettings: async () => http.get<TriageSettings>("/triage"),
  saveTriageSettings: async (input: TriageConfig & { enabled: boolean }) => http.put<TriageSettings>("/triage", input),
  /** A dry run on recent mail with the form as it stands; nothing moves. */
  triageTest: async (input: TriageConfig) => (await http.post<{ results: TriagePreview[] }>("/triage/test", input)).results,
  /** Sorts one batch of the mail already in the inbox. */
  triageRun: async () => http.post<{ sorted: number; moved: number; failed: number; remaining: number; error: string | null }>("/triage/run"),
  senderRules: async () => (await http.get<{ rules: SenderRule[] }>("/triage/rules")).rules,
  addSenderRule: async (pattern: string, kind: SenderRule["kind"]) => http.post<SenderRule>("/triage/rules", { pattern, kind }),
  removeSenderRule: async (id: string) => http.delete(`/triage/rules/${id}`),
  /** A reply to `threadId`, or a new email from `inboxId`. The hint is optional for replies. */
  aiDraft: async (input: { threadId?: string; inboxId?: string; to?: string; subject?: string; hint?: string }) => http.post<{ text: string; subject?: string }>("/ai/draft", input),
  aiRewrite: async (input: { text: string; instruction?: string; threadId?: string; inboxId?: string }) => http.post<{ text: string }>("/ai/rewrite", input),
  usage: async () => http.get<Usage>("/usage"),

  // ----- data rights -----
  /** Downloads the whole account as JSON (owner only). */
  exportAccount: async () => {
    const res = await fetch(`${API_BASE}/api/app/account/export`, { credentials: "include" });
    if (!res.ok) throw new HttpError(res.status, "export_failed", "export failed");
    const blob = await res.blob();
    const name = res.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "openses-export.json";
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    a.click(); URL.revokeObjectURL(url);
  },
  deleteAccount: async (confirm: string) => { await http.delete("/account", undefined, { confirm }); session = null; },
  forgetAddress: async (email: string) => http.post<{ contacts: number; emails: number; messages: number; threads: number }>("/privacy/forget", { email }),
  auditLog: async () => http.get<AuditEntry[]>("/audit"),

  checklist: async (domainId: string): Promise<Checklist> => {
    const c = await http.get<Checklist>(`/checklist/${domainId}`);
    let dismissed = false; try { dismissed = localStorage.getItem("openses.checklist.dismissed") === "1"; } catch { /* ignore */ }
    return { ...c, dismissed };
  },
  dismissChecklist: async () => { try { localStorage.setItem("openses.checklist.dismissed", "1"); } catch { /* ignore */ } },
  // ----- overview -----
  /** Fingerprints of what changed since last time; see lib/live.ts. */
  pulse: async (domainId?: string) => http.get<Record<string, string>>("/pulse", domainId ? { domainId } : {}),
  overview: async (domainId: string) => http.get<{ days: DayStat[]; activity: ActivityItem[]; region: Region; domain: Domain }>(`/overview/${domainId}`),
  stats: async (domainId: string) => http.get<{ sent: number; sentDelta: number; deliveredRate: number; deliveredDelta: number; openRate: number; openDelta: number; bounceRate: number; bounceDelta: number; complaints: number; unread: number }>(`/stats/${domainId}`),
  // ----- emails -----
  emailTypes: async (domainId: string) => http.get<EmailType[]>("/emails/types", { domainId }),
  emails: async (domainId: string, f: EmailFilter = {}) => http.get<{ rows: Email[]; total: number; page: number; pageSize: number }>("/emails", { domainId, ...f }),
  email: async (id: string) => http.get<Email>(`/emails/${id}`).catch(() => null),
  emailTags: async (domainId: string) => http.get<string[]>("/emails/tags", { domainId }),
  fromAddresses: async (domainId: string) => http.get<string[]>("/from-addresses", { domainId }),
  /** Sender addresses grouped by inbox, for the sending-address selector. */
  senderGroups: async (domainId: string) => http.get<{ inboxes: { id: string; name: string; main: string; aliases: { domainId: string; address: string; domain: string }[] }[]; aliasDomains: { id: string; name: string }[]; other: string[] }>("/sender-groups", { domainId }),
  send: async (_domainId: string, input: SendInput) => http.post<Email>("/emails", input),
  cancelEmail: async (id: string) => http.post<Email>(`/emails/${id}/cancel`),
  /** Sends a copy of a stored email as a new email. Needs the body to have been stored. */
  resendEmail: async (id: string) => {
    const src = await http.get<Email>(`/emails/${id}`);
    return http.post<Email>("/emails", { from: src.from, to: src.to, cc: src.cc, bcc: src.bcc, replyTo: src.replyTo, subject: src.subject, html: src.html || undefined, text: src.text || undefined, tag: src.tag });
  },
  webhookDeliveriesFor: async (emailId: string) => http.get<(WebhookDelivery & { url: string })[]>(`/emails/${emailId}/deliveries`),

  // ----- inbox -----
  /** Without a domain: every inbox the person can read, across domains (a mailbox user's own inboxes). */
  inboxes: async (domainId?: string) => http.get<ListedInbox[]>("/inboxes", domainId ? { domainId } : {}),
  inbox: async (id: string) => http.get<Inbox>(`/inboxes/${id}`).catch(() => null),
  createInbox: async (domainId: string, input: Pick<Inbox, "address" | "name" | "signature" | "notify"> & { replyTo?: string | null; private?: boolean; assignees?: string[] }) => http.post<Inbox>("/inboxes", { domainId, ...input }),
  updateInbox: async (id: string, patch: Partial<Pick<Inbox, "name" | "signature" | "replyTo" | "notify" | "private">>) => http.patch<Inbox>(`/inboxes/${id}`, patch),
  setInboxAssignees: async (id: string, userIds: string[]) => http.put<InboxAssignee[]>(`/inboxes/${id}/assignees`, { userIds }),
  removeInbox: async (id: string) => http.delete(`/inboxes/${id}`),
  threads: async (domainId: string | undefined, f: ThreadFilter = {}) => http.get<{ rows: Thread[]; total: number; page: number; pageSize: number }>("/threads", domainId ? { domainId, ...f } : f),
  /** Threads per folder for the mail menu; `unread` doubles as the Inbox badge. */
  threadCounts: async (domainId: string | undefined, inboxId?: string) => http.get<{ unread: number; sent: number; drafts: number; archived: number; spam: number }>("/threads/counts", { ...(domainId ? { domainId } : {}), inboxId }),
  thread: async (id: string) => http.get<Thread>(`/threads/${id}`).catch(() => null),
  /** `label: null` removes the label. Taking a thread out of spam also allows its sender. */
  updateThread: async (id: string, patch: Partial<Pick<Thread, "unread" | "archived" | "spam">> & { label?: string | null }) => http.patch<Thread>(`/threads/${id}`, patch),
  /** Moves the thread to spam and refuses later mail from its sender; `blocked` is the address. */
  blockSender: async (id: string) => http.post<Thread & { blocked: string | null }>(`/threads/${id}/block`),
  /** Keeps a reply without sending it. Empty text removes the draft. */
  saveDraft: async (id: string, input: { text: string; html?: string }) => (await http.put<{ draft: ThreadDraft | null }>(`/threads/${id}/draft`, input)).draft,
  discardDraft: async (id: string) => { await http.delete(`/threads/${id}/draft`); },
  reply: async (id: string, text: string, opts: { html?: string; attachments?: Attachment[] } = {}) => http.post<Thread>(`/threads/${id}/reply`, { text, ...opts }),
  forwardThread: async (id: string, to: string, note?: string) => http.post<void>(`/threads/${id}/forward`, { to, note: note || undefined }),
  compose: async (inboxId: string, input: { to: string; subject: string; text: string; html?: string; cc?: string; bcc?: string; from?: string; attachments?: Attachment[] }) => http.post<Thread>("/threads/compose", { inboxId, ...input }),

  // ----- contacts & segments -----
  contacts: async (domainId: string, f: ContactFilter = {}) => http.get<{ rows: Contact[]; total: number; onTopics: number; page: number; pageSize: number }>("/contacts", { domainId, ...f }),
  contact: async (id: string) => http.get<Contact>(`/contacts/${id}`).catch(() => null),
  createContact: async (domainId: string, c: { email: string; name: string; company?: string; properties?: Record<string, string>; topics?: string[] }) => http.post<Contact>("/contacts", { domainId, ...c }),
  updateContact: async (id: string, patch: Partial<Pick<Contact, "name" | "company" | "properties" | "topics" | "unsubscribedAt">>) => http.patch<Contact>(`/contacts/${id}`, patch),
  unsubscribeAll: async (id: string) => http.post<Contact>(`/contacts/${id}/unsubscribe`),
  removeContact: async (id: string) => http.delete(`/contacts/${id}`),
  importContacts: async (domainId: string, rows: { email: string; name?: string; company?: string; properties?: Record<string, string> }[], topics: string[], updateExisting = true) => http.post<{ imported: number; updated: number; skipped: number }>("/contacts/import", { domainId, rows, topics, updateExisting }),
  contactEmails: async (contactId: string) => http.get<Email[]>(`/contacts/${contactId}/emails`),

  segments: async (domainId: string) => http.get<Segment[]>("/segments", { domainId }),
  segment: async (id: string) => http.get<Segment>(`/segments/${id}`).catch(() => null),
  previewSegment: async (domainId: string, rules: SegmentRule[]) => (await http.post<{ count: number }>("/segments/preview", { domainId, rules })).count,
  saveSegment: async (domainId: string, input: { id?: string; name: string; description?: string; rules: SegmentRule[] }) => {
    const { id, ...body } = input;
    return id ? http.patch<Segment>(`/segments/${id}`, body) : http.post<Segment>("/segments", { domainId, ...body });
  },
  removeSegment: async (id: string) => http.delete(`/segments/${id}`),
  segmentUsage: async (id: string) => http.get<{ broadcasts: Pick<Broadcast, "id" | "name" | "status">[]; sequences: Pick<Sequence, "id" | "name" | "status">[] }>(`/segments/${id}/usage`),

  // ----- broadcasts, topics, unsubscribe -----
  broadcasts: async (domainId: string) => http.get<Broadcast[]>("/broadcasts", { domainId }),
  broadcast: async (id: string) => http.get<Broadcast>(`/broadcasts/${id}`).catch(() => null),
  broadcastRecipients: async (id: string, f: { q?: string; status?: RecipientFilter; sender?: string; page?: number } = {}) =>
    http.get<{ rows: BroadcastRecipient[]; counts: Record<RecipientFilter | "all", number>; total: number; page: number; pageSize: number }>(`/broadcasts/${id}/recipients`, f),
  saveBroadcast: async (domainId: string, input: Partial<Broadcast> & { id?: string }, action: "draft" | "schedule" | "send") => {
    const { id, name, subject, preheader, senders, speed, replyTo, segmentId, topicId, templateId, html, scheduledFor } = input;
    return http.post<Broadcast>("/broadcasts", { id, domainId, action, name, subject, preheader, senders, speed, replyTo, segmentId, topicId, templateId, html, scheduledFor: scheduledFor ?? null });
  },
  estimateRecipients: async (domainId: string, segmentId: string | null, topicId: string | null) => (await http.post<{ recipients: number }>("/broadcasts/estimate", { domainId, segmentId, topicId })).recipients,
  cancelBroadcast: async (id: string) => { await http.post(`/broadcasts/${id}/cancel`); },
  duplicateBroadcast: async (id: string) => http.post<Broadcast>(`/broadcasts/${id}/duplicate`),
  /** Sends the saved broadcast's content to one address. Unsaved drafts are saved first by the editor. */
  sendBroadcastTest: async (id: string | undefined, to: string) => {
    if (!id) throw new Error("Save the draft first, then send a test.");
    await http.post(`/broadcasts/${id}/test`, { to });
  },

  topics: async (domainId: string) => http.get<Topic[]>("/topics", { domainId }),
  saveTopic: async (domainId: string, input: Partial<Topic> & { id?: string }) => {
    const { id, name, slug, description, visible, defaultOptIn } = input;
    const body = { name, slug, description, visible, defaultOptIn };
    return id ? http.patch<Topic>(`/topics/${id}`, body) : http.post<Topic>("/topics", { domainId, ...body });
  },
  removeTopic: async (id: string) => http.delete(`/topics/${id}`),
  unsubscribeSettings: async (domainId: string) => http.get<UnsubscribeSettings>(`/unsubscribe-settings/${domainId}`),
  saveUnsubscribeSettings: async (domainId: string, patch: Partial<UnsubscribeSettings>) => { const { domainId: _d, ...body } = patch; return http.put<UnsubscribeSettings>(`/unsubscribe-settings/${domainId}`, body); },

  // ----- sequences -----
  sequences: async (domainId: string) => http.get<Sequence[]>("/sequences", { domainId }),
  sequence: async (id: string) => http.get<Sequence>(`/sequences/${id}`).catch(() => null),
  createSequence: async (domainId: string, input: Pick<Sequence, "name" | "senders" | "speed" | "mode" | "triggerType" | "triggerRef" | "stopOnReply" | "stopOnUnsubscribe" | "skipWeekends" | "exitOnLeave">) => http.post<Sequence>("/sequences", { domainId, ...input }),
  updateSequence: async (id: string, patch: Partial<Pick<Sequence, "name" | "senders" | "speed" | "mode" | "triggerType" | "triggerRef" | "stopOnReply" | "stopOnUnsubscribe" | "skipWeekends" | "exitOnLeave" | "status">>) => http.patch<Sequence>(`/sequences/${id}`, patch),
  removeSequence: async (id: string) => http.delete(`/sequences/${id}`),
  saveStep: async (seqId: string, step: Partial<SequenceStep> & { id?: string }) => {
    const { id, delay, delayUnit, subject, body, templateId } = step;
    return http.post<SequenceStep>(`/sequences/${seqId}/steps`, { id, delay, delayUnit, subject, body, templateId });
  },
  removeStep: async (seqId: string, stepId: string) => http.delete(`/sequences/${seqId}/steps/${stepId}`),
  moveStep: async (seqId: string, stepId: string, dir: -1 | 1) => http.post(`/sequences/${seqId}/steps/${stepId}/move`, { dir }),
  enrollments: async (seqId: string) => http.get<Enrollment[]>(`/sequences/${seqId}/enrollments`),
  enroll: async (seqId: string, contactId: string) => { await http.post(`/sequences/${seqId}/enroll`, { contactId }); },
  sequenceAudience: async (seqId: string) => http.get<SequenceAudience>(`/sequences/${seqId}/audience`),
  sequenceAudienceContacts: async (seqId: string, group: AudienceGroup, offset = 0, limit = 50) => http.get<{ id: string; email: string; name: string }[]>(`/sequences/${seqId}/audience/contacts`, { group, limit: String(limit), offset: String(offset) }),
  enrollAudience: async (seqId: string) => http.post<{ enrolled: number; finishesAt: string | null }>(`/sequences/${seqId}/enroll-audience`, {}),
  continueSequence: async (seqId: string) => http.post<{ continued: number }>(`/sequences/${seqId}/continue`, {}),

  // ----- templates -----
  templates: async (domainId: string) => http.get<Template[]>("/templates", { domainId }),
  template: async (id: string) => http.get<Template>(`/templates/${id}`).catch(() => null),
  saveTemplate: async (domainId: string, input: { id?: string; name: string; subject: string; html: string; text: string }) => {
    const { id, ...body } = input;
    return id ? http.patch<Template>(`/templates/${id}`, body) : http.post<Template>("/templates", { domainId, ...body });
  },
  testTemplate: async (domainId: string, input: { from?: string; to: string; subject: string; html: string; text: string; variables: Record<string, string> }) => http.post<Email>("/templates/test", { domainId, ...input }),
  duplicateTemplate: async (id: string) => http.post<Template>(`/templates/${id}/duplicate`),
  removeTemplate: async (id: string) => http.delete(`/templates/${id}`),

  // ----- domains -----
  domains: async () => { const rows = await http.get<Domain[]>("/domains"); remember({ domains: rows }); return rows; },
  domain: async (id: string) => http.get<Domain>(`/domains/${id}`).catch(() => null),
  sesIdentities: async () => http.get<{ name: string; region: string; status: "verified" | "pending"; added: boolean }[]>("/domains/ses-identities"),
  setLinkDomain: async (domainId: string, host: string) => http.put<Domain>(`/domains/${domainId}/link-domain`, { host }),
  checkLinkDomain: async (domainId: string) => http.post<Domain>(`/domains/${domainId}/link-domain/check`),
  removeLinkDomain: async (domainId: string) => http.delete<Domain>(`/domains/${domainId}/link-domain`),
  addDomain: async (name: string, region: string, aliasOf: string | null = null, inboundSubdomain: string | null = null) => {
    const d = await http.post<Domain>("/domains", { name, region, aliasOf, inboundSubdomain });
    state.domains.push(d);
    return d;
  },
  /** Re-reads SES and DNS for the domain. */
  verifyDomain: async (id: string) => http.post<Domain>(`/domains/${id}/check`),
  updateDomain: async (id: string, patch: Partial<Pick<Domain, "fromName" | "tracking" | "inbound" | "inboundSubdomain">>) => http.patch<Domain>(`/domains/${id}`, patch),
  /** The SES identity stays unless `deleteIdentity` is set, since other systems may send from it. */
  removeDomain: async (id: string, opts: { deleteIdentity?: boolean } = {}) => { await http.delete(`/domains/${id}`, { deleteIdentity: opts.deleteIdentity }); state.domains = state.domains.filter((d) => d.id !== id); },
  /** Turn a standalone domain into an alias of another, or detach it. */
  setAliasOf: async (id: string, aliasOf: string | null) => http.patch<Domain>(`/domains/${id}`, { aliasOf }),

  // ----- webhooks -----
  webhooks: async () => http.get<Webhook[]>("/webhooks"),
  webhook: async (id: string) => http.get<Webhook>(`/webhooks/${id}`).catch(() => null),
  saveWebhook: async (input: Partial<Webhook> & { id?: string }) => {
    const { id, url, description, events, active } = input;
    return id ? http.patch<Webhook>(`/webhooks/${id}`, { url, description, events, active }) : http.post<Webhook>("/webhooks", { url, description, events, active });
  },
  rotateWebhookSecret: async (id: string) => (await http.post<{ secret: string }>(`/webhooks/${id}/rotate`)).secret,
  toggleWebhook: async (id: string) => { const w = await http.get<Webhook>(`/webhooks/${id}`); return http.patch<Webhook>(`/webhooks/${id}`, { active: !w.active }); },
  removeWebhook: async (id: string) => http.delete(`/webhooks/${id}`),
  replayDelivery: async (whId: string, deliveryId: string) => http.post<WebhookDelivery>(`/webhooks/${whId}/deliveries/${deliveryId}/replay`),
  testWebhook: async (id: string) => http.post<WebhookDelivery>(`/webhooks/${id}/test`),

  // ----- api keys -----
  apiKeys: async () => http.get<ApiKey[]>("/api-keys"),
  createApiKey: async (input: { name: string; access: KeyAccess; domainId: string | null; expiresAt: string | null }) => {
    const { key: secret, ...key } = await http.post<ApiKey & { key: string }>("/api-keys", input);
    return { key, secret };
  },
  revokeApiKey: async (id: string) => http.delete(`/api-keys/${id}`),
  /** Failed calls, newest first. Successful calls are only counted (see `requests30d`). */
  apiRequests: async (_errorsOnly = false) => http.get<ApiRequest[]>("/api-keys/requests"),

  // ----- suppression list (account-wide, synced with SES) -----
  /** Filtered rows (capped at 500) plus account-wide counts per reason. */
  suppressions: async (f: { q?: string; reason?: Suppression["reason"]; page?: number } = {}) => http.get<{ rows: Suppression[]; counts: Record<Suppression["reason"], number>; total: number; page: number; pageSize: number }>("/suppressions", f),
  addSuppression: async (email: string, detail: string) => http.post<Suppression>("/suppressions", { email, detail }),
  removeSuppression: async (id: string) => http.delete(`/suppressions/${id}`),
  syncSuppressions: async () => http.post<{ pulled: number; pushed: number }>("/suppressions/sync"),
};

// ----- Product analytics: one event per successful key action (fixed tokens only, never the inputs) -----
type Fn = (...args: never[]) => Promise<unknown>;
const ONBOARDING_STEPS: Partial<Record<keyof typeof api, string>> = { connectAws: "aws_connected", enableRegion: "region_enabled", addDomain: "domain_added" };
const FEATURES: Partial<Record<keyof typeof api, string | ((...args: never[]) => string | null)>> = {
  connectAws: "aws_connected", enableRegion: "region_enabled", addDomain: "domain_added", createApiKey: "api_key_created",
  createInbox: "inbox_created", compose: "email_composed", reply: "email_replied", send: "email_sent",
  createContact: "contact_created", importContacts: "contacts_imported", saveSegment: "segment_saved", saveTopic: "topic_saved",
  saveTemplate: "template_saved", testTemplate: "template_test_sent", sendBroadcastTest: "broadcast_test_sent",
  saveBroadcast: ((_d: string, _i: unknown, action: string) => (action === "draft" ? "broadcast_draft_saved" : `broadcast_${action === "send" ? "sent" : "scheduled"}`)) as never,
  createSequence: "sequence_created", enroll: "contact_enrolled",
  updateSequence: ((_id: string, patch: { status?: string }) => (patch?.status === "active" ? "sequence_activated" : null)) as never,
  saveWebhook: "webhook_saved", invite: "member_invited",
};
for (const [name, feature] of Object.entries(FEATURES) as [keyof typeof api, string | ((...a: never[]) => string | null)][]) {
  const original = api[name] as unknown as Fn;
  (api as unknown as Record<string, Fn>)[name] = (async (...args: never[]) => {
    const result = await original(...args);
    const token = typeof feature === "function" ? feature(...args) : feature;
    if (token) featureUsed(token);
    const step = ONBOARDING_STEPS[name];
    if (step && location.pathname === "/setup") journey("track", "onboarding_step_completed", { step });
    return result;
  }) as Fn;
}
{
  const update = api.updateAccount;
  api.updateAccount = (async (patch) => {
    const acc = await update(patch);
    if (patch.setupCompleted && state.user) trackOnce("onboarding_completed", state.user.id);
    return acc;
  }) as typeof api.updateAccount;
}

// Segment rule evaluation against a contact, for live previews in the rule builder. The server
// evaluates the same rules in SQL.
export function matches(c: Contact, rules: SegmentRule[]): boolean {
  return rules.every((r) => {
    const val = (r.field === "property" ? c.properties[r.property ?? ""] : r.field === "created_at" ? c.createdAt.slice(0, 10) : r.field === "topic" || r.field === "sequence" ? undefined : (c as unknown as Record<string, string | undefined>)[r.field])?.toLowerCase();
    const want = (r.value ?? "").toLowerCase();
    const list = want.split(",").map((x) => x.trim()).filter(Boolean);
    switch (r.op) {
      case "is": return val === want;
      case "is_not": return val !== want;
      case "contains": return !!val && val.includes(want);
      case "starts_with": return !!val && val.startsWith(want);
      case "exists": return val !== undefined && val !== "";
      case "not_exists": return val === undefined || val === "";
      case "in": return val !== undefined && list.includes(val);
      case "not_in": return val === undefined || !list.includes(val);
      case "before": return !!val && val < want;
      case "after": return !!val && val > want;
      case "subscribed": return r.field === "topic" ? c.topics.includes(r.value ?? "") : c.sequences.includes(r.value ?? "");
      case "unsubscribed": return r.field === "topic" ? !c.topics.includes(r.value ?? "") : !c.sequences.includes(r.value ?? "");
    }
  });
}

export const RULE_FIELDS: { id: SegmentRule["field"]; label: string; ops: SegmentRule["op"][] }[] = [
  { id: "email", label: "Email", ops: ["contains", "starts_with", "is", "is_not"] },
  { id: "name", label: "Name", ops: ["contains", "is", "exists", "not_exists"] },
  { id: "company", label: "Company", ops: ["is", "is_not", "contains", "exists", "not_exists"] },
  { id: "plan", label: "Plan", ops: ["is", "is_not", "in", "not_in"] },
  { id: "country", label: "Country", ops: ["is", "is_not", "in", "not_in"] },
  { id: "source", label: "Source", ops: ["is", "is_not", "in"] },
  { id: "topic", label: "Topic", ops: ["subscribed", "unsubscribed"] },
  { id: "sequence", label: "Automation", ops: ["subscribed", "unsubscribed"] },
  { id: "created_at", label: "Created", ops: ["after", "before"] },
  { id: "property", label: "Property", ops: ["is", "is_not", "contains", "exists", "not_exists"] },
];
export const OP_LABEL: Record<SegmentRule["op"], string> = { is: "is", is_not: "is not", contains: "contains", starts_with: "starts with", exists: "is set", not_exists: "is not set", subscribed: "subscribed to", unsubscribed: "not subscribed to", in: "is one of", not_in: "is none of", before: "before", after: "after" };

export type Api = typeof api;
export type { Thread };
