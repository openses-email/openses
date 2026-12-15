import { accounts, and, awsConnections, count, desc, domains, eq, gt, inboxMembers, invitations, lt, members, sql, users } from "@openses/db";
import type { Account, Invitation, Member, User } from "@openses/db";
import { db } from "@/db";
import { env } from "@/env";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { normaliseEmail } from "./login";
import { ext } from "@/extensions";
import { hashPassword, randomToken, sha256 } from "@/lib/crypto";
import { notifyAccountEvent } from "./notify";
import { assign, assignees } from "./inboxes";

const INVITE_DAYS = 14;
const RESEND_AFTER_MS = 60_000;

export type Role = "admin" | "member" | "mailbox";
const roleOf = (r: string): Role => (r === "owner" || r === "admin" ? "admin" : r === "mailbox" ? "mailbox" : "member");

/** Members first, then pending invitations (ids starting with `inv_`), as the Members tab lists them. */
export async function listMembers(accountId: string) {
  const [rows, pending, byInbox] = await Promise.all([
    db.select({ m: members, name: users.name, email: users.email }).from(members).innerJoin(users, eq(users.id, members.userId)).where(eq(members.accountId, accountId)),
    db.query.invitations.findMany({ where: and(eq(invitations.accountId, accountId), gt(invitations.expiresAt, new Date())), orderBy: desc(invitations.sentAt) }),
    assignees(accountId),
  ]);
  const inboxesOf = (userId: string) => Object.entries(byInbox).filter(([, people]) => people.some((p) => p.userId === userId)).map(([id]) => id);
  return [
    ...rows.map((r) => ({ id: r.m.userId, name: r.name, email: r.email, role: r.m.role, status: "active" as const, joinedAt: r.m.createdAt.toISOString(), inboxIds: inboxesOf(r.m.userId) })),
    ...pending.map((i) => ({ id: i.id, name: i.email, email: i.email, role: i.role, status: "invited" as const, joinedAt: i.sentAt.toISOString(), inboxIds: i.inboxIds })),
  ];
}

async function member(accountId: string, userId: string): Promise<Member> {
  const row = await db.query.members.findFirst({ where: and(eq(members.accountId, accountId), eq(members.userId, userId)) });
  if (!row) throw ApiError.notFound("member");
  return row;
}

async function invitation(accountId: string, id: string): Promise<Invitation> {
  const row = await db.query.invitations.findFirst({ where: and(eq(invitations.accountId, accountId), eq(invitations.id, id)) });
  if (!row) throw ApiError.notFound("invitation");
  return row;
}

export async function setRole(accountId: string, id: string, role: Role): Promise<void> {
  if (id.startsWith("inv_")) {
    await invitation(accountId, id);
    await db.update(invitations).set({ role }).where(eq(invitations.id, id));
    return;
  }
  const row = await member(accountId, id);
  if (row.role === "owner") throw new ApiError(409, "owner_role", "the owner's role cannot be changed");
  await db.update(members).set({ role }).where(and(eq(members.accountId, accountId), eq(members.userId, id)));
}

/** Removes a member, or withdraws a pending invitation. */
export async function remove(accountId: string, id: string): Promise<void> {
  if (id.startsWith("inv_")) {
    await invitation(accountId, id);
    await db.delete(invitations).where(eq(invitations.id, id));
    return;
  }
  const row = await member(accountId, id);
  if (row.role === "owner") throw new ApiError(409, "owner_role", "the owner cannot be removed");
  await db.delete(inboxMembers).where(and(eq(inboxMembers.accountId, accountId), eq(inboxMembers.userId, id)));
  await db.delete(members).where(and(eq(members.accountId, accountId), eq(members.userId, id)));
}

/**
 * An account nobody has set up yet: its only member is this user and it has no AWS connection
 * and no domains. Such an account can be given up when the user accepts an invitation.
 */
async function isEmptySoloAccount(accountId: string): Promise<boolean> {
  const [[m], [d], conn] = await Promise.all([
    db.select({ n: count() }).from(members).where(eq(members.accountId, accountId)),
    db.select({ n: count() }).from(domains).where(eq(domains.accountId, accountId)),
    db.query.awsConnections.findFirst({ where: eq(awsConnections.accountId, accountId), columns: { accountId: true } }),
  ]);
  return Number(m?.n) === 1 && Number(d?.n) === 0 && !conn;
}

/**
 * Creates (or renews) an invitation. The inviter gets a link to pass on, valid for two weeks:
 * whoever opens it chooses a password and joins. An extension may deliver it instead.
 */
export async function invite(account: Account, inviter: User, rawEmail: string, role: Role, inboxIds: string[] = []): Promise<{ invitation: Invitation; link: string | null }> {
  const email = normaliseEmail(rawEmail);

  const existing = await db.select({ accountId: members.accountId }).from(users).innerJoin(members, eq(members.userId, users.id))
    .where(sql`lower(${users.email}) = ${email}`).limit(1);
  if (existing[0]?.accountId === account.id) throw new ApiError(409, "already_member", "that person is already a member");
  if (existing[0] && !(await isEmptySoloAccount(existing[0].accountId))) {
    throw new ApiError(409, "has_account", "that address already uses OpenSES with its own account; a person can belong to one account for now");
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + INVITE_DAYS * 86_400_000);
  const token = randomToken(32);
  const [row] = await db.insert(invitations)
    .values({ id: ids.invitation(), accountId: account.id, email, role, inboxIds, invitedBy: inviter.id, tokenHash: sha256(token), sentAt: now, expiresAt })
    .onConflictDoUpdate({
      target: [invitations.accountId, invitations.email],
      set: { role, inboxIds, invitedBy: inviter.id, tokenHash: sha256(token), sentAt: now, expiresAt },
      setWhere: lt(invitations.sentAt, new Date(now.getTime() - RESEND_AFTER_MS)),
    })
    .returning();
  if (!row) throw new ApiError(429, "invite_recently_sent", "an invitation was made for that address a moment ago; wait a minute before making another");

  if (ext.sendInvitation) {
    await ext.sendInvitation(row, account, inviter);
    return { invitation: row, link: null };
  }
  return { invitation: row, link: `${env.APP_URL}/login?invite=${token}` };
}

/** Renews a pending invitation: a new link (the old one stops working) and two more weeks. */
export async function resend(account: Account, inviter: User, id: string): Promise<{ link: string | null }> {
  const row = await invitation(account.id, id);
  return { link: (await invite(account, inviter, row.email, roleOf(row.role), row.inboxIds)).link };
}

async function byToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return undefined;
  return db.query.invitations.findFirst({ where: and(eq(invitations.tokenHash, sha256(token)), gt(invitations.expiresAt, new Date())) });
}

const gone = () => new ApiError(404, "invitation_not_found", "this invitation link is not valid any more; ask for a new one");

/** What the invitation page shows before the person joins. */
export async function invitationByToken(token: string): Promise<{ account: string; email: string; role: Role }> {
  const inv = await byToken(token);
  const account = inv && (await db.query.accounts.findFirst({ where: eq(accounts.id, inv.accountId), columns: { name: true } }));
  if (!inv || !account) throw gone();
  return { account: account.name, email: inv.email, role: roleOf(inv.role) };
}

/** The invited person chooses a name and password and becomes a member. The link works once. */
export async function joinByToken(token: string, name: string, password: string): Promise<User> {
  const inv = await byToken(token);
  if (!inv) throw gone();
  const taken = await db.query.users.findFirst({ where: sql`lower(${users.email}) = ${inv.email}`, columns: { id: true } });
  if (taken) throw new ApiError(409, "email_taken", "this address already has a login here; sign in with it");
  const passwordHash = await hashPassword(password);
  const role = inv.role === "owner" ? "admin" : inv.role;
  const user = await db.transaction(async (tx) => {
    const [gone_] = await tx.delete(invitations).where(eq(invitations.id, inv.id)).returning({ id: invitations.id });
    if (!gone_) throw gone();
    // The owner gave this address the link, which stands in for proof of the address.
    const [created] = await tx.insert(users).values({ id: ids.user(), email: inv.email, name: name.trim() || inv.email.split("@")[0]!, passwordHash, emailVerifiedAt: new Date() }).returning();
    await tx.insert(members).values({ accountId: inv.accountId, userId: created!.id, role });
    return created!;
  });
  await assign(inv.accountId, user.id, inv.inboxIds);
  await notifyAccountEvent(inv.accountId, "🤝 Member joined", { Member: user.email, Role: role });
  return user;
}

/** The newest live invitation for the user's address that they could accept, if any. */
async function openInvitation(user: User) {
  if (!user.emailVerifiedAt) return null;
  const inv = await db.query.invitations.findFirst({
    where: and(sql`${invitations.email} = ${user.email.toLowerCase()}`, gt(invitations.expiresAt, new Date())),
    orderBy: desc(invitations.sentAt),
  });
  if (!inv) return null;
  const current = await db.query.members.findFirst({ where: eq(members.userId, user.id) });
  if (current?.accountId === inv.accountId) {
    await db.delete(invitations).where(eq(invitations.id, inv.id));
    return null;
  }
  // A person belongs to one account: someone whose own account is in use keeps it.
  if (current && !(await isEmptySoloAccount(current.accountId))) return null;
  return { inv, current };
}

/** What the dashboard asks the user about after sign-in: who invited them, to which account, as what. */
export async function pendingInvitation(user: User): Promise<{ id: string; account: string; invitedBy: string | null; role: Role } | null> {
  const open = await openInvitation(user);
  if (!open) return null;
  const [row] = await db.select({ account: accounts.name, inviter: users.email }).from(accounts).leftJoin(users, eq(users.id, open.inv.invitedBy ?? "")).where(eq(accounts.id, open.inv.accountId));
  if (!row) return null;
  return { id: open.inv.id, account: row.account, invitedBy: row.inviter, role: roleOf(open.inv.role) };
}

/** Turns the invitation down: it is removed and the user keeps their own account. */
export async function declineInvitation(user: User): Promise<void> {
  const open = await openInvitation(user);
  if (open) await db.delete(invitations).where(eq(invitations.id, open.inv.id));
}

/**
 * Joins the inviting account. Only ever called because the invited person said yes in the
 * dashboard: signing in never moves anyone into another account by itself. The user's own
 * account, which is empty or they could not have been invited, is given up.
 */
export async function acceptInvitation(user: User): Promise<void> {
  const open = await openInvitation(user);
  if (!open) throw new ApiError(404, "no_invitation", "there is no invitation to accept");
  const { inv, current } = open;
  await db.transaction(async (tx) => {
    if (current) await tx.delete(accounts).where(eq(accounts.id, current.accountId));
    await tx.insert(members).values({ accountId: inv.accountId, userId: user.id, role: inv.role === "owner" ? "admin" : inv.role }).onConflictDoNothing();
    await tx.delete(invitations).where(sql`${invitations.email} = ${inv.email}`);
  });
  await assign(inv.accountId, user.id, inv.inboxIds);
  await notifyAccountEvent(inv.accountId, "🤝 Member joined", { Member: user.email, Role: inv.role === "owner" ? "admin" : inv.role });
}
