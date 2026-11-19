import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Contact, Domain, Topic } from "@openses/db";
import type { AppEnv } from "@/context";
import { requireApiKey } from "@/auth/middleware";
import { allowedDomains, assertDomain, mainDomain, scopeOf } from "@/auth/scope";
import { validate } from "@/lib/validate";
import * as contacts from "@/services/contacts";
import * as topics from "@/services/topics";

const bool = z.enum(["true", "false"]).transform((v) => v === "true").optional();

const upsertBody = z.object({
  domain: z.string().optional(),
  email: z.string().email(),
  name: z.string().max(200).optional(),
  company: z.string().max(200).optional(),
  properties: z.record(z.string(), z.string()).optional(),
  topics: z.array(z.string()).optional(),
});

const listQuery = z.object({
  domain: z.string().optional(),
  q: z.string().optional(),
  topic: z.string().optional(),
  subscribed: bool,
  limit: z.coerce.number().int().positive().max(1000).optional(),
  page: z.coerce.number().int().positive().optional(),
});

/** A contact with its domain's name and its topics by name. */
function publicContact(row: Contact, domain: string, topicList: Topic[], sequences: string[] = []) {
  const c = contacts.serializeContact(row, sequences);
  return {
    id: c.id, domain, email: c.email, name: c.name, company: c.company ?? null, properties: c.properties,
    topics: c.topics.map((id) => topicList.find((t) => t.id === id)?.name ?? id),
    subscribed: !c.unsubscribedAt, unsubscribed_at: c.unsubscribedAt, source: c.source, created_at: c.createdAt, last_email_at: c.lastEmailAt ?? null, sequences: c.sequences,
  };
}

/** A contact by id with its domain, not found outside the key's domains. */
async function contactFor(c: Context<AppEnv>): Promise<{ contact: Contact; domain: Domain }> {
  const scope = scopeOf(c);
  const contact = await contacts.getContact(scope.account.id, c.req.param("id")!);
  await assertDomain(scope, contact.domainId, "contact");
  const domain = (await allowedDomains(scope)).find((d) => d.id === contact.domainId)!;
  return { contact, domain };
}

/** Serializes contacts of one domain with their topics and sequences. */
async function present(accountId: string, domain: Domain, rows: Contact[]) {
  const [topicList, seq] = await Promise.all([topics.listTopics(accountId, domain.id), contacts.sequenceIds(rows.map((r) => r.id))]);
  return rows.map((r) => publicContact(r, domain.name, topicList, seq[r.id] ?? []));
}

export const v1Contacts = new Hono<AppEnv>()
  .post("/", requireApiKey("send"), validate("json", upsertBody), async (c) => {
    const { domain: name, topics: refs, ...input } = c.req.valid("json");
    const accountId = c.get("account").id;
    const domain = await mainDomain(scopeOf(c), name);
    const topicIds = refs && topics.resolveTopicIds(await topics.listTopics(accountId, domain.id), refs);
    const { contact, created } = await contacts.upsertContact(accountId, domain.id, { ...input, topics: topicIds, source: "api" });
    const [shown] = await present(accountId, domain, [contact]);
    return c.json({ contact: shown, created }, created ? 201 : 200);
  })
  .get("/", requireApiKey("read"), validate("query", listQuery), async (c) => {
    const { domain: name, topic, subscribed, limit = 100, page = 1, q } = c.req.valid("query");
    const accountId = c.get("account").id;
    const domain = await mainDomain(scopeOf(c), name);
    const topicId = topic ? topics.resolveTopicIds(await topics.listTopics(accountId, domain.id), [topic])[0] : undefined;
    const { rows, total } = await contacts.pageContacts(accountId, domain.id, { q, topic: topicId, subscribed: subscribed === undefined ? undefined : subscribed ? "yes" : "no" }, page, limit);
    return c.json({ data: await present(accountId, domain, rows), total, page, limit });
  })
  .get("/:id", requireApiKey("read"), async (c) => {
    const { contact, domain } = await contactFor(c);
    return c.json((await present(contact.accountId, domain, [contact]))[0]);
  })
  .post("/:id/unsubscribe", requireApiKey("send"), async (c) => {
    const { contact, domain } = await contactFor(c);
    return c.json((await present(contact.accountId, domain, [await contacts.unsubscribeAll(contact.accountId, contact.id)]))[0]);
  })
  .delete("/:id", requireApiKey("manage"), async (c) => {
    const { contact } = await contactFor(c);
    await contacts.removeContact(contact.accountId, contact.id);
    return c.body(null, 204);
  });
