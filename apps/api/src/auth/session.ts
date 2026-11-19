import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { accounts, and, eq, gte, members, sessions, users } from "@openses/db";
import { db } from "@/db";
import { env } from "@/env";
import { ids } from "@/lib/ids";
import type { Principal } from "@/context";

export const SESSION_COOKIE = "openses_session";
const SESSION_DAYS = 30;

export async function createSession(c: Context, userId: string): Promise<void> {
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  const sessionId = ids.session();
  await db.insert(sessions).values({ id: sessionId, userId, expiresAt });
  setCookie(c, SESSION_COOKIE, sessionId, {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "Lax",
    path: "/",
    domain: env.COOKIE_DOMAIN,
    expires: expiresAt,
  });
}

export async function destroySession(c: Context): Promise<void> {
  const sessionId = getCookie(c, SESSION_COOKIE);
  if (sessionId) await db.delete(sessions).where(eq(sessions.id, sessionId));
  deleteCookie(c, SESSION_COOKIE, { path: "/", domain: env.COOKIE_DOMAIN });
}

/**
 * Resolves the cookie to a user and their account. Users belong to exactly one account in
 * v1, so the first membership is the account.
 */
export async function principalFromSession(c: Context): Promise<Principal | null> {
  const sessionId = getCookie(c, SESSION_COOKIE);
  if (!sessionId) return null;
  const row = await db
    .select({ user: users, member: members, account: accounts })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(members, eq(members.userId, users.id))
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .where(and(eq(sessions.id, sessionId), gte(sessions.expiresAt, new Date())))
    .limit(1);
  const hit = row[0];
  if (!hit) return null;
  return { kind: "session", user: hit.user, member: hit.member, account: hit.account };
}
