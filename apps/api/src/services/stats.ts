import { and, apiKeys, contacts, count, desc, domains, emails, eq, gte, inArray, inboxes, isNotNull, isNull, members, or, sql, threads, webhooks } from "@openses/db";
import type { Account } from "@openses/db";
import { db } from "@/db";
import { notPrivateInboxMail } from "./emails";
import { threadCondition, type InboxAccess } from "@/auth/inbox-access";

export interface DayStat {
  day: string;
  sent: number;
  delivered: number;
  opened: number;
  bounced: number;
  complained: number;
}

/** A main domain plus its aliases: the set every per-domain page reads. */
export async function domainScope(accountId: string, domainId: string): Promise<string[]> {
  const rows = await db.query.domains.findMany({
    where: and(eq(domains.accountId, accountId), or(eq(domains.id, domainId), eq(domains.aliasOf, domainId))),
    columns: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Per-day counts for the last `days` days, derived from email status, oldest first. */
export async function dailyStats(domainIds: string[], days = 14): Promise<DayStat[]> {
  // `days` calendar days in UTC ending today.
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  since.setUTCDate(since.getUTCDate() - (days - 1));
  const rows = domainIds.length
    ? await db
        .select({
          day: sql<string>`to_char(${emails.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`,
          sent: sql<number>`count(*) filter (where ${emails.status} <> 'scheduled' and ${emails.status} <> 'canceled')::int`,
          delivered: sql<number>`count(*) filter (where ${emails.status} in ('delivered','opened','clicked'))::int`,
          opened: sql<number>`count(*) filter (where ${emails.status} in ('opened','clicked'))::int`,
          bounced: sql<number>`count(*) filter (where ${emails.status} = 'bounced')::int`,
          complained: sql<number>`count(*) filter (where ${emails.status} = 'complained')::int`,
        })
        .from(emails)
        .where(and(inArray(emails.domainId, domainIds), gte(emails.createdAt, since)))
        .groupBy(sql`1`)
    : [];
  const byDay = new Map(rows.map((r) => [r.day, r]));
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(since.getTime() + i * 86_400_000).toISOString().slice(0, 10);
    return byDay.get(day) ?? { day, sent: 0, delivered: 0, opened: 0, bounced: 0, complained: 0 };
  });
}

/** Unread, non-archived threads across the domain scope, for the Overview's inbox badge. */
export async function unreadThreads(domainIds: string[], access: InboxAccess): Promise<number> {
  if (!domainIds.length) return 0;
  const [row] = await db.select({ n: count() }).from(threads).where(and(inArray(threads.domainId, domainIds), threadCondition(access), eq(threads.unread, true), eq(threads.archived, false), eq(threads.spam, false)));
  return row?.n ?? 0;
}

/** The four headline numbers: last 7 days against the 7 before. */
export function summarise(days: DayStat[], unread = 0) {
  const sum = (rows: DayStat[], k: keyof Omit<DayStat, "day">) => rows.reduce((a, r) => a + r[k], 0);
  const last = days.slice(-7);
  const prev = days.slice(-14, -7);
  const ratio = (a: number, b: number) => (b ? a / b : 0);
  const s = sum(last, "sent"), d = sum(last, "delivered"), o = sum(last, "opened"), b = sum(last, "bounced");
  const ps = sum(prev, "sent"), pd = sum(prev, "delivered"), po = sum(prev, "opened"), pb = sum(prev, "bounced");
  return {
    sent: s,
    sentDelta: ratio(s - ps, ps),
    deliveredRate: ratio(d, s),
    deliveredDelta: ratio(d, s) - ratio(pd, ps),
    openRate: ratio(o, d),
    openDelta: ratio(o, d) - ratio(po, pd),
    bounceRate: ratio(b, s),
    bounceDelta: ratio(b, s) - ratio(pb, ps),
    complaints: sum(last, "complained"),
    unread,
  };
}

/** The latest event of the most recently active emails, for the Overview activity list. */
export async function recentActivity(domainIds: string[], limit = 12) {
  if (!domainIds.length) return [];
  const rows = await db.select().from(emails).where(and(inArray(emails.domainId, domainIds), isNotNull(emails.lastEventAt), notPrivateInboxMail)).orderBy(desc(emails.lastEventAt)).limit(limit);
  return rows.flatMap((r) => {
    const last = r.timeline.findLast((e) => !e.automatic);
    if (!last) return [];
    return [{ id: `${r.id}:${r.timeline.lastIndexOf(last)}`, domainId: r.domainId, type: last.type, at: last.at, text: `${last.type.replace("_", " ")} · ${r.to[0] ?? ""} · ${r.subject}`, href: `/emails/${r.id}` }];
  });
}

export async function sentLast30Days(accountId: string): Promise<Record<string, number>> {
  const rows = await db
    .select({ domainId: emails.domainId, n: sql<number>`count(*)::int` })
    .from(emails)
    .where(and(eq(emails.accountId, accountId), gte(emails.createdAt, new Date(Date.now() - 30 * 86_400_000))))
    .groupBy(emails.domainId);
  return Object.fromEntries(rows.map((r) => [r.domainId, r.n]));
}

export async function checklist(account: Account, domainId: string) {
  const domain = await db.query.domains.findFirst({ where: and(eq(domains.id, domainId), eq(domains.accountId, account.id)) });
  const [key, email, webhook, inbox] = await Promise.all([
    db.query.apiKeys.findFirst({ where: and(eq(apiKeys.accountId, account.id), isNull(apiKeys.revokedAt), or(isNull(apiKeys.domainId), eq(apiKeys.domainId, domainId))) }),
    db.query.emails.findFirst({ where: and(eq(emails.accountId, account.id), eq(emails.domainId, domainId)) }),
    db.query.webhooks.findFirst({ where: and(eq(webhooks.accountId, account.id), eq(webhooks.active, true)) }),
    db.query.inboxes.findFirst({ where: eq(inboxes.domainId, domainId) }),
  ]);
  return {
    domainVerified: domain?.status === "verified",
    apiKey: !!key,
    firstEmail: !!email,
    webhook: !!webhook,
    // Only asked for when the Inbox module is on.
    inbox: !account.modules.inbox || !!inbox,
    dismissed: false,
  };
}

/** Account-wide usage for Settings › Plan. Plan limits are not enforced, so none are reported. */
export async function accountUsage(accountId: string) {
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const n = (rows: { n: number }[]) => Number(rows[0]?.n ?? 0);
  const [sent, inboxCount, contactCount, memberCount] = await Promise.all([
    db.select({ n: count() }).from(emails).where(and(eq(emails.accountId, accountId), gte(emails.createdAt, monthStart))),
    db.select({ n: count() }).from(inboxes).where(eq(inboxes.accountId, accountId)),
    db.select({ n: count() }).from(contacts).where(eq(contacts.accountId, accountId)),
    db.select({ n: count() }).from(members).where(eq(members.accountId, accountId)),
  ]);
  return { emailsThisMonth: n(sent), inboxes: n(inboxCount), contacts: n(contactCount), members: n(memberCount) };
}
