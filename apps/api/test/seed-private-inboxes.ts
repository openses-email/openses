/**
 * Demo data for private inboxes on a LOCAL development database (never a deployed one).
 *
 *   cd apps/api && npx tsx --env-file=../../.env test/seed-private-inboxes.ts
 *
 * Creates an account "Acme" with an owner, the domain acme.test, a shared support@ inbox, a sales@
 * inbox and a private jane@ inbox, each with a few conversations. Jane herself is invited from the
 * dashboard, which is the flow being shown. Sign-in for the owner, local only:
 *   owner@acme.test / openses-local-demo
 */
import { and, eq, sql } from "@openses/db";
import * as schema from "@openses/db";
import { db } from "@/db";
import { env } from "@/env";
import { ids } from "@/lib/ids";
import { hashPassword } from "@/lib/crypto";

if (!/localhost|127\.0\.0\.1/.test(env.DATABASE_URL)) throw new Error("this seed only runs against a local database");

const OWNER = { email: "owner@acme.test", name: "Alex Owner", password: "openses-local-demo" };

const existing = await db.query.users.findFirst({ where: sql`lower(${schema.users.email}) = ${OWNER.email}` });
if (existing) {
  console.log("already seeded; drop the database to start over");
  process.exit(0);
}

const accountId = ids.account();
const ownerId = ids.user();
await db.insert(schema.users).values({ id: ownerId, email: OWNER.email, name: OWNER.name, passwordHash: await hashPassword(OWNER.password), emailVerifiedAt: new Date() });
await db.insert(schema.accounts).values({ id: accountId, name: "Acme", setupCompletedAt: new Date(), modules: { inbox: true, marketing: true, sequences: true } });
await db.insert(schema.members).values({ accountId, userId: ownerId, role: "owner" });

const domainId = ids.domain();
await db.insert(schema.domains).values({ id: domainId, accountId, name: "acme.test", region: "us-east-1", status: "verified", dkimStatus: "verified", inbound: true, fromName: "Acme" });

const inbox = async (localPart: string, name: string, priv = false, signature = "") => {
  const id = ids.inbox();
  await db.insert(schema.inboxes).values({ id, accountId, domainId, localPart, name, private: priv, signature });
  return id;
};
const support = await inbox("support", "Acme Support", false, "— Acme Support");
const sales = await inbox("sales", "Acme Sales");
const jane = await inbox("jane", "Jane Cooper", true, "Jane Cooper\nHead of Partnerships, Acme");

const minutes = (n: number) => new Date(Date.now() - n * 60_000);
async function thread(inboxId: string, local: string, from: { email: string; name: string }, subject: string, msgs: { dir: "in" | "out"; text: string; ago: number }[], unread = false) {
  const id = ids.thread();
  const last = msgs[msgs.length - 1]!;
  await db.insert(schema.threads).values({ id, accountId, domainId, inboxId, subject, participantEmail: from.email, participantName: from.name, snippet: last.text.slice(0, 120), unread, lastMessageAt: minutes(last.ago) });
  for (const m of msgs) {
    await db.insert(schema.messages).values({
      id: ids.message(), accountId, threadId: id, direction: m.dir, subject: m.dir === "out" ? `Re: ${subject}` : subject, text: m.text, occurredAt: minutes(m.ago),
      from: m.dir === "in" ? from.email : `${local}@acme.test`, fromName: m.dir === "in" ? from.name : "", to: [m.dir === "in" ? `${local}@acme.test` : from.email],
    });
  }
}

await thread(support, "support", { email: "maria@northwind.example", name: "Maria Lopez" }, "Can't log in after password reset", [
  { dir: "in", text: "Hi, I reset my password this morning and now the app says my link expired. Can you help?", ago: 95 },
], true);
await thread(support, "support", { email: "tom@globex.example", name: "Tom Becker" }, "Invoice for October", [
  { dir: "in", text: "Could you send the October invoice with our VAT number on it?", ago: 600 },
  { dir: "out", text: "Of course, attached is the corrected invoice.\n\n— Acme Support", ago: 540 },
]);
await thread(sales, "sales", { email: "priya@initech.example", name: "Priya Shah" }, "Pricing for 40 seats", [
  { dir: "in", text: "We're evaluating Acme for a team of 40. Do you offer annual pricing?", ago: 240 },
], true);
await thread(jane, "jane", { email: "sam@umbrella.example", name: "Sam Rivera" }, "Partnership proposal — next steps", [
  { dir: "in", text: "Hi Jane,\n\nGreat call yesterday. I've attached the draft terms we discussed. Could we review them on Thursday?\n\nBest,\nSam", ago: 30 },
], true);
await thread(jane, "jane", { email: "lee@hooli.example", name: "Lee Park" }, "Lunch on Friday?", [
  { dir: "in", text: "Are you free for lunch on Friday? There's a new place near the office.", ago: 300 },
  { dir: "out", text: "Friday works, see you at 12:30!\n\nJane Cooper", ago: 280 },
  { dir: "in", text: "Great, booked a table for two.", ago: 200 },
]);
await thread(jane, "jane", { email: "hr@acme-partners.example", name: "Partner HR" }, "Your contract renewal", [
  { dir: "in", text: "Hi Jane, your contract renewal is ready to sign. Let us know if you have questions.", ago: 1440 },
], true);

const n = await db.select({ n: sql<number>`count(*)::int` }).from(schema.threads).where(and(eq(schema.threads.accountId, accountId)));
console.log(`seeded Acme: ${n[0]?.n} threads; owner ${OWNER.email}`);
process.exit(0);
