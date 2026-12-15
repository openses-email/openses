import {
  accounts, apiKeys, awsConnections, awsRegions, broadcastRecipients, broadcasts, contacts, domains, emails, enrollments, eq, inboxes,
  members, messages, segments, sequences, sequenceSteps, sql, suppressions, templates, threads, topics, unsubscribeSettings, users, webhookDeliveries, webhooks, and, count,
} from "@openses/db";
import type { Account } from "@openses/db";
import { db } from "@/db";
import { ApiError } from "@/lib/errors";
import { notifyAccountEvent } from "./notify";
import { notPrivateInboxMail } from "./emails";


/**
 * Everything an account owns, as one JSON document, for portability (GDPR Art. 20) and for
 * leaving. Secrets are left out: sealed AWS keys, DKIM private keys, webhook secrets and API key
 * hashes cannot be exported, only their metadata.
 */
export async function exportAccount(account: Account) {
  const id = account.id;
  const [conn, regionRows, domainRows, keyRows, emailRows, webhookRows, deliveryRows, suppressionRows, inboxRows, threadRows, messageRows, topicRows, contactRows, segmentRows, unsubRows, templateRows, broadcastRows, recipientRows, sequenceRows, stepRows, enrollmentRows, memberRows] = await Promise.all([
    db.query.awsConnections.findFirst({ where: eq(awsConnections.accountId, id) }),
    db.query.awsRegions.findMany({ where: eq(awsRegions.accountId, id) }),
    db.query.domains.findMany({ where: eq(domains.accountId, id) }),
    db.query.apiKeys.findMany({ where: eq(apiKeys.accountId, id) }),
    db.select().from(emails).where(and(eq(emails.accountId, id), notPrivateInboxMail)),
    db.query.webhooks.findMany({ where: eq(webhooks.accountId, id) }),
    db.query.webhookDeliveries.findMany({ where: eq(webhookDeliveries.accountId, id) }),
    db.query.suppressions.findMany({ where: eq(suppressions.accountId, id) }),
    db.query.inboxes.findMany({ where: eq(inboxes.accountId, id) }),
    // Private inboxes' conversations belong to the people assigned to them and are not exported.
    db.select().from(threads).where(and(eq(threads.accountId, id), sql`${threads.inboxId} not in (select id from inboxes where private)`)),
    db.select().from(messages).where(and(eq(messages.accountId, id), sql`${messages.threadId} not in (select t.id from threads t join inboxes i on i.id = t.inbox_id where i.private)`)),
    db.query.topics.findMany({ where: eq(topics.accountId, id) }),
    db.query.contacts.findMany({ where: eq(contacts.accountId, id) }),
    db.query.segments.findMany({ where: eq(segments.accountId, id) }),
    db.query.unsubscribeSettings.findMany({ where: eq(unsubscribeSettings.accountId, id) }),
    db.query.templates.findMany({ where: eq(templates.accountId, id) }),
    db.query.broadcasts.findMany({ where: eq(broadcasts.accountId, id) }),
    db.query.broadcastRecipients.findMany({ where: eq(broadcastRecipients.accountId, id) }),
    db.query.sequences.findMany({ where: eq(sequences.accountId, id) }),
    db.query.sequenceSteps.findMany({ where: eq(sequenceSteps.accountId, id) }),
    db.query.enrollments.findMany({ where: eq(enrollments.accountId, id) }),
    db.select({ userId: members.userId, role: members.role, createdAt: members.createdAt, email: users.email, name: users.name }).from(members).innerJoin(users, eq(users.id, members.userId)).where(eq(members.accountId, id)),
  ]);
  const { secretAccessKeyEnc: _s, ...connection } = conn ?? ({} as Record<string, unknown>);
  return {
    format: "openses-export",
    version: 1,
    exportedAt: new Date().toISOString(),
    account: { id: account.id, name: account.name, timezone: account.timezone, modules: account.modules, privacy: account.privacy, createdAt: account.createdAt },
    members: memberRows,
    awsConnection: conn ? connection : null,
    regions: regionRows.map(({ ingestToken: _t, ...r }) => r),
    domains: domainRows.map(({ dkimPrivateKeyEnc: _k, ...d }) => d),
    apiKeys: keyRows.map(({ hash: _h, ...k }) => k),
    emails: emailRows,
    webhooks: webhookRows.map(({ secret: _s, ...w }) => w),
    webhookDeliveries: deliveryRows,
    suppressions: suppressionRows,
    inboxes: inboxRows,
    threads: threadRows,
    messages: messageRows,
    topics: topicRows,
    contacts: contactRows,
    segments: segmentRows,
    unsubscribeSettings: unsubRows,
    templates: templateRows,
    broadcasts: broadcastRows,
    broadcastRecipients: recipientRows,
    sequences: sequenceRows,
    sequenceSteps: stepRows,
    enrollments: enrollmentRows,
  };
}

/**
 * Deletes the account and everything it owns (every table cascades from accounts), then the
 * users who belonged only to it. Nothing in AWS is touched: identities, configuration sets,
 * topics and buckets stay with the customer, who paid for them.
 */
export async function deleteAccount(account: Account): Promise<void> {
  const memberRows = await db.query.members.findMany({ where: eq(members.accountId, account.id) });
  await notifyAccountEvent(account.id, "🗑 Account deleted", { Members: memberRows.length });
  await db.delete(accounts).where(eq(accounts.id, account.id));
  for (const m of memberRows) {
    const [other] = await db.select({ n: count() }).from(members).where(eq(members.userId, m.userId));
    if ((other?.n ?? 0) === 0) await db.delete(users).where(eq(users.id, m.userId));
  }
}

const REDACTED = "[removed]";

/**
 * Erases one email address from the account's records, for a right-to-erasure request from
 * one of the customer's own recipients. The contact row goes; the address is replaced in past
 * emails and received messages so the history keeps its shape. The suppression list keeps the
 * address on purpose: not emailing someone again is the one thing we must remember.
 */
export async function forgetAddress(accountId: string, rawEmail: string): Promise<{ contacts: number; emails: number; messages: number; threads: number }> {
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw ApiError.badRequest("invalid_email", "enter a valid email address");
  const own = await db.query.domains.findMany({ where: eq(domains.accountId, accountId), columns: { name: true } });
  if (own.some((d) => email.endsWith(`@${d.name}`))) throw ApiError.badRequest("own_address", "this is one of your own sending addresses; remove the inbox or domain instead");

  const deletedContacts = await db.delete(contacts).where(and(eq(contacts.accountId, accountId), sql`lower(${contacts.email}) = ${email}`)).returning({ id: contacts.id });

  // jsonb arrays of addresses: replace the element, case-insensitively, keeping display names out of it.
  const scrub = (col: unknown) => sql`(select coalesce(jsonb_agg(case when lower(v) = ${email} or lower(v) like ${`%<${email}>`} then ${REDACTED} else v end), '[]'::jsonb) from jsonb_array_elements_text(${col}) as v)`;
  const touchesEmail = sql`(${emails.to}::text ilike ${`%${email}%`} or ${emails.cc}::text ilike ${`%${email}%`} or ${emails.bcc}::text ilike ${`%${email}%`} or ${emails.replyTo}::text ilike ${`%${email}%`})`;
  const scrubbedEmails = await db.update(emails)
    .set({ to: scrub(emails.to), cc: scrub(emails.cc), bcc: scrub(emails.bcc), replyTo: scrub(emails.replyTo) })
    .where(and(eq(emails.accountId, accountId), touchesEmail)).returning({ id: emails.id });

  const scrubbedMessages = await db.update(messages)
    .set({ from: sql`case when lower(${messages.from}) = ${email} then ${REDACTED} else ${messages.from} end`, fromName: sql`case when lower(${messages.from}) = ${email} then '' else ${messages.fromName} end`, to: scrub(messages.to), cc: scrub(messages.cc) })
    .where(and(eq(messages.accountId, accountId), sql`(lower(${messages.from}) = ${email} or ${messages.to}::text ilike ${`%${email}%`} or ${messages.cc}::text ilike ${`%${email}%`})`)).returning({ id: messages.id });

  const scrubbedThreads = await db.update(threads)
    .set({ participantEmail: REDACTED, participantName: "" })
    .where(and(eq(threads.accountId, accountId), sql`lower(${threads.participantEmail}) = ${email}`)).returning({ id: threads.id });

  await db.update(broadcastRecipients).set({ email: REDACTED }).where(and(eq(broadcastRecipients.accountId, accountId), sql`lower(${broadcastRecipients.email}) = ${email}`));

  return { contacts: deletedContacts.length, emails: scrubbedEmails.length, messages: scrubbedMessages.length, threads: scrubbedThreads.length };
}
