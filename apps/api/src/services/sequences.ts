import { ext } from "@/extensions";
import { and, asc, contacts, count, desc, enrollments, eq, inArray, jobs, sequenceStepStats, sequenceSteps, sequences, sql } from "@openses/db";
import type { Contact, Enrollment, Sequence, SequenceStep } from "@openses/db";
import { db } from "@/db";
import { on } from "@/lib/bus";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { getContact } from "./contacts";
import { getDomain } from "./domains";
import * as emailService from "./emails";
import { contactMatches, getSegment } from "./segments";
import { linkBaseFor } from "./link-domains";
import { CONTACT_RAW, contactVariables, formatFrom, marketingHeaders, personalise, personaliseHtml, pickSender, resolveSenders, withUnsubscribeFooter } from "./sending";
import { renderTemplate } from "./templates";

export type SequenceInput = Pick<Sequence, "name" | "senders" | "speed" | "mode" | "triggerType" | "triggerRef" | "stopOnReply" | "stopOnUnsubscribe" | "skipWeekends">;
export type StepInput = Partial<Pick<SequenceStep, "delay" | "delayUnit" | "subject" | "body" | "templateId">>;

// ---------------------------------------------------------------------------
// Sequences and steps
// ---------------------------------------------------------------------------

export function listSequences(accountId: string, domainId: string): Promise<Sequence[]> {
  return db.query.sequences.findMany({ where: and(eq(sequences.accountId, accountId), eq(sequences.domainId, domainId)), orderBy: desc(sequences.createdAt) });
}

export async function getSequence(accountId: string, id: string): Promise<Sequence> {
  const row = await db.query.sequences.findFirst({ where: and(eq(sequences.id, id), eq(sequences.accountId, accountId)) });
  if (!row) throw ApiError.notFound("sequence");
  return row;
}

export async function createSequence(accountId: string, domainId: string, input: SequenceInput): Promise<Sequence> {
  await ext.beforeUse?.(accountId, "Sequences");
  await getDomain(accountId, domainId);
  await resolveSenders(accountId, domainId, input.senders);
  const [row] = await db.insert(sequences).values({ id: ids.sequence(), accountId, domainId, ...input }).returning();
  return row!;
}

export async function updateSequence(accountId: string, id: string, patch: Partial<SequenceInput> & { status?: Sequence["status"] }): Promise<Sequence> {
  const current = await getSequence(accountId, id);
  // Pausing is always allowed; anything else needs a plan.
  if (!(Object.keys(patch).length === 1 && patch.status === "paused")) await ext.beforeUse?.(accountId, "Sequences");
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
  await ext.beforeUse?.(accountId, "Sequences");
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
export function dueAt(from: Date, step: SequenceStep, skipWeekends: boolean): Date {
  const ms = step.delay * (step.delayUnit === "hours" ? 3_600_000 : 86_400_000);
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
 */
export async function enroll(accountId: string, sequenceId: string, contactId: string): Promise<Enrollment | null> {
  const seq = await getSequence(accountId, sequenceId);
  const contact = await getContact(accountId, contactId);
  if (seq.status === "draft") throw new ApiError(409, "sequence_draft", "activate the sequence first");
  if (contact.domainId !== seq.domainId) throw ApiError.badRequest("wrong_domain", "the contact belongs to another domain");
  if (seq.stopOnUnsubscribe && contact.unsubscribedAt) return null;
  const steps = await listSteps(seq.id);
  if (!steps.length) throw new ApiError(409, "no_steps", "the sequence has no steps");
  const existing = await db.query.enrollments.findFirst({ where: and(eq(enrollments.sequenceId, seq.id), eq(enrollments.contactId, contact.id)) });
  if (existing) return null;
  const senders = await resolveSenders(accountId, seq.domainId, seq.senders);
  const [n] = await db.select({ n: count() }).from(enrollments).where(eq(enrollments.sequenceId, seq.id));
  const nextAt = dueAt(new Date(), steps[0]!, seq.skipWeekends);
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

  let email;
  try {
    email = await emailService.send(account, {
      from: formatFrom(sender.address, domain.fromName), to: [contact.email], replyTo: sender.replyTo ? [sender.replyTo] : undefined,
      subject, html, headers, tags: { sequence: seq.id, sequence_step: step.id }, source: "sequence", sourceRef: seq.id,
    });
  } catch (err) {
    // A suppressed or unverified recipient ends the enrollment; anything else is retried by the runner.
    if (err instanceof ApiError && err.status === 400) return exit(e.id, "exited");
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

async function evaluateSegments(contact: Contact): Promise<void> {
  for (const seq of await activeWithTrigger(contact.domainId, "segment_joined")) {
    if (!seq.triggerRef) continue;
    const segment = await getSegment(seq.accountId, seq.triggerRef).catch(() => null);
    if (segment && (await contactMatches(contact.id, segment.rules))) await enrollQuietly(seq, contact);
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
    enrolled: counts?.enrolled ?? 0,
    active: counts?.active ?? 0,
    completed: counts?.completed ?? 0,
    replied: counts?.replied ?? 0,
    createdAt: seq.createdAt.toISOString(),
    steps: steps.map((s) => {
      const st = statRows.find((x) => x.stepId === s.id);
      return { id: s.id, delay: s.delay, delayUnit: s.delayUnit as "hours" | "days", subject: s.subject, body: s.body, templateId: s.templateId, sent: st?.sent ?? 0, opened: st?.opened ?? 0, replied: st?.replied ?? 0 };
    }),
  };
}

export function serializeEnrollment(row: Awaited<ReturnType<typeof listEnrollments>>[number], stepCount: number) {
  return { id: row.e.id, contactId: row.e.contactId, name: row.name, email: row.email, sender: row.e.sender, step: Math.min(row.e.step, Math.max(stepCount, 1)), status: row.e.status, enrolledAt: row.e.enrolledAt.toISOString(), nextAt: row.e.nextAt?.toISOString() };
}

