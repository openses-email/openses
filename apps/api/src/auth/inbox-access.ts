import type { Context } from "hono";
import { and, eq, inArray, inboxMembers, inboxes, notInArray, sql, threads } from "@openses/db";
import type { SQL } from "@openses/db";
import { db } from "@/db";
import type { AppEnv, Principal } from "@/context";
import { ApiError } from "@/lib/errors";

/**
 * Which inboxes a request may read and write from. Private inboxes are personal: only the people
 * assigned to them reach their threads, messages and attachments, and only they send from their
 * addresses. Owners and admins manage a private inbox (assign people, delete it) without reading it.
 *
 * - `mailbox` users reach the inboxes assigned to them and nothing else.
 * - other members, admins and owners reach every inbox that is not private, plus the private ones
 *   assigned to them.
 * - API keys (the public API and the MCP server) belong to the account, not to a person, so they
 *   never reach a private inbox.
 * - `system` is the server itself (inbound mail, jobs): everything.
 */
export interface InboxAccess {
  kind: "mailbox" | "member" | "key" | "system";
  /** Inbox ids assigned to the signed-in person. */
  assigned: string[];
  /** Private inbox ids this request may not reach (for `member` and `key`). */
  hidden: string[];
}

export const SYSTEM_ACCESS: InboxAccess = { kind: "system", assigned: [], hidden: [] };

/** Computes access for an authenticated principal. Two small queries per request. */
export async function accessFor(principal: Principal): Promise<InboxAccess> {
  if (principal.kind === "api_key") return keyAccess(principal);
  return userAccess(principal.account.id, principal.user.id, principal.member.role);
}

/** Access of one person of the account with the given role (also used outside requests, e.g. for push badges). */
export async function userAccess(accountId: string, userId: string, role: string): Promise<InboxAccess> {
  const [privateRows, mine] = await Promise.all([
    db.select({ id: inboxes.id }).from(inboxes).where(and(eq(inboxes.accountId, accountId), eq(inboxes.private, true))),
    db.select({ id: inboxMembers.inboxId }).from(inboxMembers).where(and(eq(inboxMembers.accountId, accountId), eq(inboxMembers.userId, userId))),
  ]);
  const assigned = mine.map((r) => r.id);
  if (role === "mailbox") return { kind: "mailbox", assigned, hidden: [] };
  return { kind: "member", assigned, hidden: privateRows.map((r) => r.id).filter((id) => !assigned.includes(id)) };
}

const MEMO = "inboxAccess" as const;

/** Access of the current request, computed once and kept on the context. */
export async function inboxAccess(c: Context<AppEnv>): Promise<InboxAccess> {
  const cached = c.get(MEMO);
  if (cached) return cached;
  const access = await accessFor(c.get("principal"));
  c.set(MEMO, access);
  return access;
}

export function canSee(access: InboxAccess, inboxId: string): boolean {
  if (access.kind === "system") return true;
  if (access.kind === "mailbox") return access.assigned.includes(inboxId);
  return !access.hidden.includes(inboxId);
}

/** 404 rather than 403, so a private inbox's existence is not confirmed to people outside it. */
export function assertSee(access: InboxAccess, inboxId: string, what = "thread"): void {
  if (!canSee(access, inboxId)) throw ApiError.notFound(what);
}

function condition(access: InboxAccess, column: typeof threads.inboxId | typeof inboxes.id): SQL | undefined {
  if (access.kind === "system") return undefined;
  if (access.kind === "mailbox") return access.assigned.length ? inArray(column, access.assigned) : sql`false`;
  return access.hidden.length ? notInArray(column, access.hidden) : undefined;
}

/** A `where` condition on threads limiting them to the inboxes this access reaches. */
export const threadCondition = (access: InboxAccess) => condition(access, threads.inboxId);
/** A `where` condition on inboxes limiting them to the ones this access reaches. */
export const inboxCondition = (access: InboxAccess) => condition(access, inboxes.id);

/** Mailbox users have the inbox and nothing else of the dashboard. */
export function isMailboxUser(principal: Principal): boolean {
  return principal.kind === "session" && principal.member.role === "mailbox";
}

/** Access of an API key (public API, MCP): every inbox that is not private. */
export async function keyAccess(scope: { account: { id: string } }): Promise<InboxAccess> {
  const rows = await db.select({ id: inboxes.id }).from(inboxes).where(and(eq(inboxes.accountId, scope.account.id), eq(inboxes.private, true)));
  return { kind: "key", assigned: [], hidden: rows.map((r) => r.id) };
}
