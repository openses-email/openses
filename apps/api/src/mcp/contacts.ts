import { z } from "zod";
import type { Contact, Domain, Topic } from "@openses/db";
import { ApiError } from "@/lib/errors";
import * as contacts from "@/services/contacts";
import * as topics from "@/services/topics";
import { mainDomain, mainDomains } from "@/auth/scope";
import { READ, WRITE, type Ctx, tool } from "./tool";

const domainArg = z.string().optional().describe("Domain name, e.g. example.com. Optional when the key reaches one domain.");
export const contactRef = { contact_id: z.string().optional().describe("Contact id, ct_…"), email: z.string().email().optional().describe("Contact email, if you do not have the id") };

/** A contact as agents see it: topics by name, and the domain it belongs to. */
function publicContact(row: Contact, domain: string, topicList: Topic[], sequences: string[] = []) {
  const c = contacts.serializeContact(row, sequences);
  return {
    id: c.id, domain, email: c.email, name: c.name, company: c.company ?? null, properties: c.properties,
    topics: c.topics.map((id) => topicList.find((t) => t.id === id)?.name ?? id),
    subscribed: !c.unsubscribedAt, unsubscribed_at: c.unsubscribedAt, created_at: c.createdAt, last_email_at: c.lastEmailAt ?? null, sequences: c.sequences,
  };
}

/** The contact a tool refers to: by id, or by email in one domain (or in the only domain that has it). */
export async function contactFor(ctx: Ctx, ref: { contact_id?: string; email?: string; domain?: string }): Promise<{ contact: Contact; domain: Domain }> {
  const mains = await mainDomains(ctx, ref.domain);
  if (ref.contact_id) {
    const contact = await contacts.getContact(ctx.account.id, ref.contact_id);
    const domain = mains.find((d) => d.id === contact.domainId);
    if (!domain) throw ApiError.notFound("contact");
    return { contact, domain };
  }
  if (!ref.email) throw ApiError.badRequest("validation_error", "contact_id or email is required");
  const email = ref.email.trim().toLowerCase();
  const hits = (await Promise.all(mains.map(async (domain) => ({ domain, contact: await contacts.findByEmail(domain.id, email) })))).filter((h): h is { domain: Domain; contact: Contact } => !!h.contact);
  if (!hits.length) throw ApiError.notFound("contact");
  if (hits.length > 1) throw ApiError.badRequest("domain_required", `${email} is a contact of ${hits.map((h) => h.domain.name).join(" and ")}; pass domain`);
  return hits[0]!;
}

export const contactTools = [
  tool({
    name: "contacts_search",
    title: "Search contacts",
    description: "Find contacts by email, name or company, in one domain or all of them. Each contact shows its topics and whether it is subscribed.",
    kind: "read",
    access: READ,
    input: z.object({
      domain: z.string().optional().describe("Limit to one domain name; all domains otherwise"),
      q: z.string().optional().describe("Text in the email, name or company"),
      subscribed: z.boolean().optional().describe("true: only subscribed contacts; false: only unsubscribed ones"),
      topic: z.string().optional().describe("Only subscribers of this topic, by name; needs domain when the key reaches several"),
      limit: z.number().int().positive().max(200).optional().describe("Default 50, per domain"),
    }),
    run: async (ctx, a) => {
      const mains = a.topic ? [await mainDomain(ctx, a.domain)] : await mainDomains(ctx, a.domain);
      const pages = await Promise.all(mains.map(async (d) => {
        const topicList = await topics.listTopics(ctx.account.id, d.id);
        const rows = await contacts.listContacts(ctx.account.id, d.id, {
          q: a.q, limit: a.limit ?? 50, subscribed: a.subscribed === undefined ? undefined : a.subscribed ? "yes" : "no", topic: a.topic ? topics.resolveTopicIds(topicList, [a.topic])[0] : undefined,
        });
        const seq = await contacts.sequenceIds(rows.map((r) => r.id));
        return rows.map((r) => publicContact(r, d.name, topicList, seq[r.id] ?? []));
      }));
      return { contacts: pages.flat() };
    },
  }),
  tool({
    name: "contacts_upsert",
    title: "Create or update a contact",
    description: "Create a contact, or update the one with that email. Only the fields you pass change.",
    kind: "write",
    destructive: true,
    access: WRITE,
    input: z.object({
      domain: domainArg,
      email: z.string().email(),
      name: z.string().optional(),
      company: z.string().optional(),
      properties: z.record(z.string(), z.string()).optional().describe("Custom properties; merged into the stored ones"),
      topics: z.array(z.string()).optional().describe("Topic names the contact is subscribed to, replacing the stored list. A new contact without it gets the domain's default topics."),
    }),
    run: async (ctx, { domain, topics: names, ...input }) => {
      const d = await mainDomain(ctx, domain);
      const topicList = await topics.listTopics(ctx.account.id, d.id);
      const { contact, created } = await contacts.upsertContact(ctx.account.id, d.id, { ...input, topics: names && topics.resolveTopicIds(topicList, names), source: "api" });
      return { created, contact: publicContact(contact, d.name, topicList) };
    },
  }),
  tool({
    name: "contacts_unsubscribe",
    title: "Unsubscribe a contact",
    description: "Unsubscribe a contact from everything: campaigns and automations stop for them. Transactional email is not affected.",
    kind: "write",
    destructive: true,
    access: WRITE,
    input: z.object({ ...contactRef, domain: domainArg }),
    run: async (ctx, a) => {
      const { contact, domain } = await contactFor(ctx, a);
      return { contact: publicContact(await contacts.unsubscribeAll(ctx.account.id, contact.id), domain.name, await topics.listTopics(ctx.account.id, domain.id)) };
    },
  }),
  tool({
    name: "contacts_delete",
    title: "Delete a contact",
    description: "Delete a contact for good, with its topic subscriptions and automation enrollments. Emails already sent to it stay in the log. Unsubscribing instead keeps the opt-out on record if the address is imported again.",
    kind: "delete",
    access: WRITE,
    input: z.object({ ...contactRef, domain: domainArg }),
    run: async (ctx, a) => {
      const { contact, domain } = await contactFor(ctx, a);
      await contacts.removeContact(ctx.account.id, contact.id);
      return { deleted: true, id: contact.id, email: contact.email, domain: domain.name };
    },
  }),
  tool({
    name: "topics_list",
    title: "List topics",
    description: "The topics contacts can subscribe to (the lists campaigns go to), with how many subscribers each has.",
    kind: "read",
    access: READ,
    input: z.object({ domain: z.string().optional().describe("Limit to one domain name; all domains otherwise") }),
    run: async (ctx, a) => {
      const mains = await mainDomains(ctx, a.domain);
      const pages = await Promise.all(mains.map(async (d) => {
        const rows = await topics.listTopics(ctx.account.id, d.id);
        const counts = await topics.subscriberCounts(d.id, rows.map((t) => t.id));
        return rows.map((t) => ({ id: t.id, domain: d.name, name: t.name, description: t.description || null, subscribers: counts[t.id] ?? 0, default_opt_in: t.defaultOptIn, visible: t.visible }));
      }));
      return { topics: pages.flat() };
    },
  }),
];

