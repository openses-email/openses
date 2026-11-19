import { accounts, eq, members } from "@openses/db";
import { db } from "@/db";
import { ext } from "@/extensions";
import { ApiError } from "@/lib/errors";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Which ways in this instance offers: email and password, unless an extension says otherwise. */
export function loginMethods(): { password: boolean } & Record<string, boolean> {
  return { password: true, ...ext.loginMethods?.() };
}

export function normaliseEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) throw ApiError.badRequest("invalid_email", "enter a valid email address");
  return email;
}

/** Whether the user's account finished setup; decides between the dashboard and the wizard after sign-in. */
export async function setupCompleted(userId: string): Promise<boolean> {
  const [row] = await db.select({ done: accounts.setupCompletedAt }).from(members).innerJoin(accounts, eq(accounts.id, members.accountId)).where(eq(members.userId, userId)).limit(1);
  return !!row?.done;
}

