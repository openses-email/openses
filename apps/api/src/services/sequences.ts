import { ext } from "@/extensions";
import { and, asc, contacts, count, desc, enrollments, eq, inArray, jobs, lte, ne, sequenceStepStats, sequenceSteps, sequences, sql } from "@openses/db";
import type { Contact, Enrollment, Segment, Sequence, SequenceStep } from "@openses/db";
import { db } from "@/db";
import { on } from "@/lib/bus";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { getContact } from "./contacts";
import { readyRegion } from "./aws";
import { getDomain } from "./domains";
import * as emailService from "./emails";
import { rulesToSql } from "./rules";
import { contactMatches, getSegment } from "./segments";
import { linkBaseFor } from "./link-domains";
import { CONTACT_RAW, contactVariables, formatFrom, marketingHeaders, personalise, personaliseHtml, pickSender, resolveSenders, sliceSize, speedPerHour, withUnsubscribeFooter, withUnsubscribeText } from "./sending";
import { renderTemplate } from "./templates";

export type SequenceInput = Pick<Sequence, "name" | "senders" | "speed" | "mode" | "triggerType" | "triggerRef" | "stopOnReply" | "stopOnUnsubscribe" | "skipWeekends"> & { exitOnLeave?: boolean };
export type StepInput = Partial<Pick<SequenceStep, "delay" | "delayUnit" | "subject" | "body" | "templateId">>;

/** The units a step's delay can be written in. */
export const DELAY_UNITS = ["minutes", "hours", "days"] as const;
export type DelayUnit = (typeof DELAY_UNITS)[number];
const DELAY_UNIT_MS: Record<DelayUnit, number> = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 };
/** The longest delay a step may have: a year. */
export const MAX_DELAY_MS = 365 * DELAY_UNIT_MS.days;
export const delayMs = (delay: number, unit: DelayUnit) => delay * DELAY_UNIT_MS[unit];

// ---------------------------------------------------------------------------
// Sequences and steps
// ---------------------------------------------------------------------------

export function listSequences(accountId: string, domainId: string): Promise<Sequence[]> {
  return db.query.sequences.findMany({ where: and(eq(sequences.accountId, accountId), eq(sequences.domainId, domainId)), orderBy: desc(sequences.createdAt) });
}

export async function getSequence(accountId: string, id: string): Promise<Sequence> {
  const row = await db.query.sequences.findFirst({ where: and(eq(sequences.id, id), eq(sequences.accountId, accountId)) });
  if (!row) throw ApiError.notFound("automation");
  return row;
}

export async function createSequence(accountId: string, domainId: string, input: SequenceInput): Promise<Sequence> {
  await ext.beforeUse?.(accountId, "Automations");
  await getDomain(accountId, domainId);
  await resolveSenders(accountId, domainId, input.senders);
  const [row] = await db.insert(sequences).values({ id: ids.sequence(), accountId, domainId, ...input }).returning();
  return row!;
}

export async function updateSequence(accountId: string, id: string, patch: Partial<SequenceInput> & { status?: Sequence["status"] }): Promise<Sequence> {
  const current = await getSequence(accountId, id);
  // Pausing is always allowed; anything else needs a plan.
  if (!(Object.keys(patch).length === 1 && patch.status === "paused")) await ext.beforeUse?.(accountId, "Automations");
  if (patch.senders) await resolveSenders(accountId, current.domainId, patch.senders);
  if (patch.status === "active" && !(await listSteps(id)).length) throw ApiError.badRequest("no_steps", "add at least one step before activating");
  const [row] = await db.update(sequences).set(patch).where(eq(sequences.id, id)).returning();
  return row!;
}

export async function removeSequence(accountId: string, id: string): Promise<void> {
  await getSequence(accountId, id);
  await db.delete(sequences).where(eq(sequences.id, id));
}

export function listSteps(sequenceId: string): Promise<SequenceStep[]> {
  return db.query.sequenceSteps.findMany({ where: eq(sequenceSteps.sequenceId, sequenceId), orderBy: asc(sequenceSteps.position) });
}

export async function saveStep(accountId: string, sequenceId: string, input: StepInput & { id?: string }): Promise<SequenceStep> {
  const seq = await getSequence(accountId, sequenceId);
  await ext.beforeUse?.(accountId, "Automations");
  if (input.id) {
    const { id, ...patch } = input;
    const [row] = await db.update(sequenceSteps).set(patch).where(and(eq(sequenceSteps.id, id), eq(sequenceSteps.sequenceId, seq.id))).returning();
    if (!row) throw ApiError.notFound("step");
    return row;
  }
  const [last] = await db.select({ n: count() }).from(sequenceSteps).where(eq(sequenceSteps.sequenceId, seq.id));
  const [row] = await db.insert(sequenceSteps).values({ id: ids.step(), sequenceId: seq.id, accountId, position: (last?.n ?? 0) + 1, delay: input.delay ?? 1, delayUnit: input.delayUnit ?? "days", subject: input.subject ?? "", body: input.body ?? "", templateId: input.templateId ?? null }).returning();
  await db.insert(sequenceStepStats).values({ stepId: row!.id }).onConflictDoNothing();
  return row!;
}

export async function removeStep(accountId: string, sequenceId: string, stepId: string): Promise<void> {
  await getSequence(accountId, sequenceId);
  await db.delete(sequenceSteps).where(and(eq(sequenceSteps.id, stepId), eq(sequenceSteps.sequenceId, sequenceId)));
  await renumber(sequenceId);
}

export async function moveStep(accountId: string, sequenceId: string, stepId: string, dir: -1 | 1): Promise<void> {
  await getSequence(accountId, sequenceId);
  const steps = await listSteps(sequenceId);
  const i = steps.findIndex((s) => s.id === stepId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= steps.length) return;
  [steps[i], steps[j]] = [steps[j]!, steps[i]!];
  for (const [k, s] of steps.entries()) await db.update(sequenceSteps).set({ position: k + 1 }).where(eq(sequenceSteps.id, s.id));
}

async function renumber(sequenceId: string): Promise<void> {
  const steps = await listSteps(sequenceId);
  for (const [k, s] of steps.entries()) if (s.position !== k + 1) await db.update(sequenceSteps).set({ position: k + 1 }).where(eq(sequenceSteps.id, s.id));
}

// ---------------------------------------------------------------------------
// Enrollments
// ---------------------------------------------------------------------------

/** Moves a date forward so it lands on a weekday (UTC) when the sequence skips weekends. */
export function dueAt(from: Date, step: Pick<SequenceStep, "delay" | "delayUnit">, skipWeekends: boolean): Date {
  const ms = step.delay * (DELAY_UNIT_MS[step.delayUnit as DelayUnit] ?? DELAY_UNIT_MS.days);
  const d = new Date(from.getTime() + ms);
  if (skipWeekends) {
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  }
  return d;
}

export function listEnrollments(sequenceId: string) {
  return db
    .select({ e: enrollments, name: contacts.name, email: contacts.email })
    .from(enrollments)
    .innerJoin(contacts, eq(contacts.id, enrollments.contactId))
    .where(eq(enrollments.sequenceId, sequenceId))
    .orderBy(desc(enrollments.enrolledAt))
    .limit(2000);
}

/**
 * Puts a contact into a sequence: picks the sender round-robin and schedules the first step.
 * A contact who opted out, or who is already in the sequence, is not enrolled.
 * With `restart`, a contact who is or was in the sequence starts again from the first step.
 */
export async function enroll(accountId: string, sequenceId: string, contactId: string, opts: { restart?: boolean } = {}): Promise<Enrollment | null> {
  const seq = await getSequence(accountId, sequenceId);
  const contact = await getContact(accountId, contactId);
  if (seq.status === "draft") throw new ApiError(409, "sequence_draft", "activate the automation first");
  if (contact.domainId !== seq.domainId) throw ApiError.badRequest("wrong_domain", "the contact belongs to another domain");
  if (seq.stopOnUnsubscribe && contact.unsubscribedAt) return null;
  const steps = await listSteps(seq.id);
  if (!steps.length) throw new ApiError(409, "no_steps", "the automation has no steps");
  const existing = await db.query.enrollments.findFirst({ where: and(eq(enrollments.sequenceId, seq.id), eq(enrollments.contactId, contact.id)) });
  if (existing && !opts.restart) return null;
  const nextAt = dueAt(new Date(), steps[0]!, seq.skipWeekends);
  if (existing) {
    // Same row (one per contact and sequence), same sender: drop the pending step and begin again.
    await exit(existing.id, "exited");
    const [row] = await db.update(enrollments).set({ step: 1, status: "active", firstEmailId: null, firstMessageId: null, firstSubject: null, nextAt, enrolledAt: new Date(), endedAt: null }).where(eq(enrollments.id, existing.id)).returning();
    await db.insert(jobs).values({ id: ids.job(), accountId, type: "sequence.step", payload: { enrollmentId: row!.id }, runAt: nextAt, maxAttempts: 5 });
    return row!;
  }
  const senders = await resolveSenders(accountId, seq.domainId, seq.senders);
  const [n] = await db.select({ n: count() }).from(enrollments).where(eq(enrollments.sequenceId, seq.id));
  const [row] = await db.insert(enrollments).values({ id: ids.enrollment(), sequenceId: seq.id, accountId, contactId: contact.id, sender: pickSender(senders, n?.n ?? 0).address, nextAt }).returning();
  await db.insert(jobs).values({ id: ids.job(), accountId, type: "sequence.step", payload: { enrollmentId: row!.id }, runAt: nextAt, maxAttempts: 5 });
  return row!;
}

/** The contact's enrollment in the sequence while it is still running, if any. */
export function activeEnrollment(sequenceId: string, contactId: string): Promise<Enrollment | undefined> {
  return db.query.enrollments.findFirst({ where: and(eq(enrollments.sequenceId, sequenceId), eq(enrollments.contactId, contactId), eq(enrollments.status, "active")) });
}

/** Ends an enrollment and drops its pending step. */
export async function exit(enrollmentId: string, status: Exclude<Enrollment["status"], "active">): Promise<void> {
  await db.update(enrollments).set({ status, nextAt: null, endedAt: new Date() }).where(eq(enrollments.id, enrollmentId));
  await db.update(jobs).set({ status: "done" }).where(and(eq(jobs.status, "pending"), eq(jobs.type, "sequence.step"), sql`${jobs.payload}->>'enrollmentId' = ${enrollmentId}`));
}

/** Runs the enrollment's current step. Called by the jobs runner at `nextAt`. */
export async function runStep(enrollmentId: string): Promise<void> {
  const e = await db.query.enrollments.findFirst({ where: eq(enrollments.id, enrollmentId) });
  if (!e || e.status !== "active") return;
  const seq = await db.query.sequences.findFirst({ where: eq(sequences.id, e.sequenceId) });
  const contact = await db.query.contacts.findFirst({ where: eq(contacts.id, e.contactId) });
  if (!seq || !contact) return exit(e.id, "exited");
  if (seq.status === "paused") {
    // Try again in an hour; the enrollment keeps its place.
    await db.insert(jobs).values({ id: ids.job(), accountId: e.accountId, type: "sequence.step", payload: { enrollmentId: e.id }, runAt: new Date(Date.now() + 3_600_000), maxAttempts: 5 });
    return;
  }
  if (seq.stopOnUnsubscribe && contact.unsubscribedAt) return exit(e.id, "exited");
  if (seq.exitOnLeave && !(await inAudience(seq, contact.id))) return exit(e.id, "exited");
  const steps = await listSteps(seq.id);
  const step = steps[e.step - 1];
  if (!step) return exit(e.id, "completed");

  const account = await db.query.accounts.findFirst({ where: (a, { eq }) => eq(a.id, e.accountId) });
  const domain = await getDomain(e.accountId, seq.domainId);
  if (!account) return;
  if (ext.mayRun && !(await ext.mayRun(account))) {
    // An extension is holding this account's sends: the enrollment keeps its place; look again in an hour.
    await db.insert(jobs).values({ id: ids.job(), accountId: e.accountId, type: "sequence.step", payload: { enrollmentId: e.id }, runAt: new Date(Date.now() + 3_600_000), maxAttempts: 5 });
    return;
  }
  const senders = await resolveSenders(e.accountId, seq.domainId, seq.senders);
  const sender = senders.find((s) => s.address === e.sender) ?? senders[0]!;
  const base = await linkBaseFor(contact.domainId);
  const content = step.templateId ? await renderTemplate(e.accountId, step.templateId, contactVariables(contact, base), [], { raw: CONTACT_RAW }) : { subject: step.subject, html: step.body, text: undefined };
  const threaded = seq.mode === "sales" && e.step > 1 && e.firstMessageId;
  const subject = threaded ? `Re: ${e.firstSubject ?? ""}`.trim() : personalise(step.subject || content.subject, contact, base);
  let html = personaliseHtml(content.html ?? step.body, contact, base);
  const headers: Record<string, string> = {};
  if (seq.mode === "marketing") {
    html = withUnsubscribeFooter(html, contact, base);
    Object.assign(headers, await marketingHeaders(account, domain, contact));
  }
  if (threaded) Object.assign(headers, { "In-Reply-To": e.firstMessageId!, References: e.firstMessageId! });
  // The template's plain-text part goes out next to the HTML (multipart/alternative).
  const text = content.text && seq.mode === "marketing" ? withUnsubscribeText(content.text, contact, base) : content.text;

  let email;
  try {
    email = await emailService.send(account, {
      from: formatFrom(sender.address, domain.fromName), to: [contact.email], replyTo: sender.replyTo ? [sender.replyTo] : undefined,
      subject, html, text, headers, tags: { sequence: seq.id, sequence_step: step.id }, source: "sequence", sourceRef: seq.id,
    });
  } catch (err) {
    // A suppressed or unverified recipient ends the enrollment; anything else is retried by the runner.
    if (err instanceof ApiError && err.status === 400) return exit(e.id, "exited");
    // SES said "slow down": nothing is wrong with this contact, so the step waits a minute or two.
    if (/throttl|rate exceeded|too many requests/i.test(err instanceof Error ? err.message : String(err))) {
      await db.insert(jobs).values({ id: ids.job(), accountId: e.accountId, type: "sequence.step", payload: { enrollmentId: e.id }, runAt: new Date(Date.now() + 60_000 + Math.random() * 120_000), maxAttempts: 5 });
      return;
    }
    throw err;
  }
  await db.update(sequenceStepStats).set({ sent: sql`${sequenceStepStats.sent} + 1` }).where(eq(sequenceStepStats.stepId, step.id));
  await db.update(contacts).set({ lastEmailAt: new Date() }).where(eq(contacts.id, contact.id));

  const next = steps[e.step];
  const first = e.step === 1 ? { firstEmailId: email.id, firstSubject: subject, firstMessageId: email.sesMessageId ? `<${email.sesMessageId}@${email.region}.amazonses.com>` : null } : {};
  if (!next) {
    await db.update(enrollments).set({ ...first, step: e.step + 1, status: "completed", nextAt: null, endedAt: new Date() }).where(eq(enrollments.id, e.id));
    return;
  }
  const nextAt = dueAt(new Date(), next, seq.skipWeekends);
  await db.update(enrollments).set({ ...first, step: e.step + 1, nextAt }).where(eq(enrollments.id, e.id));
  await db.insert(jobs).values({ id: ids.job(), accountId: e.accountId, type: "sequence.step", payload: { enrollmentId: e.id }, runAt: nextAt, maxAttempts: 5 });
}

/** A reply from the contact to one of the sequence's senders ends every stop-on-reply enrollment. */
export async function onReply(domainId: string, fromEmail: string): Promise<void> {
  const contact = await db.query.contacts.findFirst({ where: and(eq(contacts.domainId, domainId), sql`lower(${contacts.email}) = ${fromEmail.toLowerCase()}`) });
  if (!contact) return;
  const rows = await db.select({ e: enrollments, s: sequences }).from(enrollments).innerJoin(sequences, eq(sequences.id, enrollments.sequenceId)).where(and(eq(enrollments.contactId, contact.id), eq(enrollments.status, "active"), eq(sequences.stopOnReply, true)));
  for (const { e } of rows) {
    await exit(e.id, "replied");
    const lastStep = (await listSteps(e.sequenceId))[Math.max(0, e.step - 2)];
    if (lastStep) await db.update(sequenceStepStats).set({ replied: sql`${sequenceStepStats.replied} + 1` }).where(eq(sequenceStepStats.stepId, lastStep.id));
  }
}

/** Open events on sequence emails feed the per-step counters. */
export async function onEmailOpened(email: { tags: Record<string, string> }): Promise<void> {
  const stepId = email.tags.sequence_step;
  if (stepId) await db.update(sequenceStepStats).set({ opened: sql`${sequenceStepStats.opened} + 1` }).where(eq(sequenceStepStats.stepId, stepId));
}

// ---------------------------------------------------------------------------
// Audience: the segment a sequence is for
// ---------------------------------------------------------------------------

export type AudienceGroup = "eligible" | "unsubscribed" | "suppressed" | "enrolled";

/** The segment the sequence is for, or null when it has none (or the segment was deleted). */
async function audienceSegment(seq: Sequence): Promise<Segment | null> {
  if (seq.triggerType !== "segment_joined" || !seq.triggerRef) return null;
  return getSegment(seq.accountId, seq.triggerRef).catch(() => null);
}

async function requireSegment(seq: Sequence): Promise<Segment> {
  const segment = await audienceSegment(seq);
  if (!segment) throw new ApiError(409, "no_segment", "choose a segment for this automation first");
  return segment;
}

/** Whether the contact still matches the sequence's segment. A sequence without one never removes anybody. */
async function inAudience(seq: Sequence, contactId: string): Promise<boolean> {
  const segment = await audienceSegment(seq);
  return !segment || contactMatches(contactId, segment.rules);
}

/**
 * Which group a matching contact falls in, first match wins. Written with plain table names
 * because it is also used as a selected column, where the query builder drops table qualifiers.
 */
const groupOf = (seq: Sequence) => sql<AudienceGroup>`(case
  when contacts.unsubscribed_at is not null then 'unsubscribed'
  when exists (select 1 from suppressions s where s.account_id = ${seq.accountId} and lower(s.email) = lower(contacts.email)) then 'suppressed'
  when exists (select 1 from enrollments en where en.sequence_id = ${seq.id} and en.contact_id = contacts.id) then 'enrolled'
  else 'eligible' end)`;

const matching = (seq: Sequence, segment: Segment) => and(eq(contacts.domainId, seq.domainId), rulesToSql(segment.rules));

/**
 * Milliseconds between two enrollments so the first step goes out at the sequence's sending
 * speed, or at `override` emails an hour when the caller names a rate.
 */
async function spacingMs(seq: Sequence, total: number, override?: number): Promise<number> {
  const perHour = override ?? speedPerHour(seq.speed, total);
  if (perHour !== null) return 3_600_000 / perHour;
  const domain = await getDomain(seq.accountId, seq.domainId);
  const rate = await readyRegion(seq.accountId, domain.region).then((r) => r.health?.maxSendRate ?? 14, () => 14);
  return 1_000 / sliceSize(rate);
}

/**
 * Who the sequence would email if everyone in its segment were enrolled now: the contacts that
 * match, less the unsubscribed, the suppressed and those already in the sequence.
 */
export async function audience(accountId: string, sequenceId: string) {
  const seq = await getSequence(accountId, sequenceId);
  const segment = await requireSegment(seq);
  const group = groupOf(seq);
  const rows = await db.select({ group, n: sql<number>`count(*)::int` }).from(contacts).where(matching(seq, segment)).groupBy(sql`1`);
  const n = (g: AudienceGroup) => rows.find((r) => r.group === g)?.n ?? 0;
  const willReceive = n("eligible");
  return {
    segment: { id: segment.id, name: segment.name },
    matching: rows.reduce((sum, r) => sum + r.n, 0),
    unsubscribed: n("unsubscribed"),
    suppressed: n("suppressed"),
    enrolled: n("enrolled"),
    willReceive,
    /** How long enrolling them all takes at the sequence's speed, in minutes. */
    minutes: willReceive ? Math.ceil((willReceive * (await spacingMs(seq, willReceive))) / 60_000) : 0,
  };
}

/** The contacts behind one of the audience numbers, oldest first. */
export async function audienceContacts(accountId: string, sequenceId: string, opts: { group: AudienceGroup; limit: number; offset: number }) {
  const seq = await getSequence(accountId, sequenceId);
  const segment = await requireSegment(seq);
  return db
    .select({ id: contacts.id, email: contacts.email, name: contacts.name })
    .from(contacts)
    .where(and(matching(seq, segment), sql`${groupOf(seq)} = ${opts.group}`))
    .orderBy(asc(contacts.createdAt), asc(contacts.id))
    .limit(opts.limit)
    .offset(opts.offset);
}

/**
 * Enrolls everyone in the sequence's segment who may be emailed and is not in the sequence yet.
 * First steps are spread out at the sequence's sending speed instead of all going out at once.
 */
export async function enrollAudience(accountId: string, sequenceId: string, opts: { perHour?: number } = {}): Promise<{ enrolled: number; finishesAt: string | null }> {
  const seq = await getSequence(accountId, sequenceId);
  if (seq.status === "draft") throw new ApiError(409, "sequence_draft", "activate the automation first");
  await ext.beforeUse?.(accountId, "Automations");
  const segment = await requireSegment(seq);
  if (!(await listSteps(seq.id)).length) throw new ApiError(409, "no_steps", "the automation has no steps");
  const total = (await eligibleContacts(seq, segment)).length;
  if (total <= ENROLL_INLINE_MAX) return enrollAudienceNow(accountId, sequenceId, opts);

  // Too many for one request: the job runner enrolls them, starting within a minute.
  const payload = { accountId, sequenceId, perHour: opts.perHour };
  const [queued] = await db.select({ id: jobs.id }).from(jobs)
    .where(and(eq(jobs.type, "sequence.enroll_audience"), inArray(jobs.status, ["pending", "running"]), sql`${jobs.payload}->>'sequenceId' = ${sequenceId}`)).limit(1);
  if (!queued) await db.insert(jobs).values({ id: ids.job(), accountId, type: "sequence.enroll_audience", payload, runAt: new Date(), maxAttempts: 3 });
  return { enrolled: total, finishesAt: new Date(Date.now() + total * (await spacingMs(seq, total, opts.perHour))).toISOString() };
}

/**
 * The contacts bulk enrollment would add, oldest first. The group is read as a column and
 * filtered here: with it in the WHERE clause the database takes minutes on a large segment.
 */
async function eligibleContacts(seq: Sequence, segment: Segment): Promise<Array<{ id: string }>> {
  const rows = await db.select({ id: contacts.id, createdAt: contacts.createdAt, group: groupOf(seq) }).from(contacts).where(matching(seq, segment));
  return rows
    .filter((r) => r.group === "eligible")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : 1));
}

/** Above this many contacts, `enrollAudience` hands the work to the job runner. */
const ENROLL_INLINE_MAX = 2_000;

/** The work of `enrollAudience`, done now. Safe to run again: whoever is already in is left alone. */
export async function enrollAudienceNow(accountId: string, sequenceId: string, opts: { perHour?: number } = {}): Promise<{ enrolled: number; finishesAt: string | null }> {
  const seq = await getSequence(accountId, sequenceId);
  if (seq.status === "draft") return { enrolled: 0, finishesAt: null };
  const segment = await requireSegment(seq);
  const steps = await listSteps(seq.id);
  if (!steps.length) return { enrolled: 0, finishesAt: null };
  const people = await eligibleContacts(seq, segment);
  if (!people.length) return { enrolled: 0, finishesAt: null };

  const senders = await resolveSenders(accountId, seq.domainId, seq.senders);
  const [already] = await db.select({ n: count() }).from(enrollments).where(eq(enrollments.sequenceId, seq.id));
  const spacing = await spacingMs(seq, people.length, opts.perHour);
  const start = Date.now();
  let enrolled = 0;
  let last: Date | null = null;
  for (let i = 0; i < people.length; i += 1_000) {
    const values = people.slice(i, i + 1_000).map((p, k) => ({
      id: ids.enrollment(), sequenceId: seq.id, accountId, contactId: p.id,
      sender: pickSender(senders, (already?.n ?? 0) + i + k).address,
      nextAt: dueAt(new Date(start + (i + k) * spacing), steps[0]!, seq.skipWeekends),
    }));
    // Someone enrolled by a trigger in the meantime keeps that enrollment.
    const rows = await db.insert(enrollments).values(values).onConflictDoNothing().returning({ id: enrollments.id, nextAt: enrollments.nextAt });
    if (!rows.length) continue;
    await db.insert(jobs).values(rows.map((r) => ({ id: ids.job(), accountId, type: "sequence.step", payload: { enrollmentId: r.id }, runAt: r.nextAt!, maxAttempts: 5 })));
    enrolled += rows.length;
    last = rows.reduce<Date>((max, r) => (r.nextAt! > max ? r.nextAt! : max), last ?? rows[0]!.nextAt!);
  }
  return { enrolled, finishesAt: last?.toISOString() ?? null };
}

/**
 * Sends the steps added since they finished to contacts who completed the sequence earlier.
 * Each continues after the new step's delay, counted from when they finished, at the sequence's speed.
 */
export async function continueFinished(accountId: string, sequenceId: string): Promise<{ continued: number }> {
  const seq = await getSequence(accountId, sequenceId);
  if (seq.status === "draft") throw new ApiError(409, "sequence_draft", "activate the automation first");
  await ext.beforeUse?.(accountId, "Automations");
  const steps = await listSteps(seq.id);
  const rows = await db.query.enrollments.findMany({ where: and(eq(enrollments.sequenceId, seq.id), eq(enrollments.status, "completed"), lte(enrollments.step, steps.length)), orderBy: asc(enrollments.endedAt) });
  if (!rows.length) return { continued: 0 };
  const spacing = await spacingMs(seq, rows.length);
  const start = Date.now();
  let continued = 0;
  for (let i = 0; i < rows.length; i += 1_000) {
    const due = new Map(rows.slice(i, i + 1_000).map((e, k) => [e.id, new Date(Math.max(dueAt(e.endedAt ?? new Date(), steps[e.step - 1]!, seq.skipWeekends).getTime(), start + (i + k) * spacing))]));
    const values = sql.join([...due].map(([id, at]) => sql`(${id}, ${at.toISOString()}::timestamptz)`), sql`, `);
    // One statement per thousand; an enrollment that changed in the meantime is left alone.
    const updated = await db.execute<{ id: string }>(sql`update enrollments e set status = 'active', next_at = v.next_at, ended_at = null from (values ${values}) as v(id, next_at) where e.id = v.id and e.status = 'completed' returning e.id`);
    const done = [...updated].map((r) => r.id);
    if (!done.length) continue;
    await db.insert(jobs).values(done.map((id) => ({ id: ids.job(), accountId, type: "sequence.step", payload: { enrollmentId: id }, runAt: due.get(id)!, maxAttempts: 5 })));
    continued += done.length;
  }
  return { continued };
}

// ---------------------------------------------------------------------------
// Triggers
// ---------------------------------------------------------------------------

async function activeWithTrigger(domainId: string, trigger: Sequence["triggerType"], ref?: string): Promise<Sequence[]> {
  return db.query.sequences.findMany({ where: and(eq(sequences.domainId, domainId), eq(sequences.status, "active"), eq(sequences.triggerType, trigger), ref ? eq(sequences.triggerRef, ref) : undefined) });
}

async function enrollQuietly(seq: Sequence, contact: Contact): Promise<void> {
  try {
    await enroll(seq.accountId, seq.id, contact.id);
  } catch (err) {
    console.error(`trigger for ${seq.id} failed`, err instanceof Error ? err.message : err);
  }
}

/** A contact who now matches a running sequence's segment joins it; one who stopped matching leaves it, when the sequence says so. */
async function evaluateSegments(contact: Contact): Promise<void> {
  const rows = await db.query.sequences.findMany({ where: and(eq(sequences.domainId, contact.domainId), ne(sequences.status, "draft"), eq(sequences.triggerType, "segment_joined")) });
  for (const seq of rows) {
    const segment = await audienceSegment(seq);
    if (!segment) continue;
    if (await contactMatches(contact.id, segment.rules)) {
      if (seq.status === "active") await enrollQuietly(seq, contact);
    } else if (seq.exitOnLeave) {
      const row = await activeEnrollment(seq.id, contact.id);
      if (row) await exit(row.id, "exited");
    }
  }
}

/** Subscribes the sequence triggers to contact and inbox events. Called once at startup. */
export function registerTriggers(): void {
  on("contact.created", async ({ contact }) => {
    for (const seq of await activeWithTrigger(contact.domainId, "contact_created")) await enrollQuietly(seq, contact);
    await evaluateSegments(contact);
  });
  on("contact.topics_added", async ({ contact, topicIds }) => {
    for (const topicId of topicIds) for (const seq of await activeWithTrigger(contact.domainId, "topic_subscribed", topicId)) await enrollQuietly(seq, contact);
  });
  on("contact.updated", async ({ contact }) => evaluateSegments(contact));
  on("contact.unsubscribed", async ({ contact }) => {
    const rows = await db.select({ e: enrollments }).from(enrollments).innerJoin(sequences, eq(sequences.id, enrollments.sequenceId)).where(and(eq(enrollments.contactId, contact.id), eq(enrollments.status, "active"), eq(sequences.stopOnUnsubscribe, true)));
    for (const { e } of rows) await exit(e.id, "exited");
  });
  on("inbound.received", async ({ domainId, from }) => onReply(domainId, from));
}

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

export async function serializeSequence(seq: Sequence) {
  const steps = await listSteps(seq.id);
  const statRows = steps.length ? await db.query.sequenceStepStats.findMany({ where: inArray(sequenceStepStats.stepId, steps.map((s) => s.id)) }) : [];
  const [counts] = await db
    .select({
      enrolled: sql<number>`count(*)::int`,
      active: sql<number>`count(*) filter (where ${enrollments.status} = 'active')::int`,
      completed: sql<number>`count(*) filter (where ${enrollments.status} = 'completed')::int`,
      replied: sql<number>`count(*) filter (where ${enrollments.status} = 'replied')::int`,
      waiting: sql<number>`count(*) filter (where ${enrollments.status} = 'completed' and ${enrollments.step} <= ${steps.length})::int`,
    })
    .from(enrollments)
    .where(eq(enrollments.sequenceId, seq.id));
  return {
    id: seq.id,
    domainId: seq.domainId,
    name: seq.name,
    status: seq.status,
    senders: seq.senders,
    speed: seq.speed,
    mode: seq.mode,
    triggerType: seq.triggerType,
    triggerRef: seq.triggerRef,
    stopOnReply: seq.stopOnReply,
    stopOnUnsubscribe: seq.stopOnUnsubscribe,
    skipWeekends: seq.skipWeekends,
    exitOnLeave: seq.exitOnLeave,
    enrolled: counts?.enrolled ?? 0,
    active: counts?.active ?? 0,
    completed: counts?.completed ?? 0,
    replied: counts?.replied ?? 0,
    /** Contacts who finished before the latest steps were added; `continueFinished` sends them the new steps. */
    waiting: counts?.waiting ?? 0,
    createdAt: seq.createdAt.toISOString(),
    steps: steps.map((s) => {
      const st = statRows.find((x) => x.stepId === s.id);
      return { id: s.id, delay: s.delay, delayUnit: s.delayUnit as DelayUnit, subject: s.subject, body: s.body, templateId: s.templateId, sent: st?.sent ?? 0, opened: st?.opened ?? 0, replied: st?.replied ?? 0 };
    }),
  };
}

export function serializeEnrollment(row: Awaited<ReturnType<typeof listEnrollments>>[number], stepCount: number) {
  return { id: row.e.id, contactId: row.e.contactId, name: row.name, email: row.email, sender: row.e.sender, step: Math.min(row.e.step, Math.max(stepCount, 1)), status: row.e.status, enrolledAt: row.e.enrolledAt.toISOString(), nextAt: row.e.nextAt?.toISOString() };
}

