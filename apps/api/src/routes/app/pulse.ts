import { Hono } from "hono";
import type { AppEnv } from "@/context";
import { isMailboxUser } from "@/auth/inbox-access";
import * as domains from "@/services/domains";
import { pulse } from "@/services/pulse";

/** What changed since the dashboard last looked; see services/pulse.ts. */
export const pulseRoutes = new Hono<AppEnv>().get("/pulse", async (c) => {
  const acc = c.get("account");
  const mailOnly = isMailboxUser(c.get("principal"));
  const domainId = c.req.query("domainId");
  // Only the account's own domain counts; anything else is treated as none.
  const domain = domainId && !mailOnly ? await domains.getDomain(acc.id, domainId).catch(() => null) : null;
  c.header("Cache-Control", "no-store");
  return c.json(await pulse(acc.id, domain?.id, mailOnly));
});
