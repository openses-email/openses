import { and, asc, count, emails, eq, inboxes, inArray, threads } from "@openses/db";
import type { Domain, Inbox } from "@openses/db";
import { db } from "@/db";
import { receivingHost } from "@/lib/addresses";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { listDomains } from "./domains";

export interface InboxInput { address: string; name: string; signature?: string; replyTo?: string | null; notify?: boolean }

const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/;

/** The main domain and its aliases; inboxes are mirrored by local part on every alias. */
export async function family(accountId: string, domainId: string): Promise<{ main: Domain; aliases: Domain[] }> {
  const all = await listDomains(accountId);
  const main = all.find((d) => d.id === domainId);
  if (!main) throw ApiError.notFound("domain");
  return { main, aliases: all.filter((d) => d.aliasOf === main.id) };
}

export function listInboxes(accountId: string, domainId: string): Promise<Inbox[]> {
  return db.query.inboxes.findMany({ where: and(eq(inboxes.accountId, accountId), eq(inboxes.domainId, domainId)), orderBy: asc(inboxes.createdAt) });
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
    id: ids.inbox(), accountId, domainId, localPart, name: input.name.trim() || localPart, signature: input.signature ?? "", replyTo: input.replyTo || null, notify: input.notify ?? false,
  }).returning();
  return row!;
}

export async function updateInbox(accountId: string, id: string, patch: Partial<Omit<InboxInput, "address">>): Promise<Inbox> {
  await getInbox(accountId, id);
  const [row] = await db.update(inboxes).set({ name: patch.name, signature: patch.signature, replyTo: patch.replyTo === undefined ? undefined : patch.replyTo || null, notify: patch.notify }).where(eq(inboxes.id, id)).returning();
  return row!;
}

export async function removeInbox(accountId: string, id: string): Promise<void> {
  await getInbox(accountId, id);
  await db.delete(inboxes).where(eq(inboxes.id, id));
}

/** Unread, non-archived threads per inbox. */
export async function unreadCounts(inboxIds: string[]): Promise<Record<string, number>> {
  if (!inboxIds.length) return {};
  const rows = await db.select({ inboxId: threads.inboxId, n: count() }).from(threads).where(and(inArray(threads.inboxId, inboxIds), eq(threads.unread, true), eq(threads.archived, false))).groupBy(threads.inboxId);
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

/** Sender addresses grouped by inbox, plus other addresses the domain has sent from. */
export async function senderGroups(accountId: string, domainId: string) {
  const { main, aliases } = await family(accountId, domainId);
  const rows = await listInboxes(accountId, main.id);
  const inboxAddresses = new Set<string>();
  const grouped = rows.map((i) => {
    const a = addressesOf(i, main, aliases);
    inboxAddresses.add(a.main);
    a.aliases.forEach((x) => inboxAddresses.add(x.address));
    return { id: i.id, name: i.name, main: a.main, aliases: a.aliases };
  });
  const used = await db.selectDistinct({ from: emails.from }).from(emails).where(inArray(emails.domainId, [main.id, ...aliases.map((d) => d.id)]));
  const other = used.map((r) => (r.from.match(/<([^>]+)>/)?.[1] ?? r.from).trim().toLowerCase()).filter((a) => !inboxAddresses.has(a));
  return { inboxes: grouped, aliasDomains: aliases.map((d) => ({ id: d.id, name: d.name })), other: [...new Set(other)].sort() };
}

/** Everything the Send dialog can put in From: inbox addresses, past senders, two suggestions. */
export async function fromAddresses(accountId: string, domainId: string): Promise<string[]> {
  const g = await senderGroups(accountId, domainId);
  const { main } = await family(accountId, domainId);
  return [...new Set([...g.inboxes.flatMap((i) => [i.main, ...i.aliases.map((a) => a.address)]), ...g.other, `hi@${main.name}`, `no-reply@${main.name}`])];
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
    createdAt: row.createdAt.toISOString(),
    unread,
  };
}

