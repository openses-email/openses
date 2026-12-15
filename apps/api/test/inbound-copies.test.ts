/**
 * One email addressed to several inboxes is filed in each of them, once. Run against a real
 * Postgres (a throwaway local database):
 *
 *   DATABASE_URL=postgres://openses:openses@localhost:6833/openses_test pnpm --filter @openses/api test
 *
 * The bucket is a stand-in: nothing here calls AWS or sends email.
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

// The bucket: raw messages by key. Uploads (attachments) are accepted and dropped.
const bucket = new Map<string, string>();
const sesPackage = path.resolve(import.meta.dirname, "../../../packages/ses/package.json");
const { S3Client } = createRequire(sesPackage)("@aws-sdk/client-s3");
S3Client.prototype.send = async function (command: { constructor: { name: string }; input: { Key: string } }) {
  if (command.constructor.name !== "GetObjectCommand") return {};
  const raw = bucket.get(command.input.Key);
  if (raw === undefined) throw new Error(`no object ${command.input.Key}`);
  return { Body: { transformToByteArray: async () => new TextEncoder().encode(raw) } };
};

const { runMigrations } = await import("@openses/db/migrator");
await runMigrations(process.env.DATABASE_URL, path.resolve(import.meta.dirname, "../../../packages/db/migrations"));

const { db } = await import("@/db");
const schema = await import("@openses/db");
const { and, eq } = schema;
const { handleReceived } = await import("@/services/inbound");

const run = randomBytes(4).toString("hex");
const account = `acc_i${run}`;
const one = `one-${run}.test`;
const two = `two-${run}.test`;
const inbox = { hello: `ibx_h${run}`, support: `ibx_s${run}`, sales: `ibx_x${run}` };
const address = { hello: `hello@${one}`, support: `support@${one}`, sales: `sales@${two}` };

before(async () => {
  await db.insert(schema.accounts).values({ id: account, name: "Acme", setupCompletedAt: new Date(), modules: { inbox: true, marketing: true, sequences: true } });
  await db.insert(schema.awsConnections).values({ id: `aws_i${run}`, accountId: account, method: "environment" });
  await db.insert(schema.domains).values([
    { id: `dom_a${run}`, accountId: account, name: one, region: "us-east-1" },
    { id: `dom_b${run}`, accountId: account, name: two, region: "us-east-1" },
  ]);
  await db.insert(schema.inboxes).values([
    { id: inbox.hello, accountId: account, domainId: `dom_a${run}`, localPart: "hello", name: "Hello" },
    { id: inbox.support, accountId: account, domainId: `dom_a${run}`, localPart: "support", name: "Support" },
    { id: inbox.sales, accountId: account, domainId: `dom_b${run}`, localPart: "sales", name: "Sales" },
  ]);
});

let arrivals = 0;
/** One arrival: SES stores the message once per receiving domain and names that domain's recipients. */
function arrival(mail: { id: string; to: string[]; subject: string; inReplyTo?: string }, recipients: string[]) {
  const key = `inbound/${run}-${++arrivals}`;
  bucket.set(key, [
    "From: Pat Customer <pat@customer.test>",
    `To: ${mail.to.join(", ")}`,
    `Subject: ${mail.subject}`,
    `Message-ID: <${mail.id}>`,
    ...(mail.inReplyTo ? [`In-Reply-To: <${mail.inReplyTo}>`, `References: <${mail.inReplyTo}>`] : []),
    "Date: Wed, 25 Nov 2026 10:00:00 +0000",
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Hello there.",
    "",
  ].join("\r\n"));
  return handleReceived(account, "us-east-1", {
    notificationType: "Received",
    mail: { messageId: `ses-${run}-${arrivals}`, source: "pat@customer.test", destination: recipients, timestamp: new Date().toISOString() },
    receipt: { recipients, action: { type: "S3", bucketName: "bucket", objectKey: key } },
  } as Parameters<typeof handleReceived>[2]);
}

/** The inbound messages an inbox holds, with the thread each is in. */
async function filed(inboxId: string) {
  return db.select({ id: schema.messages.id, messageId: schema.messages.messageId, threadId: schema.messages.threadId })
    .from(schema.messages).innerJoin(schema.threads, eq(schema.threads.id, schema.messages.threadId))
    .where(and(eq(schema.threads.inboxId, inboxId), eq(schema.messages.direction, "in")));
}

describe("an email addressed to several inboxes", () => {
  const first = `first-${run}@customer.test`;

  it("is filed in every inbox of one domain from a single arrival", async () => {
    const id = `pair-${run}@customer.test`;
    await arrival({ id, to: [address.hello, address.support], subject: "Two of you" }, [address.hello, address.support]);
    const hello = (await filed(inbox.hello)).filter((m) => m.messageId?.includes(id));
    const support = (await filed(inbox.support)).filter((m) => m.messageId?.includes(id));
    assert.equal(hello.length, 1);
    assert.equal(support.length, 1);
    assert.notEqual(hello[0]!.threadId, support[0]!.threadId);
  });

  it("is filed once in each inbox when the per-domain arrivals are handled at the same moment", async () => {
    const mail = { id: first, to: [address.hello, address.support, address.sales], subject: "All three" };
    await Promise.all([
      arrival(mail, [address.hello, address.support]),
      arrival(mail, [address.sales]),
    ]);
    for (const id of Object.values(inbox)) {
      assert.equal((await filed(id)).filter((m) => m.messageId?.includes(first)).length, 1, id);
    }
  });

  it("is not filed again when an arrival is delivered twice", async () => {
    const mail = { id: first, to: [address.hello, address.support, address.sales], subject: "All three" };
    await arrival(mail, [address.sales]);
    await arrival(mail, [address.hello, address.support]);
    for (const id of Object.values(inbox)) {
      assert.equal((await filed(id)).filter((m) => m.messageId?.includes(first)).length, 1, id);
    }
  });

  it("puts a reply in each inbox's own conversation", async () => {
    const reply = `reply-${run}@customer.test`;
    const mail = { id: reply, to: [address.hello, address.sales], subject: "Re: All three", inReplyTo: first };
    await arrival(mail, [address.hello]);
    await arrival(mail, [address.sales]);
    for (const id of [inbox.hello, inbox.sales]) {
      const all = await filed(id);
      const parent = all.find((m) => m.messageId?.includes(first))!;
      const child = all.filter((m) => m.messageId?.includes(reply));
      assert.equal(child.length, 1, id);
      assert.equal(child[0]!.threadId, parent.threadId, id);
    }
    assert.equal((await filed(inbox.support)).filter((m) => m.messageId?.includes(reply)).length, 0);
  });
});

describe("an email addressed to one inbox", () => {
  it("is filed once, and its reply joins the same conversation", async () => {
    const id = `solo-${run}@customer.test`;
    await arrival({ id, to: [address.sales], subject: "Just sales" }, [address.sales]);
    await arrival({ id, to: [address.sales], subject: "Just sales" }, [address.sales]);
    await arrival({ id: `solo-re-${run}@customer.test`, to: [address.sales], subject: "Re: Just sales", inReplyTo: id }, [address.sales]);
    const all = (await filed(inbox.sales)).filter((m) => m.messageId?.includes(`solo-`));
    assert.equal(all.length, 2);
    assert.equal(all[0]!.threadId, all[1]!.threadId);
    for (const other of [inbox.hello, inbox.support]) {
      assert.equal((await filed(other)).filter((m) => m.messageId?.includes("solo-")).length, 0);
    }
  });
});
