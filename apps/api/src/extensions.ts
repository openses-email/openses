import type { Context, Hono } from "hono";
import type { Account, Invitation, User } from "@openses/db";
import type { AppEnv } from "@/context";

/**
 * Extension points. OpenSES runs complete without any of them: one team that signs in with
 * email and password, the first person to arrive owns it, everyone else joins through an
 * invitation link, and every feature is on.
 *
 * An add-on lives in `src/addons/<name>` with its own entry file, which imports the add-on and
 * then `lambda.ts` or `server.ts`. The add-on calls `extend()` before the app is created.
 */
export interface Extension {
  /** May someone without an invitation create an account? Default: only while nobody has. */
  signupOpen?(): boolean | Promise<boolean>;
  /** May this account use the process's own AWS credentials? Default: the instance's first account. */
  environmentAllowed?(accountId: string): boolean | Promise<boolean>;
  /** The ways this account may connect AWS. Default: the server's own credentials, or access keys. */
  connectionMethods?(accountId: string): Promise<("environment" | "role" | "keys")[]>;
  /** Extra fields on the connection the setup wizard receives. */
  connectionFields?(account: Account): Promise<Record<string, unknown>>;
  /** Sign-in methods to report to the login page. May turn `password` off and add its own. */
  loginMethods?(): Record<string, boolean>;
  /** Delivers an invitation itself (by email, say). Without it the inviter is given a link to pass on. */
  sendInvitation?(invitation: Invitation, account: Account, inviter: User): Promise<void>;
  /** A user was just created. `request` is the HTTP request that caused it, when there is one. */
  onSignup?(user: User, info: SignupInfo): Promise<void>;
  /** Something worth telling whoever runs the instance: a domain went live, AWS was connected. */
  notify?(title: string, fields: Record<string, string | number | null | undefined>, accountId?: string): Promise<void>;
  /** Called before every send; throw to refuse it. `source` is api, dashboard, inbox, broadcast or sequence. */
  beforeSend?(account: Account, source: string): Promise<void>;
  /** Called before a broadcast or sequence is created, changed or started; throw to refuse it. */
  beforeUse?(account: Account | string, feature: "Campaigns" | "Automations"): Promise<void>;
  /** Whether queued broadcast and sequence sends may go out now; false holds them for an hour. */
  mayRun?(account: Account): boolean | Promise<boolean>;
  /** Extra fields on the account the dashboard receives. */
  accountFields?(account: Account): Promise<Record<string, unknown>>;
  /** Routes under /api/app/auth, before the session check. */
  authRoutes?: Hono<AppEnv>;
  /** Routes under /api/app, behind the session check. */
  dashboardRoutes?: Hono<AppEnv>;
  /** Routes at the root of the API. */
  rootRoutes?: Hono<AppEnv>;
}

export type SignupInfo = { method: string; request?: Context; data?: unknown };

export const ext: Extension = {};

export function extend(extension: Extension): void {
  Object.assign(ext, extension);
}
