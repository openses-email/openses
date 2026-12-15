import { Hono } from "hono";
import { z } from "zod";
import type { Domain, Inbox } from "@openses/db";
import type { AppEnv } from "@/context";
import { requireApiKey } from "@/auth/middleware";
import { acrossDomains, mainDomains, scopeOf, type Scope } from "@/auth/scope";
import { validate } from "@/lib/validate";
import * as inboxes from "@/services/inboxes";
import { keyAccess } from "@/auth/inbox-access";

/** Every inbox of the given main domains the key reaches (private inboxes never), with its address and domain name. */
export async function inboxesOf(scope: Scope, mains: Domain[]): Promise<{ inbox: Inbox; address: string; domain: string }[]> {
  const access = await keyAccess(scope);
  const rows = await acrossDomains(mains, (d) => inboxes.listInboxes(scope.account.id, d.id, access));
  return rows.map(({ row, domain }) => ({ inbox: row, address: `${row.localPart}@${domain}`, domain }));
}

/** `GET /v1/inboxes`: the addresses that receive mail, with unread conversation counts. */
export const v1Inboxes = new Hono<AppEnv>()
  .get("/", requireApiKey("read"), validate("query", z.object({ domain: z.string().optional() })), async (c) => {
    const scope = scopeOf(c);
    const rows = await inboxesOf(scope, await mainDomains(scope, c.req.valid("query").domain));
    const unread = await inboxes.unreadCounts(rows.map((r) => r.inbox.id));
    return c.json({ data: rows.map(({ inbox, address, domain }) => ({ id: inbox.id, address, name: inbox.name, domain, unread: unread[inbox.id] ?? 0 })) });
  });
