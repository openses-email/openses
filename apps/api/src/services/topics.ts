import { and, asc, contacts, count, eq, isNull, sql, topics } from "@openses/db";
import type { Topic } from "@openses/db";
import { db } from "@/db";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";

export interface TopicInput { name: string; slug?: string; description?: string; visible?: boolean; defaultOptIn?: boolean }

export function slugify(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "topic";
}

export function listTopics(accountId: string, domainId: string): Promise<Topic[]> {
  return db.query.topics.findMany({ where: and(eq(topics.accountId, accountId), eq(topics.domainId, domainId)), orderBy: asc(topics.createdAt) });
}

/** Topic ids new contacts of this domain are subscribed to by default. */
export async function defaultTopicIds(accountId: string, domainId: string): Promise<string[]> {
  return (await listTopics(accountId, domainId)).filter((t) => t.defaultOptIn).map((t) => t.id);
}

/** Topics named by id, slug or name (any case), as ids. */
export function resolveTopicIds(list: Topic[], refs: string[]): string[] {
  return refs.map((ref) => {
    const want = ref.trim().toLowerCase();
    const hit = list.find((t) => t.id === ref || t.slug === want || t.name.toLowerCase() === want);
    if (!hit) throw ApiError.badRequest("topic_not_found", `no topic called ${ref}`);
    return hit.id;
  });
}

export async function getTopic(accountId: string, id: string): Promise<Topic> {
  const row = await db.query.topics.findFirst({ where: and(eq(topics.id, id), eq(topics.accountId, accountId)) });
  if (!row) throw ApiError.notFound("topic");
  return row;
}

export async function createTopic(accountId: string, domainId: string, input: TopicInput): Promise<Topic> {
  const [row] = await db.insert(topics).values({
    id: ids.topic(), accountId, domainId, name: input.name, slug: input.slug ? slugify(input.slug) : slugify(input.name),
    description: input.description ?? "", visible: input.visible ?? true, defaultOptIn: input.defaultOptIn ?? true,
  }).returning();
  // Opt-out model: a default topic covers everyone already on the list, except people who unsubscribed from everything.
  if (row!.defaultOptIn) {
    await db.update(contacts).set({ topics: sql`${contacts.topics} || ${JSON.stringify([row!.id])}::jsonb` })
      .where(and(eq(contacts.domainId, domainId), isNull(contacts.unsubscribedAt), sql`not ${contacts.topics} ? ${row!.id}`));
  }
  return row!;
}

export async function updateTopic(accountId: string, id: string, input: Partial<TopicInput>): Promise<Topic> {
  await getTopic(accountId, id);
  const [row] = await db.update(topics).set({ ...input, slug: input.slug ? slugify(input.slug) : undefined }).where(eq(topics.id, id)).returning();
  return row!;
}

/** Deletes the topic and drops it from every contact's consent list. */
export async function removeTopic(accountId: string, id: string): Promise<void> {
  const topic = await getTopic(accountId, id);
  await db.update(contacts).set({ topics: sql`${contacts.topics} - ${id}` }).where(and(eq(contacts.domainId, topic.domainId), sql`${contacts.topics} ? ${id}`));
  await db.delete(topics).where(eq(topics.id, id));
}

/** Subscriber counts per topic for one domain. */
export async function subscriberCounts(domainId: string, topicIds: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const id of topicIds) {
    const [row] = await db.select({ n: count() }).from(contacts).where(and(eq(contacts.domainId, domainId), sql`${contacts.topics} ? ${id}`));
    out[id] = row?.n ?? 0;
  }
  return out;
}

export function serializeTopic(row: Topic, subscribers = 0) {
  return { id: row.id, domainId: row.domainId, name: row.name, slug: row.slug, description: row.description, visible: row.visible, defaultOptIn: row.defaultOptIn, subscribers };
}
