import { accounts, eq, members, sql, users } from "@openses/db";
import type { Account, Modules, Privacy, User } from "@openses/db";
import { db } from "@/db";
import { hashPassword, verifyPassword } from "@/lib/crypto";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { ext } from "@/extensions";
import { assertSignupOpen } from "./signup";
import { loginMethods } from "./login";

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
}

/**
 * Creates the instance's first user and their account from an email and password. Everyone
 * after that joins through an invitation link (services/members.ts).
 */
export async function register(input: RegisterInput): Promise<User> {
  // Where an extension offers a sign-in that proves the address, accounts are made that way.
  if (loginMethods().code) throw new ApiError(403, "use_email_code", "create your account with the email code; passwords are for accounts that already have one");
  const email = input.email.trim().toLowerCase();
  await assertSignupOpen();
  const exists = await db.query.users.findFirst({ where: sql`lower(${users.email}) = ${email}` });
  if (exists) throw new ApiError(409, "email_taken", "an account with this email already exists");

  const created = await db.transaction(async (tx) => {
    const [user] = await tx.insert(users).values({ id: ids.user(), email, name: input.name.trim(), passwordHash: await hashPassword(input.password) }).returning();
    const [account] = await tx.insert(accounts).values({ id: ids.account(), name: input.name.trim() }).returning();
    await tx.insert(members).values({ accountId: account!.id, userId: user!.id, role: "owner" });
    return user!;
  });
  await ext.onSignup?.(created, { method: "password" });
  return created;
}

export async function authenticate(email: string, password: string): Promise<User> {
  const user = await db.query.users.findFirst({ where: sql`lower(${users.email}) = ${email.trim().toLowerCase()}` });
  if (!user?.passwordHash || !(await verifyPassword(password, user.passwordHash))) {
    throw ApiError.unauthorized("wrong email or password");
  }
  return user;
}

export interface AccountPatch {
  name?: string;
  timezone?: string;
  modules?: Partial<Modules>;
  privacy?: Partial<Privacy>;
  setupCompleted?: boolean;
}

export async function updateAccount(account: Account, patch: AccountPatch): Promise<Account> {
  const [row] = await db
    .update(accounts)
    .set({
      name: patch.name ?? account.name,
      timezone: patch.timezone ?? account.timezone,
      modules: { ...account.modules, ...patch.modules },
      privacy: { ...account.privacy, ...patch.privacy },
      setupCompletedAt: patch.setupCompleted ? account.setupCompletedAt ?? new Date() : account.setupCompletedAt,
    })
    .where(eq(accounts.id, account.id))
    .returning();
  return row!;
}

export async function serializeAccount(account: Account) {
  return {
    id: account.id,
    name: account.name,
    timezone: account.timezone,
    modules: account.modules,
    setupCompleted: !!account.setupCompletedAt,
    privacy: account.privacy,
    ...(await ext.accountFields?.(account)),
  };
}

export function serializeUser(user: User) {
  return { id: user.id, name: user.name, email: user.email, avatarUrl: user.avatarUrl ?? null, createdAt: user.createdAt.toISOString() };
}
