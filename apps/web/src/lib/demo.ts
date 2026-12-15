// Demo mode: an account that has not connected Amazon SES yet (no domain) explores the dashboard
// with sample data for "Acme". Reads are answered here, in the browser; anything that would change
// or send something asks the person to go live instead. Account, billing, AWS connection and
// domain setup still reach the API, since those are how they leave demo mode.

import { DEMO_TEMPLATES, filled, filledSubject, tpl } from "@/lib/demo-templates";
const NOW = Date.now();
const ago = (o: { days?: number; hours?: number; minutes?: number }) =>
  new Date(NOW - ((o.days ?? 0) * 86_400 + (o.hours ?? 0) * 3_600 + (o.minutes ?? 0) * 60) * 1000).toISOString();

export const DEMO_DOMAIN_ID = "dom_demo";

const domain = (id: string, name: string, aliasOf: string | null = null) => ({
  id, name, region: "us-east-1", status: "verified", dkim: "verified", mailFrom: "verified", mailFromDomain: `send.${name}`,
  configSet: `openses-${name.replace(/\./g, "-")}`, dmarc: "ok", aliasOf, inbound: true, inboundSubdomain: null, inboundDomain: name,
  records: [
    { type: "CNAME", name: `abc._domainkey.${name}`, value: "abc.dkim.amazonses.com", status: "ok", purpose: "DKIM" },
    { type: "MX", name: `send.${name}`, value: "10 feedback-smtp.us-east-1.amazonses.com", status: "ok", purpose: "MAIL FROM" },
    { type: "TXT", name: `_dmarc.${name}`, value: "v=DMARC1; p=none;", status: "ok", purpose: "DMARC" },
  ],
  sent30d: 18432, link: { status: "none", name: null }, tracking: true, fromName: "Acme", createdAt: ago({ days: 40 }), lastCheckedAt: ago({ hours: 2 }),
});
export const DEMO_DOMAINS = [domain(DEMO_DOMAIN_ID, "acme.com"), domain("dom_demo_alias", "acme.io", DEMO_DOMAIN_ID)];

const FIRST = ["Maya", "Jarrod", "Lena", "Omar", "Priya", "Tom", "Sofia", "Ken", "Ines", "Ravi", "Chloe", "Dan", "Hana", "Luis", "Zoe", "Ben", "Aisha", "Noah", "Eva", "Sam", "Ivy", "Max", "Nora", "Leo", "Mia"];
const LAST = ["Chen", "Patel", "Novak", "Haddad", "Singh", "Baker", "Rossi", "Tanaka", "Silva", "Kumar", "Martin", "Cole", "Kim", "Garcia", "Hart", "Lewis", "Khan", "Berg", "Moreau", "Wright", "Park", "Stone", "Ali", "Fox", "Reyes"];
const CO = ["Lumen", "Northwind", "Brightpath", "Kite", "Parcel", "Orbit", "Fable", "Atlas", "Nimbus", "Harbor"];
const CONTACTS = FIRST.map((f, i) => ({
  id: `con_${i}`, domainId: DEMO_DOMAIN_ID, email: `${f.toLowerCase()}.${LAST[i]!.toLowerCase()}@${CO[i % 10]!.toLowerCase()}.com`, name: `${f} ${LAST[i]}`, company: CO[i % 10],
  plan: ["free", "pro", "team"][i % 3], country: ["US", "DE", "GB", "FR", "IN"][i % 5], unsubscribedAt: i % 9 === 4 ? ago({ days: 3 }) : null,
  topics: ["product-updates", "newsletter"].slice(0, i % 3), properties: { signup: "web" }, source: ["api", "import", "form", "inbound", "dashboard"][i % 5],
  createdAt: ago({ days: i * 2 + 1 }), lastEmailAt: ago({ hours: i * 5 + 1 }), sequences: i % 2 ? ["seq_1"] : [],
}));
const STATUS = ["delivered", "opened", "clicked", "delivered", "opened", "bounced", "sent", "delivered", "complained", "delivered"];
/** Ten emails in the order they repeat: mostly app emails, some automation steps, a few campaign sends. */
const MIX: [string, "api" | "sequence" | "broadcast", string, string | null, string?][] = [
  ["welcome", "api", "hello@acme.com", "onboarding"],
  ["code", "api", "hello@acme.com", "auth"],
  ["receipt", "api", "billing@acme.com", "billing"],
  ["onb-tips", "sequence", "hello@acme.com", "onboarding", "seq_1"],
  ["reset", "api", "support@acme.com", "auth"],
  ["newsletter", "broadcast", "hello@acme.com", null, "bc_4"],
  ["code", "api", "hello@acme.com", "auth"],
  ["trial-ending", "sequence", "hello@acme.com", "billing", "seq_2"],
  ["receipt", "api", "billing@acme.com", "billing"],
  ["bf-last", "broadcast", "hello@acme.com", null, "bc_3"],
];
const CODES = ["482 913", "730 155", "219 604", "915 382", "604 271"];
const EMAILS = Array.from({ length: 30 }, (_, i) => {
  const [key, source, from, tag, ref] = MIX[i % 10]!;
  const t = tpl(key), c = CONTACTS[i % 25]!;
  const vars = { first_name: c.name.split(" ")[0]!, code: CODES[i % 5]!, number: String(1042 + i), days: "3" };
  const html = filled(t, vars);
  return {
    id: `em_${i}`, domainId: DEMO_DOMAIN_ID, from, to: c.email, subject: filledSubject(t, vars), attachments: [], status: STATUS[i % 10], tag, region: "us-east-1",
    createdAt: ago({ minutes: i * 47 + 3 }), html, text: html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
    messageId: `0100018c-demo-${i}`, apiKey: source === "api" ? "Production" : null, source, sourceRef: ref,
    templateId: `tpl_${key}`, events: [{ id: `ev${i}`, type: "send", at: ago({ minutes: i * 47 + 3 }) }],
  };
});
/** A plain, personal note, the kind sales and follow-up steps use. */
const note = (lines: string[]) => lines.map((l) => `<p style="margin:0 0 14px;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:15px;line-height:23px;color:#27272a;">${l}</p>`).join("");
type Step = [number, string, string | null, string?];
const STEPS: Record<number, Step[]> = {
  1: [[1, "3 tricks our best customers use", "onb-tips"], [4, "Did your first report work?", null, note(["Hi {{first_name}},", "Quick check-in: did you manage to share your first report? If anything got in the way, hit reply and tell me what. I read every answer.", "Maya<br>Founder, Acme"])], [10, "How teams like yours use Acme", null, note(["Hi {{first_name}},", "Three teams your size told us what changed after a month with Acme. The short version: fewer status meetings, faster answers.", "Maya"])]],
  2: [[0, "Your Acme trial ends in 3 days", "trial-ending"], [2, "Last day of your trial", null, note(["Hi {{first_name}},", "Your trial ends tonight. Upgrade and everything stays as it is; do nothing and your workspace pauses, nothing is deleted.", "Maya"])]],
  3: [[0, "Quick question about {{company}}", null, note(["Hi {{first_name}},", "Saw that {{company}} joined Acme this week. Would a 15-minute walkthrough for your team help?", "Dan, Acme sales"])], [3, "Re: Quick question about {{company}}", null, note(["Hi {{first_name}}, just floating this back to the top of your inbox. Happy to send a recording instead if that's easier.", "Dan"])], [7, "Re: Quick question about {{company}}", null, note(["Hi {{first_name}}, last nudge from me. If timing's wrong, no worries at all.", "Dan"])]],
  4: [[0, "We saved your workspace", null, note(["Hi {{first_name}},", "It's been a while. Your dashboards are still here, exactly as you left them.", "Maya"])], [5, "What we've shipped since you left", "newsletter"], [12, "Should we close your workspace?", null, note(["Hi {{first_name}}, we'll keep your data unless you tell us otherwise. Want us to close it?", "Maya"])]],
};
const seq = (i: number, name: string, status: string, enrolled: number, active: number, completed: number, replied: number, triggerType: string, mode = "marketing") => ({
  id: `seq_${i}`, domainId: DEMO_DOMAIN_ID, name, status, senders: [mode === "sales" ? "dan@acme.com" : "hello@acme.com"], speed: "auto", mode, triggerType, triggerRef: triggerType === "segment_joined" ? "seg_1" : triggerType === "topic_subscribed" ? "top_2" : null,
  stopOnReply: true, stopOnUnsubscribe: true, skipWeekends: mode === "sales", exitOnLeave: false, enrolled, active, completed, replied, waiting: 0, createdAt: ago({ days: 20 + i * 7 }),
  steps: STEPS[i]!.map(([delay, subject, key, body], k) => ({ id: `st${i}${k}`, delay, delayUnit: "days", subject: key ? tpl(key).subject : subject, body: key ? tpl(key).html : body ?? "", templateId: key ? `tpl_${key}` : null, sent: Math.max(0, enrolled - k * Math.ceil(enrolled / 6)), opened: Math.max(0, Math.floor((enrolled - k * Math.ceil(enrolled / 6)) * 0.52)), replied: Math.floor(replied / (k + 1)) })),
});
const SEQS = [seq(1, "Onboarding", "active", 1248, 312, 902, 34, "contact_created"), seq(2, "Trial ending", "active", 486, 120, 351, 15, "api"), seq(3, "Sales follow-up", "paused", 92, 0, 61, 18, "segment_joined", "sales"), seq(4, "Win-back", "draft", 0, 0, 0, 0, "topic_subscribed")];
const bc = (i: number, key: string, name: string, status: string, recipients: number, sent: number, opened: number, clicked: number, when: number) => {
  const t = tpl(key);
  return {
    id: `bc_${i}`, domainId: DEMO_DOMAIN_ID, name, subject: t.subject.replace("{{first_name}}", "there"), preheader: "", senders: ["hello@acme.com"], speed: "auto", replyTo: "", segmentId: null, topicId: "top_1", templateId: `tpl_${key}`,
    html: t.html, status, recipients, sent, delivered: Math.round(sent * 0.992), opened, clicked, unsubscribed: Math.floor(sent / 260), bounced: Math.floor(sent / 140),
    createdAt: new Date(NOW - (Math.abs(when) + 3) * 86_400_000).toISOString(), sentAt: sent ? new Date(NOW + when * 86_400_000).toISOString() : null,
    scheduledFor: status === "scheduled" ? new Date(NOW + when * 86_400_000).toISOString() : null,
  };
};
const BCS = [
  bc(5, "newsletter", "Year in review", "scheduled", 8902, 0, 0, 0, 6),
  bc(4, "newsletter", "December product update", "sent", 8421, 8421, 4102, 812, -11),
  bc(3, "bf-last", "Black Friday · Last hours", "sent", 8390, 8390, 3920, 1104, -16),
  bc(2, "bf-tomorrow", "Black Friday · Opens to everyone", "sent", 8366, 8366, 3710, 690, -18),
  bc(1, "bf-early", "Black Friday · Early access", "sent", 8310, 8310, 4480, 1320, -24),
  bc(6, "newsletter", "January update", "draft", 0, 0, 0, 0, 30),
];
const TPLS = DEMO_TEMPLATES.map((t, i) => ({ id: `tpl_${t.key}`, domainId: DEMO_DOMAIN_ID, name: t.name, subject: t.subject, html: t.html, text: "", variables: t.variables, createdAt: ago({ days: 40 - i }), updatedAt: ago({ days: i + 1 }) }));
const SEGS = ([["Pro customers", "Plan is Pro", 412], ["Signed up this month", "Created this month", 188], ["Germany", "Country is DE", 96]] as const)
  .map(([name, description, count], i) => ({ id: `seg_${i}`, domainId: DEMO_DOMAIN_ID, name, description, rules: [], count, createdAt: ago({ days: 10 }), updatedAt: ago({ days: i }) }));
const TOPICS = [
  { id: "top_1", domainId: DEMO_DOMAIN_ID, name: "Product updates", slug: "product-updates", description: "", visible: true, defaultOptIn: true, subscribers: 8421 },
  { id: "top_2", domainId: DEMO_DOMAIN_ID, name: "Newsletter", slug: "newsletter", description: "", visible: true, defaultOptIn: false, subscribers: 5210 },
];
const HOOKS = [
  { id: "wh_1", url: "https://api.acme.com/hooks/openses", description: "Production events", events: ["delivery", "bounce", "complaint"], active: true, secret: "whsec_demo", createdAt: ago({ days: 30 }),
    deliveries: Array.from({ length: 8 }, (_, k) => ({ id: `d${k}`, event: "delivery", at: ago({ minutes: k * 9 }), status: k % 7 ? 200 : 500, durationMs: 120 + k, attempt: 1, emailId: "em_1" })) },
];
const SUPP = Array.from({ length: 7 }, (_, i) => ({ id: `sup_${i}`, email: CONTACTS[i * 3]!.email, reason: ["bounce", "complaint", "manual"][i % 3], region: "us-east-1", at: ago({ days: i + 1 }), detail: i % 3 === 0 ? "550 5.1.1 user unknown" : null }));
const KEYS = [
  { id: "key_1", name: "Production", prefix: "os_live_8f2a", access: "full", domainId: null, expiresAt: null, createdAt: ago({ days: 40 }), lastUsedAt: ago({ minutes: 4 }), requests30d: 48210 },
  { id: "key_2", name: "Staging", prefix: "os_live_1c9d", access: "send", domainId: DEMO_DOMAIN_ID, expiresAt: null, createdAt: ago({ days: 20 }), lastUsedAt: ago({ days: 2 }), requests30d: 1204 },
];
const INBOXES = ([["Hello", "hello@acme.com", 2], ["Support", "support@acme.com", 1], ["Billing", "billing@acme.com", 0]] as const).map(([name, address, unread], i) => ({
  id: `ibx${i}`, domainId: DEMO_DOMAIN_ID, name, address, signature: "", replyTo: null, receivingAddress: null, aliases: [], notify: true, private: false, createdAt: ago({ days: 30 }), unread, canRead: true,
}));
const ASKS = ["Could you share a bit more about pricing for teams?", "Is there a way to import our list from Mailchimp?", "We'd love a demo for our marketing team next week.", "The invoice for November is missing our VAT number.", "Can we send from two domains on one account?", "How do I set up the welcome automation?"];
const THREADS = Array.from({ length: 12 }, (_, i) => {
  const c = CONTACTS[i]!; const ask = ASKS[i % ASKS.length]!;
  return {
    id: `thr_${i}`, domainId: DEMO_DOMAIN_ID, inboxId: INBOXES[i % 3]!.id, subject: ["Pricing for teams", "Importing from Mailchimp", "Demo request", "Invoice question", "Two domains?", "Welcome automation"][i % 6],
    participants: [c.name], participantEmail: c.email, snippet: ask, unread: i < 3, archived: false, spam: false, updatedAt: ago({ hours: i * 3 + 1 }),
    messages: [{ id: `m${i}`, direction: "in", from: c.email, fromName: c.name, to: INBOXES[i % 3]!.address, text: `Hi,\n\n${ask}\n\nBest,\n${c.name}`, at: ago({ hours: i * 3 + 1 }), attachments: [] }],
  };
});
const DAYS = Array.from({ length: 30 }, (_, k) => ({ day: new Date(NOW - (29 - k) * 86_400_000).toISOString().slice(0, 10), sent: 400 + k * 23 + ((k * 37) % 120), delivered: 395 + k * 22, opened: 180 + k * 9, bounced: k % 5, complained: 0 }));
const ACTIVITY = Array.from({ length: 10 }, (_, k) => ({ id: `a${k}`, domainId: DEMO_DOMAIN_ID, type: ["delivery", "open", "inbound", "enrolled", "bounce"][k % 5], at: ago({ minutes: k * 13 + 2 }), text: `${EMAILS[k]!.subject} · ${CONTACTS[k]!.email}` }));
const REGION = { id: "us-east-1", label: "US East (N. Virginia)", enabled: true, status: "ready", sandbox: false, quotaPerDay: 50000, sentToday: 1284, maxRate: 14, bounceRate: 0.4, complaintRate: 0.02, configSet: "openses-acme-com", topic: "openses-events", suppressed: 7 };
const STATS = { sent: 18432, sentDelta: 0.124, deliveredRate: 0.991, deliveredDelta: 0.002, openRate: 0.483, openDelta: 0.011, bounceRate: 0.004, bounceDelta: -0.001, complaints: 1, unread: 3 };
const page = <T,>(rows: T[]) => ({ rows: rows.slice(0, 25), total: rows.length, page: 1, pageSize: 25 });
const byId = <T extends { id: string }>(rows: T[], id: string) => rows.find((r) => r.id === id) ?? rows[0];

/** Requests that still reach the API in demo mode: signing in, the account, billing and going live. */
export function passesThrough(method: string, path: string): boolean {
  if (/^\/(auth|account|billing|usage|oauth|connection|regions|members|ai|audit|privacy)(\/|$)/.test(path)) return true;
  if (path === "/domains/ses-identities") return true;
  if (method === "POST" && path === "/domains") return true;
  return false;
}

/** The sample answer to a read in demo mode. */
export function demoRead(path: string, query: Record<string, unknown> = {}): unknown {
  let m: RegExpMatchArray | null;
  if (path === "/usage") return { emailsThisMonth: 1284, inboxes: 3, contacts: 25, members: 1 };
  if (path.startsWith("/stats/")) return STATS;
  if (path.startsWith("/overview/")) return { days: DAYS, activity: ACTIVITY, region: REGION, domain: DEMO_DOMAINS[0] };
  if (path.startsWith("/checklist/")) return { domainVerified: true, apiKey: true, firstEmail: true, webhook: true, inbox: true, dismissed: true };
  if (path === "/domains") return DEMO_DOMAINS;
  if ((m = path.match(/^\/domains\/([^/]+)$/))) return byId(DEMO_DOMAINS, m[1]!);
  if (path === "/emails") { const src = typeof query.source === "string" ? query.source.split(",") : null; const tag = typeof query.tag === "string" ? query.tag : null; return page(EMAILS.filter((e) => (!src || src.includes(e.source)) && (!tag || e.tag === tag) && (typeof query.type !== "string" || e.templateId === query.type))); }
  if (path === "/members/invitation") return { invitation: null };
  if (path === "/emails/types") {
    const app = EMAILS.filter((e) => e.source === "api");
    const keys = [...new Set(app.map((e) => e.templateId))];
    const scale = [2140, 1630, 690, 318, 204, 160];
    return keys.map((k, i) => {
      const group = app.filter((e) => e.templateId === k), t = TPLS.find((x) => x.id === k)!;
      const sent = scale[i] ?? group.length;
      return { key: k, name: t.name, subject: group[0]!.subject, templateId: k, tag: group[0]!.tag, sent, delivered: Math.round(sent * 0.993), opened: Math.round(sent * [0.71, 0.88, 0.64, 0.58][i % 4]!), bounced: Math.round(sent * 0.004), lastSentAt: group[0]!.createdAt };
    }).sort((x, y) => y.sent - x.sent);
  }
  if (path === "/emails/tags") return ["auth", "billing", "onboarding"];
  if ((m = path.match(/^\/emails\/([^/]+)$/))) return byId(EMAILS, m[1]!);
  if (path === "/contacts") return { ...page(CONTACTS), onTopics: 18 };
  if ((m = path.match(/^\/contacts\/([^/]+)\/emails$/))) return EMAILS.filter((e) => e.to === CONTACTS.find((c) => c.id === m![1])?.email);
  if ((m = path.match(/^\/contacts\/([^/]+)$/))) return byId(CONTACTS, m[1]!);
  if (path === "/sequences") return SEQS;
  if ((m = path.match(/^\/sequences\/([^/]+)$/))) return byId(SEQS, m[1]!);
  if ((m = path.match(/^\/broadcasts\/([^/]+)\/recipients$/))) {
    const b = byId(BCS, m[1]!) as { status?: string; sent?: number; opened?: number; clicked?: number } | undefined;
    const sent = b?.status === "draft" ? 0 : CONTACTS.length;
    const statuses = ["opened", "delivered", "clicked", "delivered", "opened", "bounced", "delivered", "opened"] as const;
    const rows = b?.status === "draft" ? [] : CONTACTS.map((c, i) => ({ contactId: c.id, email: c.email, name: c.name, sender: "hello@acme.com",
      status: b?.status === "scheduled" ? "scheduled" : statuses[i % statuses.length]!, emailId: null }));
    const filt = query.status ? rows.filter((r) => r.status === query.status || (query.status === "sent" && r.status !== "scheduled")) : rows;
    const count = (s: string) => rows.filter((r) => r.status === s).length;
    return { rows: filt, total: filt.length, page: 1, pageSize: 25,
      counts: { all: rows.length, scheduled: count("scheduled"), sent: b?.status === "scheduled" ? 0 : sent, delivered: rows.filter((r) => ["delivered", "opened", "clicked"].includes(r.status)).length,
        opened: rows.filter((r) => ["opened", "clicked"].includes(r.status)).length, clicked: count("clicked"), bounced: count("bounced"), failed: 0 } };
  }
  if (path === "/triage/rules") return { rules: [] };
  if (path === "/broadcasts") return BCS;
  if ((m = path.match(/^\/broadcasts\/([^/]+)$/))) return byId(BCS, m[1]!);
  if (path === "/templates") return TPLS;
  if ((m = path.match(/^\/templates\/([^/]+)$/))) return byId(TPLS, m[1]!);
  if (path === "/segments") return SEGS;
  if ((m = path.match(/^\/segments\/([^/]+)$/))) return byId(SEGS, m[1]!);
  if (path === "/topics") return TOPICS;
  if (path === "/webhooks") return HOOKS;
  if ((m = path.match(/^\/webhooks\/([^/]+)$/))) return byId(HOOKS, m[1]!);
  if (path === "/suppressions") return { ...page(SUPP), counts: { bounce: 3, complaint: 2, manual: 2 } };
  if (path === "/api-keys") return KEYS;
  if (path === "/api-keys/requests") return Array.from({ length: 15 }, (_, k) => ({ id: `r${k}`, at: ago({ minutes: k * 3 }), method: k % 2 ? "GET" : "POST", path: k % 2 ? "/v1/contacts" : "/v1/emails", status: k % 9 ? 200 : 422, keyName: "Production", durationMs: 80 + k * 4 }));
  if (path === "/inboxes") return INBOXES;
  if ((m = path.match(/^\/inboxes\/([^/]+)$/))) return byId(INBOXES, m[1]!);
  if (path === "/threads") return page(THREADS);
  if (path === "/threads/counts") return { unread: 3, sent: 40, drafts: 0, archived: 22, spam: 2 };
  if ((m = path.match(/^\/threads\/([^/]+)$/))) return byId(THREADS, m[1]!);
  if (path === "/sender-groups") return { inboxes: INBOXES.map((i) => ({ id: i.id, name: i.name, main: i.address, aliases: [] })), aliasDomains: [], other: [] };
  if ((m = path.match(/^\/sequences\/([^/]+)\/enrollments$/))) return CONTACTS.slice(0, 12).map((c, i) => ({ contactId: c.id, name: c.name, email: c.email, sender: "hello@acme.com", step: i % 3, status: ["active", "completed", "replied"][i % 3], enrolledAt: c.createdAt, nextAt: i % 3 === 0 ? new Date(NOW + (i + 1) * 3_600_000).toISOString() : undefined }));
  if ((m = path.match(/^\/sequences\/([^/]+)\/audience$/))) return { segment: { id: "seg_0", name: "Pro customers" }, matching: 412, unsubscribed: 6, suppressed: 2, enrolled: 312, willReceive: 92, minutes: 4 };
  if ((m = path.match(/^\/sequences\/([^/]+)\/audience\/contacts$/))) return CONTACTS.slice(0, 10).map((c) => ({ id: c.id, email: c.email, name: c.name }));
  if (path.startsWith("/unsubscribe-settings/")) return { domainId: DEMO_DOMAIN_ID, listUnsubscribeHeader: true, pageTitle: "Email preferences", pageText: "Choose which emails you get from Acme.", logoUrl: "", allowTopics: true, redirectUrl: "", footerText: "Acme Inc." };
  if (path === "/triage") return { enabled: false, instructions: "", model: null, actions: [], labels: [], provider: null, defaultModel: null, exampleInstructions: "Archive newsletters and receipts; mark cold sales pitches as spam." };
  if (path === "/from-addresses") return ["hello@acme.com", "support@acme.com", "billing@acme.com"];
  return [];
}

// Whether this session is in demo mode; set from the signed-in session (see lib/api.ts).
let on = false;
export const isDemo = () => on;
export const setDemo = (v: boolean) => { on = v; };
