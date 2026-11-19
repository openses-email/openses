// Who may create an account. An OpenSES instance belongs to whoever deployed it: the first
// person to arrive creates the account and owns it, and everyone after that joins it through
// an invitation link (services/members.ts). An extension can open sign-up (see extensions.ts).
import { accounts, asc } from "@openses/db";
import { db } from "@/db";
import { ext } from "@/extensions";
import { ApiError } from "@/lib/errors";

async function hasUsers(): Promise<boolean> {
  return !!(await db.query.users.findFirst({ columns: { id: true } }));
}

/** Whether someone without an invitation can create an account right now. */
export async function signupOpen(): Promise<boolean> {
  return ext.signupOpen ? ext.signupOpen() : !(await hasUsers());
}

const closed = () => new ApiError(403, "signup_closed", "this instance is private; ask its owner for an invitation");

export async function assertSignupOpen(): Promise<void> {
  if (!(await signupOpen())) throw closed();
}

/** The instance's first account: the one that may use the server's own AWS credentials. */
export async function firstAccountId(): Promise<string | null> {
  const [row] = await db.select({ id: accounts.id }).from(accounts).orderBy(asc(accounts.createdAt), asc(accounts.id)).limit(1);
  return row?.id ?? null;
}
