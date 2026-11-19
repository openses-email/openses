import { and, asc, broadcasts, contacts, count, eq, segments, sequences } from "@openses/db";
import type { Segment, SegmentRule } from "@openses/db";
import { db } from "@/db";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { rulesToSql } from "./rules";

export interface SegmentInput { name: string; description?: string; rules: SegmentRule[] }

export function listSegments(accountId: string, domainId: string): Promise<Segment[]> {
  return db.query.segments.findMany({ where: and(eq(segments.accountId, accountId), eq(segments.domainId, domainId)), orderBy: asc(segments.name) });
}

export async function getSegment(accountId: string, id: string): Promise<Segment> {
  const row = await db.query.segments.findFirst({ where: and(eq(segments.id, id), eq(segments.accountId, accountId)) });
  if (!row) throw ApiError.notFound("segment");
  return row;
}

/** How many of the domain's contacts match the rules right now. */
export async function countMatching(domainId: string, rules: SegmentRule[]): Promise<number> {
  const [row] = await db.select({ n: count() }).from(contacts).where(and(eq(contacts.domainId, domainId), rulesToSql(rules)));
  return row?.n ?? 0;
}

export async function createSegment(accountId: string, domainId: string, input: SegmentInput): Promise<Segment> {
  const [row] = await db.insert(segments).values({ id: ids.segment(), accountId, domainId, name: input.name, description: input.description ?? "", rules: input.rules }).returning();
  return row!;
}

export async function updateSegment(accountId: string, id: string, input: Partial<SegmentInput>): Promise<Segment> {
  await getSegment(accountId, id);
  const [row] = await db.update(segments).set(input).where(eq(segments.id, id)).returning();
  return row!;
}

export async function removeSegment(accountId: string, id: string): Promise<void> {
  await getSegment(accountId, id);
  await db.delete(segments).where(eq(segments.id, id));
}

/** Broadcasts that send to the segment and sequences triggered by it. */
export async function usage(accountId: string, id: string) {
  const [bc, seq] = await Promise.all([
    db.query.broadcasts.findMany({ where: and(eq(broadcasts.accountId, accountId), eq(broadcasts.segmentId, id)) }),
    db.query.sequences.findMany({ where: and(eq(sequences.accountId, accountId), eq(sequences.triggerType, "segment_joined"), eq(sequences.triggerRef, id)) }),
  ]);
  return { broadcasts: bc.map((b) => ({ id: b.id, name: b.name, status: b.status })), sequences: seq.map((s) => ({ id: s.id, name: s.name, status: s.status })) };
}

/** Whether one contact matches a segment's rules. */
export async function contactMatches(contactId: string, rules: SegmentRule[]): Promise<boolean> {
  const [row] = await db.select({ n: count() }).from(contacts).where(and(eq(contacts.id, contactId), rulesToSql(rules)));
  return (row?.n ?? 0) > 0;
}

export async function serializeSegment(row: Segment) {
  return {
    id: row.id,
    domainId: row.domainId,
    name: row.name,
    description: row.description || undefined,
    rules: row.rules,
    count: await countMatching(row.domainId, row.rules),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
