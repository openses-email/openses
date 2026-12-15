import { and, contacts, count, desc, emails, enrollments, eq, ilike, inArray, or, segments, sql } from "@openses/db";
import type { Contact } from "@openses/db";
import { db } from "@/db";
import { notPrivateInboxMail } from "./emails";
import { emit } from "@/lib/bus";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { rulesToSql } from "./rules";
import { defaultTopicIds } from "./topics";

export interface ContactFilter { q?: string; subscribed?: "yes" | "no"; topic?: string; segment?: string; source?: Contact["source"]; limit?: number }

export interface ContactInput {
  email: string;
  name?: string;
  company?: string;
  properties?: Record<string, string>;
  /** Topic ids. Omitted = the domain's default opt-in topics. */
  topics?: string[];
  source?: Contact["source"];
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function matching(accountId: string, domainId: string, f: ContactFilter) {
  const segment = f.segment ? await db.query.segments.findFirst({ where: and(eq(segments.id, f.segment), eq(segments.accountId, accountId)) }) : null;
  return and(
    eq(contacts.accountId, accountId),
    eq(contacts.domainId, domainId),
    f.q ? or(ilike(contacts.email, `%${f.q}%`), ilike(contacts.name, `%${f.q}%`), ilike(contacts.company, `%${f.q}%`)) : undefined,
    f.subscribed === "yes" ? sql`jsonb_array_length(${contacts.topics}) > 0` : f.subscribed === "no" ? sql`jsonb_array_length(${contacts.topics}) = 0` : undefined,
    f.topic ? sql`${contacts.topics} ? ${f.topic}` : undefined,
    f.source ? eq(contacts.source, f.source) : undefined,
    segment ? rulesToSql(segment.rules) : undefined,
  );
}

export async function listContacts(accountId: string, domainId: string, f: ContactFilter = {}, offset = 0): Promise<Contact[]> {
  return db.query.contacts.findMany({ where: await matching(accountId, domainId, f), orderBy: [desc(contacts.createdAt), desc(contacts.id)], limit: Math.min(f.limit ?? 500, 2000), offset });
}

/** How many of a domain's contacts match a filter. */
export async function countContacts(accountId: string, domainId: string, f: ContactFilter): Promise<number> {
  const [t] = await db.select({ n: count() }).from(contacts).where(await matching(accountId, domainId, f));
  return t?.n ?? 0;
}

/** One page of a domain's contacts, newest first, with how many match in all. */
export async function pageContacts(accountId: string, domainId: string, f: ContactFilter, page: number, pageSize: number): Promise<{ rows: Contact[]; total: number }> {
  const [rows, total] = await Promise.all([
    listContacts(accountId, domainId, { ...f, limit: pageSize }, (page - 1) * pageSize),
    countContacts(accountId, domainId, f),
  ]);
  return { rows, total };
}

export async function getContact(accountId: string, id: string): Promise<Contact> {
  const row = await db.query.contacts.findFirst({ where: and(eq(contacts.id, id), eq(contacts.accountId, accountId)) });
  if (!row) throw ApiError.notFound("contact");
  return row;
}

export function findByEmail(domainId: string, email: string): Promise<Contact | undefined> {
  return db.query.contacts.findFirst({ where: and(eq(contacts.domainId, domainId), sql`lower(${contacts.email}) = ${email.toLowerCase()}`) });
}

/**
 * Creates a contact, or updates the existing one with the same address. New contacts start on
 * the domain's default topics unless the caller names topics. Fires the triggers sequences
 * listen to.
 */
export async function upsertContact(accountId: string, domainId: string, input: ContactInput, opts: { updateExisting?: boolean } = {}): Promise<{ contact: Contact; created: boolean }> {
  const email = input.email.trim().toLowerCase();
  if (!EMAIL.test(email)) throw ApiError.badRequest("invalid_email", `"${input.email}" is not an email address`);
  const existing = await findByEmail(domainId, email);
  if (existing) {
    if (opts.updateExisting === false) return { contact: existing, created: false };
    const patch: Partial<ContactInput> = { ...input };
    delete patch.email;
    delete patch.source;
    return { contact: await updateContact(accountId, existing.id, patch), created: false };
  }
  const topicIds = input.topics ?? (await defaultTopicIds(accountId, domainId));
  const [row] = await db.insert(contacts).values({
    id: ids.contact(), accountId, domainId, email, name: input.name ?? "", company: input.company ?? "",
    properties: input.properties ?? {}, topics: topicIds, source: input.source ?? "api",
  }).returning();
  await emit("contact.created", { contact: row! });
  if (topicIds.length) await emit("contact.topics_added", { contact: row!, topicIds });
  return { contact: row!, created: true };
}

export async function updateContact(accountId: string, id: string, patch: Partial<Omit<ContactInput, "source">> & { unsubscribedAt?: string | null }): Promise<Contact> {
  const previous = await getContact(accountId, id);
  const topicsNext = patch.topics ?? previous.topics;
  const added = topicsNext.filter((t) => !previous.topics.includes(t));
  const [row] = await db.update(contacts).set({
    name: patch.name ?? previous.name,
    company: patch.company ?? previous.company,
    properties: patch.properties ? { ...previous.properties, ...patch.properties } : previous.properties,
    topics: topicsNext,
    // Subscribing to a topic again cancels "unsubscribe from everything".
    unsubscribedAt: added.length ? null : patch.unsubscribedAt === undefined ? previous.unsubscribedAt : patch.unsubscribedAt ? new Date(patch.unsubscribedAt) : null,
  }).where(eq(contacts.id, id)).returning();
  await emit("contact.updated", { contact: row!, previous });
  if (added.length) await emit("contact.topics_added", { contact: row!, topicIds: added });
  return row!;
}

/** Clears every topic and remembers the choice; the contact keeps receiving transactional mail. */
export async function unsubscribeAll(accountId: string, id: string): Promise<Contact> {
  const previous = await getContact(accountId, id);
  const [row] = await db.update(contacts).set({ topics: [], unsubscribedAt: new Date() }).where(eq(contacts.id, id)).returning();
  await emit("contact.unsubscribed", { contact: row! });
  await emit("contact.updated", { contact: row!, previous });
  return row!;
}

export async function removeContact(accountId: string, id: string): Promise<void> {
  await getContact(accountId, id);
  await db.delete(contacts).where(eq(contacts.id, id));
}

export async function importContacts(accountId: string, domainId: string, rows: { email: string; name?: string; company?: string; properties?: Record<string, string> }[], topicIds: string[], updateExisting: boolean) {
  let imported = 0, updated = 0, skipped = 0;
  for (const r of rows) {
    try {
      const { created } = await upsertContact(accountId, domainId, { ...r, topics: topicIds, source: "import" }, { updateExisting });
      if (created) imported++; else if (updateExisting) updated++; else skipped++;
    } catch {
      skipped++;
    }
  }
  return { imported, updated, skipped };
}

/** Recent emails sent to the contact's address. */
export async function contactEmails(accountId: string, contactId: string, limit = 10) {
  const c = await getContact(accountId, contactId);
  return db.select().from(emails).where(and(eq(emails.accountId, accountId), notPrivateInboxMail, sql`${emails.to}::text ilike ${`%${c.email}%`}`)).orderBy(desc(emails.createdAt)).limit(limit);
}

/** Ids of the sequences the contact is or was in, for the detail page and the API. */
export async function sequenceIds(contactIds: string[]): Promise<Record<string, string[]>> {
  if (!contactIds.length) return {};
  const rows = await db.select({ contactId: enrollments.contactId, sequenceId: enrollments.sequenceId }).from(enrollments).where(inArray(enrollments.contactId, contactIds));
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.contactId] ??= []).push(r.sequenceId);
  return out;
}

export function serializeContact(row: Contact, sequences: string[] = []) {
  return {
    id: row.id,
    domainId: row.domainId,
    email: row.email,
    name: row.name,
    company: row.company || undefined,
    plan: row.properties.plan,
    country: row.properties.country,
    unsubscribedAt: row.unsubscribedAt?.toISOString() ?? null,
    topics: row.topics,
    properties: row.properties,
    source: row.source,
    createdAt: row.createdAt.toISOString(),
    lastEmailAt: row.lastEmailAt?.toISOString(),
    sequences,
  };
}
