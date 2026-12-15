/**
 * Access rules for private inboxes, run against a real Postgres (a throwaway local database).
 *
 *   DATABASE_URL=postgres://openses:openses@localhost:6833/openses_test pnpm --filter @openses/api test
 *
 * The suite migrates the database, seeds one account with an owner, an admin, a member and a
 * mailbox user, a shared inbox and a private one, and calls the app the way the dashboard, the
 * mobile app, the public API and the MCP server do. Nothing here sends email or calls AWS.
 */
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { randomBytes } from "node:crypto";

process.env.NODE_ENV = "test";
process.env.API_URL ??= "http://localhost:6805";
process.env.APP_URL ??= "http://localhost:6804";
process.env.ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
if (!process.env.DATABASE_URL) throw new Error("set DATABASE_URL to a throwaway local database");

const { runMigrations } = await import("@openses/db/migrator");
await runMigrations(process.env.DATABASE_URL, path.resolve(import.meta.dirname, "../../../packages/db/migrations"));

const { db } = await import("@/db");
const schema = await import("@openses/db");
const { createApp } = await import("@/app");
const { createTokenSession } = await import("@/auth/session");
const { generateApiKey } = await import("@/auth/api-key");
const { sha256 } = await import("@/lib/crypto");
const push = await import("@/services/push");

const app = createApp();
const run = randomBytes(4).toString("hex");
const ids = {
  account: `acc_t${run}`, domain: `dom_t${run}`, shared: `ibx_s${run}`, private: `ibx_p${run}`,
  sharedThread: `thr_s${run}`, privateThread: `thr_p${run}`,
};
const people = ["owner", "admin", "member", "mailbox", "assignedAdmin"] as const;
type Who = (typeof people)[number] | "key";
const tokens = {} as Record<Who, string>;
const userIds = {} as Record<(typeof people)[number], string>;

async function call(who: Who, method: string, url: string, body?: unknown) {
  const res = await app.request(url, {
    method,
    headers: { authorization: `Bearer ${tokens[who]}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: unknown = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json: json as any };
}

before(async () => {
  await db.insert(schema.accounts).values({ id: ids.account, name: "Acme", setupCompletedAt: new Date(), modules: { inbox: true, marketing: true, sequences: true } });
  await db.insert(schema.domains).values({ id: ids.domain, accountId: ids.account, name: `acme-${run}.test`, region: "us-east-1" });
  for (const who of people) {
    const id = `usr_${who.slice(0, 4)}${run}`;
    userIds[who] = id;
    await db.insert(schema.users).values({ id, email: `${who}-${run}@acme.test`, name: who });
    const role = who === "assignedAdmin" ? "admin" : who;
    await db.insert(schema.members).values({ accountId: ids.account, userId: id, role });
    tokens[who] = (await createTokenSession(id)).token;
  }
  const key = generateApiKey();
  await db.insert(schema.apiKeys).values({ id: `key_t${run}`, accountId: ids.account, name: "test", prefix: key.prefix, hash: sha256(key.key), access: "full" });
  tokens.key = key.key;

  await db.insert(schema.inboxes).values([
    { id: ids.shared, accountId: ids.account, domainId: ids.domain, localPart: "support", name: "Support" },
    { id: ids.private, accountId: ids.account, domainId: ids.domain, localPart: "jane", name: "Jane", private: true },
  ]);
  await db.insert(schema.inboxMembers).values([
    { inboxId: ids.private, userId: userIds.mailbox, accountId: ids.account },
    { inboxId: ids.private, userId: userIds.assignedAdmin, accountId: ids.account },
  ]);
  await db.insert(schema.threads).values([
    { id: ids.sharedThread, accountId: ids.account, domainId: ids.domain, inboxId: ids.shared, subject: "Refund please", participantEmail: "c@example.com", unread: true, label: "billing" },
    { id: ids.privateThread, accountId: ids.account, domainId: ids.domain, inboxId: ids.private, subject: "Offer letter", participantEmail: "hr@example.com", unread: true, label: "sales" },
  ]);
  await db.insert(schema.messages).values([
    { id: `msg_s${run}`, accountId: ids.account, threadId: ids.sharedThread, direction: "in", from: "c@example.com", to: [`support@acme-${run}.test`], subject: "Refund please", text: "hi" },
    { id: `msg_p${run}`, accountId: ids.account, threadId: ids.privateThread, direction: "in", from: "hr@example.com", to: [`jane@acme-${run}.test`], subject: "Offer letter", text: "private" },
  ]);
  // Sent: Jane started two conversations with no reply yet (the older one sent last), support answered one.
  const ago = (min: number) => new Date(Date.now() - min * 60_000);
  await db.insert(schema.threads).values([
    { id: `thr_c1${run}`, accountId: ids.account, domainId: ids.domain, inboxId: ids.private, subject: "Draft terms", participantEmail: "a@example.com", lastMessageAt: ago(5) },
    { id: `thr_c2${run}`, accountId: ids.account, domainId: ids.domain, inboxId: ids.private, subject: "Intro call", participantEmail: "b@example.com", lastMessageAt: ago(60), archived: true },
  ]);
  await db.insert(schema.messages).values([
    { id: `msg_c1${run}`, accountId: ids.account, threadId: `thr_c1${run}`, direction: "out", from: `jane@acme-${run}.test`, to: ["a@example.com"], subject: "Draft terms", text: "x", occurredAt: ago(30) },
    { id: `msg_c2${run}`, accountId: ids.account, threadId: `thr_c2${run}`, direction: "out", from: `jane@acme-${run}.test`, to: ["b@example.com"], subject: "Intro call", text: "x", occurredAt: ago(10) },
    { id: `msg_so${run}`, accountId: ids.account, threadId: ids.sharedThread, direction: "out", from: `support@acme-${run}.test`, to: ["c@example.com"], subject: "Re: Refund please", text: "done", occurredAt: ago(2) },
  ]);
  // A reply Jane sent: it must stay out of the email log.
  await db.insert(schema.emails).values({ id: `eml_p${run}`, accountId: ids.account, domainId: ids.domain, region: "us-east-1", from: `Jane <jane@acme-${run}.test>`, to: ["hr@example.com"], subject: "Re: Offer letter", status: "delivered", source: "inbox", sourceRef: ids.privateThread });
  await db.insert(schema.emails).values({ id: `eml_s${run}`, accountId: ids.account, domainId: ids.domain, region: "us-east-1", from: `hi@acme-${run}.test`, to: ["c@example.com"], subject: "Receipt", status: "delivered", source: "api" });
});

const subjects = (r: { json: any }) => (r.json.rows as { subject: string }[]).map((t) => t.subject).sort();

describe("mailbox user", () => {
  it("lists only the threads of their inboxes, across domains", async () => {
    const r = await call("mailbox", "GET", "/api/app/threads");
    assert.equal(r.status, 200);
    assert.deepEqual(subjects(r), ["Draft terms", "Offer letter"]);
    const byDomain = await call("mailbox", "GET", `/api/app/threads?domainId=${ids.domain}`);
    assert.deepEqual(subjects(byDomain), ["Draft terms", "Offer letter"]);
  });
  it("search does not reach other inboxes", async () => {
    const r = await call("mailbox", "GET", `/api/app/threads?q=Refund`);
    assert.equal(r.json.total, 0);
  });
  it("lists only their inboxes", async () => {
    const r = await call("mailbox", "GET", `/api/app/inboxes?domainId=${ids.domain}`);
    assert.deepEqual(r.json.map((i: { id: string }) => i.id), [ids.private]);
    const all = await call("mailbox", "GET", "/api/app/inboxes");
    assert.deepEqual(all.json.map((i: { id: string }) => i.id), [ids.private]);
  });
  it("gets labels and triage left out", async () => {
    const r = await call("mailbox", "GET", `/api/app/threads/${ids.privateThread}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.label, undefined);
    assert.equal(r.json.messages.length, 1);
  });
  it("cannot open, change or answer threads of other inboxes", async () => {
    assert.equal((await call("mailbox", "GET", `/api/app/threads/${ids.sharedThread}`)).status, 404);
    assert.equal((await call("mailbox", "PATCH", `/api/app/threads/${ids.sharedThread}`, { archived: true })).status, 404);
    assert.equal((await call("mailbox", "POST", `/api/app/threads/${ids.sharedThread}/reply`, { text: "x" })).status, 404);
    assert.equal((await call("mailbox", "POST", `/api/app/threads/${ids.sharedThread}/block`)).status, 404);
    assert.equal((await call("mailbox", "GET", `/api/app/threads/${ids.sharedThread}/messages/msg_s${run}/attachments/0`)).status, 404);
    assert.equal((await call("mailbox", "POST", "/api/app/ai/draft", { threadId: ids.sharedThread })).status, 404);
    assert.equal((await call("mailbox", "POST", "/api/app/ai/rewrite", { text: "hello", threadId: ids.sharedThread })).status, 404);
  });
  it("composes only from their own inboxes", async () => {
    const other = await call("mailbox", "POST", "/api/app/threads/compose", { inboxId: ids.shared, to: "x@example.com", subject: "hi", text: "hi" });
    assert.equal(other.status, 404);
    const wrongFrom = await call("mailbox", "POST", "/api/app/threads/compose", { inboxId: ids.private, from: `support@acme-${run}.test`, to: "x@example.com", subject: "hi", text: "hi" });
    assert.equal(wrongFrom.status, 400);
  });
  it("cannot use labels but can archive and mark unread", async () => {
    assert.equal((await call("mailbox", "PATCH", `/api/app/threads/${ids.privateThread}`, { label: "sales" })).status, 403);
    const r = await call("mailbox", "PATCH", `/api/app/threads/${ids.privateThread}`, { unread: true });
    assert.equal(r.status, 200);
    assert.equal(r.json.unread, true);
  });
  for (const [method, url] of [
    ["GET", "/api/app/emails?domainId=x"], ["POST", "/api/app/emails"], ["GET", "/api/app/templates?domainId=x"], ["GET", "/api/app/contacts?domainId=x"],
    ["GET", "/api/app/broadcasts?domainId=x"], ["GET", "/api/app/sequences?domainId=x"], ["GET", "/api/app/domains"], ["GET", "/api/app/api-keys"],
    ["GET", "/api/app/members"], ["GET", "/api/app/triage"], ["GET", "/api/app/usage"], ["PATCH", "/api/app/account"], ["GET", "/api/app/stats/x"],
    ["POST", "/api/app/inboxes"], ["PATCH", `/api/app/inboxes/${ids.private}`], ["DELETE", `/api/app/inboxes/${ids.private}`], ["GET", "/api/app/webhooks"],
    ["GET", "/api/app/sender-groups?domainId=x"], ["POST", "/api/app/privacy/forget"], ["GET", "/api/app/export"],
  ] as const) {
    it(`gets 403 on ${method} ${url.split("?")[0]}`, async () => {
      const r = await call("mailbox", method, url, method === "GET" || method === "DELETE" ? undefined : {});
      assert.equal(r.status, 403, `${method} ${url} answered ${r.status}`);
    });
  }
  it("sees only the domains of their inboxes in /auth/me", async () => {
    const r = await call("mailbox", "GET", "/api/app/auth/me");
    assert.equal(r.json.role, "mailbox");
    assert.deepEqual(r.json.domains.map((d: { id: string }) => d.id), [ids.domain]);
  });
});

describe("owner and admins", () => {
  for (const who of ["owner", "admin", "member"] as const) {
    it(`${who} does not see the private inbox's threads, counts or search hits`, async () => {
      const r = await call(who, "GET", `/api/app/threads?domainId=${ids.domain}`);
      assert.deepEqual(subjects(r), ["Refund please"]);
      assert.equal((await call(who, "GET", `/api/app/threads?domainId=${ids.domain}&q=Offer`)).json.total, 0);
      assert.equal((await call(who, "GET", `/api/app/threads/${ids.privateThread}`)).status, 404);
      assert.equal((await call(who, "GET", `/api/app/threads?domainId=${ids.domain}&inboxId=${ids.private}`)).json.total, 0);
      assert.equal((await call(who, "POST", `/api/app/threads/${ids.privateThread}/forward`, { to: "me@example.com" })).status, 404);
      const stats = await call(who, "GET", `/api/app/stats/${ids.domain}`);
      assert.equal(stats.json.unread, 1);
    });
  }
  it("owners see the private inbox to manage it, without being able to read it", async () => {
    const r = await call("owner", "GET", `/api/app/inboxes?domainId=${ids.domain}`);
    const priv = r.json.find((i: { id: string }) => i.id === ids.private);
    assert.equal(priv.canRead, false);
    assert.equal(priv.unread, 0);
    assert.equal(priv.private, true);
    assert.deepEqual(priv.assignees.map((a: { userId: string }) => a.userId).sort(), [userIds.assignedAdmin, userIds.mailbox].sort());
  });
  it("members do not see that the private inbox exists", async () => {
    const r = await call("member", "GET", `/api/app/inboxes?domainId=${ids.domain}`);
    assert.deepEqual(r.json.map((i: { id: string }) => i.id), [ids.shared]);
  });
  it("an admin assigned to the private inbox reads it", async () => {
    const r = await call("assignedAdmin", "GET", `/api/app/threads?domainId=${ids.domain}`);
    assert.deepEqual(subjects(r), ["Draft terms", "Offer letter", "Refund please"]);
    assert.equal((await call("assignedAdmin", "GET", `/api/app/threads/${ids.privateThread}`)).status, 200);
  });
  it("mail sent from the private inbox stays out of the email log", async () => {
    const r = await call("owner", "GET", `/api/app/emails?domainId=${ids.domain}`);
    assert.deepEqual(r.json.rows.map((e: { subject: string }) => e.subject), ["Receipt"]);
    assert.equal((await call("owner", "GET", `/api/app/emails/eml_p${run}`)).status, 404);
  });
  it("the owner cannot send as the private inbox", async () => {
    const r = await call("owner", "POST", "/api/app/emails", { domainId: ids.domain, from: `Jane <jane@acme-${run}.test>`, to: "x@example.com", subject: "hi", text: "hi" });
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, "private_inbox");
    const compose = await call("owner", "POST", "/api/app/threads/compose", { inboxId: ids.private, to: "x@example.com", subject: "hi", text: "hi" });
    assert.equal(compose.status, 404);
  });
  it("only admins assign people and make inboxes private", async () => {
    assert.equal((await call("member", "PUT", `/api/app/inboxes/${ids.shared}/assignees`, { userIds: [userIds.member] })).status, 403);
    assert.equal((await call("member", "PATCH", `/api/app/inboxes/${ids.shared}`, { private: true })).status, 403);
    const r = await call("owner", "PUT", `/api/app/inboxes/${ids.private}/assignees`, { userIds: [userIds.mailbox, userIds.assignedAdmin] });
    assert.equal(r.status, 200);
    assert.equal(r.json.length, 2);
    assert.equal((await call("owner", "PUT", `/api/app/inboxes/${ids.private}/assignees`, { userIds: ["usr_nobody"] })).status, 400);
  });
  it("the mailbox role cannot reach admin routes even though it is not `member`", async () => {
    assert.equal((await call("mailbox", "POST", "/api/app/members/invite", { email: "x@acme.test", role: "admin" })).status, 403);
  });
});

describe("Sent folder", () => {
  it("lists the conversations the person's inboxes wrote in, archived ones too, by the last message sent", async () => {
    const r = await call("mailbox", "GET", "/api/app/threads?sent=true");
    assert.deepEqual(r.json.rows.map((t: { subject: string }) => t.subject), ["Intro call", "Draft terms"]);
  });
  it("follows the same access rule", async () => {
    const owner = await call("owner", "GET", `/api/app/threads?domainId=${ids.domain}&sent=true`);
    assert.deepEqual(owner.json.rows.map((t: { subject: string }) => t.subject), ["Refund please"]);
    const admin = await call("assignedAdmin", "GET", `/api/app/threads?domainId=${ids.domain}&sent=true`);
    assert.deepEqual(admin.json.rows.map((t: { subject: string }) => t.subject), ["Refund please", "Intro call", "Draft terms"]);
  });
  it("counts each folder for the mail menu", async () => {
    const r = await call("mailbox", "GET", "/api/app/threads/counts");
    assert.equal(r.status, 200);
    assert.equal(r.json.sent, 2);
    assert.equal(r.json.archived, 1);
    assert.equal(r.json.unread, (await call("mailbox", "GET", "/api/app/threads?unread=true")).json.total);
    const owner = await call("owner", "GET", `/api/app/threads/counts?domainId=${ids.domain}`);
    assert.equal(owner.json.sent, 1);
  });
});

describe("API keys and MCP", () => {
  it("the public API never lists or opens private inboxes", async () => {
    const inboxes = await call("key", "GET", "/v1/inboxes");
    assert.deepEqual(inboxes.json.data.map((i: { id: string }) => i.id), [ids.shared]);
    const threads = await call("key", "GET", "/v1/threads");
    assert.deepEqual(threads.json.data.map((t: { id: string }) => t.id), [ids.sharedThread]);
    assert.equal((await call("key", "GET", `/v1/threads/${ids.privateThread}`)).status, 404);
    assert.equal((await call("key", "GET", `/v1/threads?inbox=jane@acme-${run}.test`)).status, 400);
    assert.equal((await call("key", "GET", `/v1/emails/eml_p${run}`)).status, 404);
  });
  it("the MCP inbox tools leave private inboxes out", async () => {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${tokens.key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "inbox_threads", arguments: {} } }),
    });
    const text = await res.text();
    assert.match(text, /Refund please/);
    assert.doesNotMatch(text, /Offer letter/);
    const read = await app.request("/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${tokens.key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "inbox_read", arguments: { thread_id: ids.privateThread } } }),
    });
    assert.doesNotMatch(await read.text(), /private/);
  });
});

describe("invitations", () => {
  it("invites a mailbox user with the inbox pre-assigned, and they get only that inbox", async () => {
    const email = `new-${run}@acme.test`;
    assert.equal((await call("owner", "POST", "/api/app/members/invite", { email, role: "mailbox" })).status, 400);
    const r = await call("owner", "POST", "/api/app/members/invite", { email, role: "mailbox", inboxIds: [ids.private] });
    assert.equal(r.status, 201);
    assert.deepEqual(r.json.inboxIds, [ids.private]);
    const token = new URL(r.json.link).searchParams.get("invite")!;
    const info = await app.request(`/api/app/auth/invitation/${token}`);
    assert.equal((await info.json()).role, "mailbox");
    const join = await app.request("/api/app/auth/invitation/accept", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, name: "New", password: "correct horse battery" }) });
    assert.equal(join.status, 201);
    const cookie = join.headers.get("set-cookie")!.split(";")[0]!;
    const threads = await app.request("/api/app/threads", { headers: { cookie } });
    assert.deepEqual((await threads.json()).rows.map((t: { id: string }) => t.id).sort(), [ids.privateThread, `thr_c1${run}`].sort());
    const members = await call("owner", "GET", "/api/app/members");
    const joined = members.json.find((m: { email: string }) => m.email === email);
    assert.equal(joined.role, "mailbox");
    assert.deepEqual(joined.inboxIds, [ids.private]);
  });
});

describe("mobile sign-in", () => {
  it("a bearer session token works, an unknown one does not, and an API key is not a session", async () => {
    assert.equal((await call("mailbox", "GET", "/api/app/auth/me")).status, 200);
    const bad = await app.request("/api/app/threads", { headers: { authorization: "Bearer ses_nope" } });
    assert.equal(bad.status, 401);
    assert.equal((await call("key", "GET", "/api/app/threads")).status, 401);
  });
});

describe("push notifications", () => {
  const tok = (n: number) => `${run}${String(n).padStart(4, "0")}`.padEnd(64, "a");
  const sent: { token: string; title: string; body: string; badge?: number; threadId: string }[] = [];
  before(() => push.setPushTransport(async (d, m) => {
    sent.push({ token: d.token, ...m });
    return d.token === tok(9) ? { ok: false, status: 410, reason: "Unregistered" } : { ok: true, status: 200 };
  }));

  it("registers devices through the app routes, mailbox users included", async () => {
    for (const [who, n] of [["mailbox", 1], ["assignedAdmin", 2], ["owner", 3], ["member", 4]] as const) {
      const r = await call(who, "POST", "/api/app/push/devices", { token: tok(n) });
      assert.equal(r.status, 201, who);
    }
    assert.equal((await call("mailbox", "POST", "/api/app/push/devices", { token: "not-a-token" })).status, 400);
  });

  it("notifies only the people the inbox is assigned to, with sender, subject, thread and badge", async () => {
    sent.length = 0;
    const [inbox] = await db.select().from(schema.inboxes).where(schema.eq(schema.inboxes.id, ids.private));
    const [thread] = await db.select().from(schema.threads).where(schema.eq(schema.threads.id, ids.privateThread));
    const n = await push.notifyReceived(inbox!, { ...thread!, spam: false, archived: false }, { address: "hr@example.com", name: "Partner HR" }, "Offer letter");
    assert.equal(n, 2);
    assert.deepEqual(sent.map((m) => m.token).sort(), [tok(1), tok(2)].sort());
    assert.equal(sent[0]!.title, "Partner HR");
    assert.equal(sent[0]!.body, "Offer letter");
    assert.equal(sent[0]!.threadId, ids.privateThread);
    const unread = (await call("mailbox", "GET", "/api/app/threads/counts")).json.unread;
    assert.equal(sent.find((m) => m.token === tok(1))!.badge, unread);
    assert.deepEqual(push.apnsPayload(sent[0]!).aps.alert, { title: "Partner HR", body: "Offer letter" });
  });

  it("a shared inbox with nobody assigned notifies nobody, owners included", async () => {
    sent.length = 0;
    const [inbox] = await db.select().from(schema.inboxes).where(schema.eq(schema.inboxes.id, ids.shared));
    const [thread] = await db.select().from(schema.threads).where(schema.eq(schema.threads.id, ids.sharedThread));
    assert.equal(await push.notifyReceived(inbox!, thread!, { address: "c@example.com", name: "" }, "Refund"), 0);
    assert.equal(sent.length, 0);
  });

  it("sends nothing for spam, and drops tokens Apple says are gone", async () => {
    sent.length = 0;
    const [inbox] = await db.select().from(schema.inboxes).where(schema.eq(schema.inboxes.id, ids.private));
    const [thread] = await db.select().from(schema.threads).where(schema.eq(schema.threads.id, ids.privateThread));
    assert.equal(await push.notifyReceived(inbox!, { ...thread!, spam: true }, { address: "x@example.com", name: "" }, "Win"), 0);
    await call("mailbox", "POST", "/api/app/push/devices", { token: tok(9) });
    await push.notifyReceived(inbox!, { ...thread!, spam: false, archived: false }, { address: "x@example.com", name: "" }, "Hi");
    const left = await db.select().from(schema.pushDevices).where(schema.eq(schema.pushDevices.token, tok(9)));
    assert.equal(left.length, 0);
  });

  it("removes the device when the app signs out, and on request", async () => {
    assert.equal((await call("assignedAdmin", "DELETE", `/api/app/push/devices/${tok(2)}`)).status, 204);
    assert.equal((await db.select().from(schema.pushDevices).where(schema.eq(schema.pushDevices.token, tok(2)))).length, 0);
    const { token } = await createTokenSession(userIds.member);
    const own = await app.request("/api/app/push/devices", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ token: tok(5) }) });
    assert.equal(own.status, 201);
    const out = await app.request("/api/app/auth/logout", { method: "POST", headers: { authorization: `Bearer ${token}` } });
    assert.equal(out.status, 204);
    assert.equal((await db.select().from(schema.pushDevices).where(schema.eq(schema.pushDevices.token, tok(5)))).length, 0);
  });
});
