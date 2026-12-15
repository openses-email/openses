import type { Account, ApiKey, Member, User } from "@openses/db";
import type { InboxAccess } from "@/auth/inbox-access";

/** What authentication puts on the Hono context. */
export type Principal =
  | { kind: "session"; user: User; account: Account; member: Member }
  | { kind: "api_key"; account: Account; apiKey: ApiKey };

export type AppEnv = {
  Variables: {
    principal: Principal;
    account: Account;
    /** Set on first use by `inboxAccess(c)`. */
    inboxAccess?: InboxAccess;
  };
};
