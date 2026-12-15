import { and, asc, count, emails, eq, inboxMembers, inboxes, inArray, members, threads, users } from "@openses/db";
import type { Domain, Inbox } from "@openses/db";
import { canSee, inboxCondition, type InboxAccess } from "@/auth/inbox-access";
import { db } from "@/db";
import { receivingHost } from "@/lib/addresses";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { listDomains } from "./domains";

export interface InboxInput { address: string; name: string; signature?: string; replyTo?: string | null; notify?: boolean; private?: boolean }

const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/;

/** The main domain and its aliases; inboxes are mirrored by local part on every alias. */
export async function family(accountId: string, domainId: string): Promise<{ main: Domain; aliases: Domain[] }> {
  const all = await listDomains(accountId);
  const main = all.find((d) => d.id === domainId);
  if (!main) throw ApiError.notFound("domain");
  return { main, aliases: all.filter((d) => d.aliasOf === main.id) };
}

/** Inboxes of a domain; with `access`, only the ones it reaches. */
export function listInboxes(accountId: string, domainId: string, access?: InboxAccess): Promise<Inbox[]> {
  return db.query.inboxes.findMany({ where: and(eq(inboxes.accountId, accountId), eq(inboxes.domainId, domainId), access ? inboxCondition(access) : undefined), orderBy: asc(inboxes.createdAt) });
}

/** Every inbox the access reaches, across domains: a mailbox user's own inboxes. */
export function accessibleInboxes(accountId: string, access: InboxAccess): Promise<Inbox[]> {
  return db.query.inboxes.findMany({ where: and(eq(inboxes.accountId, accountId), inboxCondition(access)), orderBy: asc(inboxes.createdAt) });
}

/** An inbox the access reaches; private inboxes of other people are not found. */
export async function getVisibleInbox(accountId: string, id: string, access: InboxAccess): Promise<Inbox> {
  const row = await getInbox(accountId, id);
  if (!canSee(access, row.id)) throw ApiError.notFound("inbox");
  return row;
}

export async function getInbox(accountId: string, id: string): Promise<Inbox> {
  const row = await db.query.inboxes.findFirst({ where: and(eq(inboxes.id, id), eq(inboxes.accountId, accountId)) });
  if (!row) throw ApiError.notFound("inbox");
  return row;
}

export async function createInbox(accountId: string, domainId: string, input: InboxInput): Promise<Inbox> {
  const localPart = input.address.trim().toLowerCase().split("@")[0] ?? "";
  if (!LOCAL_PART.test(localPart)) throw ApiError.badRequest("invalid_address", `"${input.address}" is not a valid mailbox name`);
  const { main } = await family(accountId, domainId);
  if (main.aliasOf) throw ApiError.badRequest("alias_domain", "inboxes belong to the main domain; aliases mirror them");
  const existing = await db.query.inboxes.findFirst({ where: and(eq(inboxes.domainId, domainId), eq(inboxes.localPart, localPart)) });
  if (existing) throw new ApiError(409, "inbox_exists", `${localPart}@${main.name} already exists`);
  const [row] = await db.insert(inboxes).values({
    id: ids.inbox(), accountId, domainId, localPart, name: input.name.trim() || localPart, signature: input.signature ?? "", replyTo: input.replyTo || null, notify: input.notify ?? false, private: input.private ?? false,
  }).returning();
  return row!;
}

export async function updateInbox(accountId: string, id: string, patch: Partial<Omit<InboxInput, "address">>): Promise<Inbox> {
  await getInbox(accountId, id);
  const [row] = await db.update(inboxes).set({ name: patch.name, signature: patch.signature, replyTo: patch.replyTo === undefined ? undefined : patch.replyTo || null, notify: patch.notify, private: patch.private }).where(eq(inboxes.id, id)).returning();
  return row!;
}

export async function removeInbox(accountId: string, id: string): Promise<void> {
  await getInbox(accountId, id);
  await db.delete(inboxes).where(eq(inboxes.id, id));
}

/** People assigned to each inbox, for the inbox settings and the Members tab. */
export async function assignees(accountId: string, inboxIds?: string[]): Promise<Record<string, { userId: string; name: string; email: string; role: string }[]>> {
  const rows = await db.select({ inboxId: inboxMembers.inboxId, userId: users.id, name: users.name, email: users.email, role: members.role })
    .from(inboxMembers).innerJoin(users, eq(users.id, inboxMembers.userId))
    .innerJoin(members, and(eq(members.userId, inboxMembers.userId), eq(members.accountId, inboxMembers.accountId)))
    .where(and(eq(inboxMembers.accountId, accountId), inboxIds ? inArray(inboxMembers.inboxId, inboxIds.length ? inboxIds : ["none"]) : undefined));
  const out: Record<string, { userId: string; name: string; email: string; role: string }[]> = {};
  for (const r of rows) (out[r.inboxId] ??= []).push({ userId: r.userId, name: r.name, email: r.email, role: r.role });
  return out;
}

/** Replaces who an inbox is assigned to. Everyone listed must be a member of the account. */
export async function setAssignees(accountId: string, inboxId: string, userIds: string[]): Promise<void> {
  await getInbox(accountId, inboxId);
  const wanted = [...new Set(userIds)];
  if (wanted.length) {
    const found = await db.select({ userId: members.userId }).from(members).where(and(eq(members.accountId, accountId), inArray(members.userId, wanted)));
    if (found.length !== wanted.length) throw ApiError.badRequest("not_a_member", "everyone assigned to an inbox must be a member of the account");
  }
  await db.transaction(async (tx) => {
    await tx.delete(inboxMembers).where(eq(inboxMembers.inboxId, inboxId));
    if (wanted.length) await tx.insert(inboxMembers).values(wanted.map((userId) => ({ inboxId, userId, accountId }))).onConflictDoNothing();
  });
}

/** Gives a person inboxes (used when an invitation with inboxes is accepted). Unknown ids are skipped. */
export async function assign(accountId: string, userId: string, inboxIds: string[]): Promise<void> {
  if (!inboxIds.length) return;
  const rows = await db.select({ id: inboxes.id }).from(inboxes).where(and(eq(inboxes.accountId, accountId), inArray(inboxes.id, inboxIds)));
  if (rows.length) await db.insert(inboxMembers).values(rows.map((r) => ({ inboxId: r.id, userId, accountId }))).onConflictDoNothing();
}

/** Unread, non-archived threads per inbox. */
export async function unreadCounts(inboxIds: string[]): Promise<Record<string, number>> {
  if (!inboxIds.length) return {};
  const rows = await db.select({ inboxId: threads.inboxId, n: count() }).from(threads).where(and(inArray(threads.inboxId, inboxIds), eq(threads.unread, true), eq(threads.archived, false), eq(threads.spam, false))).groupBy(threads.inboxId);
  return Object.fromEntries(rows.map((r) => [r.inboxId, r.n]));
}

/** The inbox that owns an address on the main domain, one of its aliases or a receiving subdomain, if any. */
export async function inboxForAddress(accountId: string, address: string): Promise<{ inbox: Inbox; domain: Domain } | null> {
  const [localPart, host] = address.toLowerCase().split("@");
  if (!localPart || !host) return null;
  const all = await listDomains(accountId);
  const domain = all.find((d) => d.name === host) ?? all.find((d) => receivingHost(d) === host);
  if (!domain) return null;
  const mainId = domain.aliasOf ?? domain.id;
  const inbox = await db.query.inboxes.findFirst({ where: and(eq(inboxes.domainId, mainId), eq(inboxes.localPart, localPart)) });
  return inbox ? { inbox, domain } : null;
}

/**
 * Reply-To for mail an inbox sends from `from`: the inbox's own setting, else the address that
 * reaches the inbox. When the domain receives on a subdomain that is `support@mail.example.com`
 * for `support@example.com`, so replies come back here and not to the domain's own mail server.
 */
export function replyAddress(inbox: Inbox, from: string, family: Domain[]): string {
  if (inbox.replyTo) return inbox.replyTo;
  const [localPart, host] = from.toLowerCase().split("@");
  const domain = family.find((d) => d.name === host);
  return domain?.inbound && domain.inboundSubdomain ? `${localPart}@${receivingHost(domain)}` : from;
}

export function addressesOf(inbox: Inbox, main: Domain, aliases: Domain[]) {
  return { main: `${inbox.localPart}@${main.name}`, aliases: aliases.map((d) => ({ domainId: d.id, address: `${inbox.localPart}@${d.name}`, domain: d.name })) };
}

/**
 * Sender addresses grouped by inbox, plus other addresses the domain has sent from. Private
 * inboxes outside `access` are left out: their addresses belong to the people assigned to them.
 */
export async function senderGroups(accountId: string, domainId: string, access?: InboxAccess) {
  const { main, aliases } = await family(accountId, domainId);
  const rows = await listInboxes(accountId, main.id, access);
  const hidden = access ? (await listInboxes(accountId, main.id)).filter((i) => !canSee(access, i.id)) : [];
  const inboxAddresses = new Set<string>();
  const grouped = rows.map((i) => {
    const a = addressesOf(i, main, aliases);
    inboxAddresses.add(a.main);
    a.aliases.forEach((x) => inboxAddresses.add(x.address));
    return { id: i.id, name: i.name, main: a.main, aliases: a.aliases };
  });
  const used = await db.selectDistinct({ from: emails.from }).from(emails).where(inArray(emails.domainId, [main.id, ...aliases.map((d) => d.id)]));
  const hiddenLocal = new Set(hidden.map((i) => i.localPart));
  const hosts = new Set([main, ...aliases].map((d) => d.name));
  const other = used.map((r) => (r.from.match(/<([^>]+)>/)?.[1] ?? r.from).trim().toLowerCase())
    .filter((a) => !inboxAddresses.has(a) && !(hiddenLocal.has(a.split("@")[0] ?? "") && hosts.has(a.split("@")[1] ?? "")));
  return { inboxes: grouped, aliasDomains: aliases.map((d) => ({ id: d.id, name: d.name })), other: [...new Set(other)].sort() };
}

/** Everything the Send dialog can put in From: inbox addresses, past senders, two suggestions. */
export async function fromAddresses(accountId: string, domainId: string, access?: InboxAccess): Promise<string[]> {
  const g = await senderGroups(accountId, domainId, access);
  const { main } = await family(accountId, domainId);
  return [...new Set([...g.inboxes.flatMap((i) => [i.main, ...i.aliases.map((a) => a.address)]), ...g.other, `hi@${main.name}`, `no-reply@${main.name}`])];
}

/**
 * Refuses a From address that belongs to a private inbox the access does not reach: only the
 * people assigned to a private inbox send as it.
 */
export async function assertMaySendFrom(accountId: string, from: string, access: InboxAccess): Promise<void> {
  const address = (from.match(/<([^>]+)>/)?.[1] ?? from).trim().toLowerCase();
  const owner = await inboxForAddress(accountId, address);
  if (owner && !canSee(access, owner.inbox.id)) throw new ApiError(403, "private_inbox", `${address} is a private inbox; only the people assigned to it can send from it`);
}

export async function serializeInbox(row: Inbox, unread = 0) {
  const { main, aliases } = await family(row.accountId, row.domainId);
  const a = addressesOf(row, main, aliases);
  return {
    id: row.id,
    domainId: row.domainId,
    address: a.main,
    name: row.name,
    signature: row.signature,
    replyTo: row.replyTo,
    /** Where mail for this inbox arrives, when that is not the address itself. */
    receivingAddress: main.inbound && main.inboundSubdomain ? `${row.localPart}@${receivingHost(main)}` : null,
    aliases: a.aliases.map(({ domainId, address }) => ({ domainId, address })),
    notify: row.notify,
    private: row.private,
    createdAt: row.createdAt.toISOString(),
    unread,
  };
}

