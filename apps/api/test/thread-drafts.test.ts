/**
 * A reply kept without sending: one per thread, seen by whoever reaches the thread, gone once the
 * reply is sent. Run against a real Postgres (a throwaway local database):
 *
 *   DATABASE_URL=postgres://openses:openses@localhost:6833/openses_test pnpm --filter @openses/api test
 *
 * Nothing here calls AWS or sends email: the SES client is a stand-in that accepts every message.
 */
import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";

process.env.NODE_ENV = "test";
process.env.API_URL ??= "http://localhost:6805";
process.env.APP_URL ??= "http://localhost:6804";
process.env.ENCRYPTION_KEY ??= randomBytes(32).toString("base64");
process.env.AWS_ACCESS_KEY_ID ??= "test";
process.env.AWS_SECRET_ACCESS_KEY ??= "test";
if (!process.env.DATABASE_URL) throw new Error("set DATABASE_URL to a throwaway local database");

const sesPackage = path.resolve(import.meta.dirname, "../../../packages/ses/package.json");
const { SESv2Client } = createRequire(sesPackage)("@aws-sdk/client-sesv2");
SESv2Client.prototype.send = async () => ({ MessageId: `ses-${randomBytes(6).toString("hex")}` });

const { runMigrations } = await import("@openses/db/migrator");
await runMigrations(process.env.DATABASE_URL, path.resolve(import.meta.dirname, "../../../packages/db/migrations"));

const { db } = await import("@/db");
const schema = await import("@openses/db");
const { eq } = schema;
const threads = await import("@/services/threads");
const { SYSTEM_ACCESS } = await import("@/auth/inbox-access");
type Access = typeof SYSTEM_ACCESS;

const run = randomBytes(4).toString("hex");
const account = `acc_d${run}`;
const domain = `dom_d${run}`;
const inbox = { open: `ibx_o${run}`, closed: `ibx_c${run}` };
const thread = { one: `thr_1${run}`, two: `thr_2${run}`, closed: `thr_c${run}`, spam: `thr_s${run}` };
/** A teammate who is not assigned to the private inbox, and a mailbox user who has the open one only. */
const member: Access = { kind: "member", assigned: [], hidden: [inbox.closed] };
const mailbox: Access = { kind: "mailbox", assigned: [inbox.open], hidden: [] };

before(async () => {
  await db.insert(schema.accounts).values({ id: account, name: "Acme", setupCompletedAt: new Date(), modules: { inbox: true, marketing: true, sequences: true } });
  await db.insert(schema.awsConnections).values({ id: `aws_d${run}`, accountId: account, method: "environment" });
  await db.insert(schema.awsRegions).values({ id: `reg_d${run}`, accountId: account, region: "us-east-1", status: "ready", configurationSet: "openses", ingestToken: `tok_d${run}` });
  await db.insert(schema.domains).values({ id: domain, accountId: account, name: `drafts-${run}.test`, region: "us-east-1", status: "verified" });
  await db.insert(schema.inboxes).values([
    { id: inbox.open, accountId: account, domainId: domain, localPart: "hello", name: "Hello" },
    { id: inbox.closed, accountId: account, domainId: domain, localPart: "boss", name: "Boss", private: true },
  ]);
  const row = (id: string, inboxId: string, more: object = {}) => ({ id, accountId: account, domainId: domain, inboxId, subject: "A question", participantEmail: "pat@customer.test", ...more });
  await db.insert(schema.threads).values([row(thread.one, inbox.open), row(thread.two, inbox.open), row(thread.closed, inbox.closed), row(thread.spam, inbox.open, { spam: true })]);
  await db.insert(schema.messages).values({ id: `msg_d${run}`, accountId: account, threadId: thread.one, direction: "in", from: "pat@customer.test", to: [`hello@drafts-${run}.test`], subject: "A question", text: "Hello?", messageId: `<q-${run}@customer.test>` });
});

describe("a draft reply", () => {
  it("is kept with the thread and comes back with it", async () => {
    await threads.saveDraft(member, account, thread.one, { text: "Hi Pat,", html: "<p>Hi Pat,</p>" });
    const { draft } = await threads.getThread(member, account, thread.one);
    assert.equal(draft?.text, "Hi Pat,");
    assert.equal(draft?.html, "<p>Hi Pat,</p>");
    assert.equal(draft?.source, "user");
  });

  it("is replaced, not added to: a thread has one draft", async () => {
    // An agent does not overwrite what a person is writing unless it is told to.
    await assert.rejects(threads.saveDraft(SYSTEM_ACCESS, account, thread.one, { text: "Hi Pat, yes it does.", source: "ai" }), /already writing/);
    assert.equal((await threads.getThread(member, account, thread.one)).draft?.text, "Hi Pat,");
    await threads.saveDraft(SYSTEM_ACCESS, account, thread.one, { text: "Hi Pat, yes it does.", source: "ai", replace: true });
    // Its own draft it may rewrite freely, and a person may take it over.
    await threads.saveDraft(SYSTEM_ACCESS, account, thread.one, { text: "Hi Pat, yes it does.", source: "ai" });
    const rows = await db.select().from(schema.threadDrafts).where(eq(schema.threadDrafts.threadId, thread.one));
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.text, "Hi Pat, yes it does.");
    assert.equal(rows[0]!.html, null);
    assert.equal(rows[0]!.source, "ai");
  });

  it("is seen by a mailbox user who has the inbox", async () => {
    assert.equal((await threads.getThread(mailbox, account, thread.one)).draft?.text, "Hi Pat, yes it does.");
  });

  it("puts its thread in the drafts folder, and only its thread", async () => {
    const rows = await threads.listThreads(member, account, domain, { drafts: true });
    assert.deepEqual(rows.map((t) => t.id), [thread.one]);
    assert.equal((await threads.folderCounts(member, account, domain, {})).drafts, 1);
    assert.equal((await threads.draftsOf([thread.one, thread.two])).size, 1);
  });

  it("is removed by saving an empty reply, and by discarding", async () => {
    await threads.saveDraft(member, account, thread.two, { text: "Thinking…" });
    assert.equal(await threads.saveDraft(member, account, thread.two, { text: "  \n" }), null);
    assert.equal((await threads.getThread(member, account, thread.two)).draft, null);
    await threads.saveDraft(member, account, thread.two, { text: "Thinking again…" });
    await threads.discardDraft(member, account, thread.two);
    assert.equal((await threads.getThread(member, account, thread.two)).draft, null);
  });

  it("cannot be written or read in a private inbox by someone not assigned to it", async () => {
    await assert.rejects(threads.saveDraft(member, account, thread.closed, { text: "Not mine" }));
    await assert.rejects(threads.saveDraft(mailbox, account, thread.closed, { text: "Not mine" }));
    await threads.saveDraft(SYSTEM_ACCESS, account, thread.closed, { text: "Private words" });
    await assert.rejects(threads.getThread(member, account, thread.closed));
    await assert.rejects(threads.discardDraft(member, account, thread.closed));
    assert.equal((await threads.folderCounts(member, account, domain, {})).drafts, 1);
    assert.equal((await threads.folderCounts(SYSTEM_ACCESS, account, domain, {})).drafts, 2);
  });

  it("does not bring a spam thread into the drafts folder", async () => {
    await threads.saveDraft(member, account, thread.spam, { text: "No thanks" });
    assert.ok(!(await threads.listThreads(member, account, domain, { drafts: true })).some((t) => t.id === thread.spam));
  });

  it("is gone once the reply is sent", async () => {
    const [acc] = await db.select().from(schema.accounts).where(eq(schema.accounts.id, account));
    await threads.reply(member, acc!, thread.one, { text: "Hi Pat, yes it does." });
    assert.equal((await threads.getThread(member, account, thread.one)).draft, null);
    assert.equal((await threads.listThreads(member, account, domain, { drafts: true })).length, 0);
  });
});
