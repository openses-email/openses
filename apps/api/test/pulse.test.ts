/**
 * The pulse the dashboard polls: each part's fingerprint stays put while nothing changes and moves
 * when something lands without the person doing anything. Run against a throwaway local database:
 *
 *   DATABASE_URL=postgres://openses:openses@localhost:6833/openses_test pnpm --filter @openses/api test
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
const { eq } = schema;
const { pulse } = await import("@/services/pulse");

const run = randomBytes(4).toString("hex");
const account = `acc_p${run}`;
const domain = `dom_p${run}`;
const inbox = `ibx_p${run}`;
const thread = `thr_p${run}`;

before(async () => {
  await db.insert(schema.accounts).values({ id: account, name: "Acme", setupCompletedAt: new Date(), modules: { inbox: true, marketing: true, sequences: true } });
  await db.insert(schema.domains).values({ id: domain, accountId: account, name: `pulse-${run}.test`, region: "us-east-1", status: "pending" });
  await db.insert(schema.inboxes).values({ id: inbox, accountId: account, domainId: domain, localPart: "hello", name: "Hello" });
  await db.insert(schema.threads).values({ id: thread, accountId: account, domainId: domain, inboxId: inbox, subject: "Hi", participantEmail: "pat@customer.test" });
});

describe("the pulse", () => {
  it("stays the same while nothing changes", async () => {
    assert.deepEqual(await pulse(account, domain, false), await pulse(account, domain, false));
  });

  it("moves only the mail part when a thread is read or new mail arrives", async () => {
    const a = await pulse(account, domain, false);
    await db.update(schema.threads).set({ unread: true }).where(eq(schema.threads.id, thread));
    const b = await pulse(account, domain, false);
    assert.notEqual(b.mail, a.mail);
    assert.equal(b.email, a.email);
    assert.equal(b.domains, a.domains);
    await db.update(schema.threads).set({ lastMessageAt: new Date(Date.now() + 1000) }).where(eq(schema.threads.id, thread));
    assert.notEqual((await pulse(account, domain, false)).mail, b.mail);
  });

  it("moves the domains part when a domain verifies", async () => {
    const a = await pulse(account, domain, false);
    await db.update(schema.domains).set({ status: "verified" }).where(eq(schema.domains.id, domain));
    const b = await pulse(account, domain, false);
    assert.notEqual(b.domains, a.domains);
    assert.equal(b.mail, a.mail);
  });

  it("gives a mailbox-only login the mail part and nothing else", async () => {
    assert.deepEqual(Object.keys(await pulse(account, undefined, true)), ["mail"]);
  });
});
