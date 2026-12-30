import { sql } from "@openses/db";
import { db } from "@/db";

/**
 * A short fingerprint of each part of an account that changes without the person doing anything:
 * mail arriving or being handled by a teammate or an agent, email events, domains verifying,
 * campaigns sending, contacts arriving through the API. The dashboard asks for it every few
 * seconds and refreshes only the parts whose fingerprint moved, so nothing needs a page reload.
 * Each value is an md5 of a few aggregates read through indexes (threads by domain, the newest email
 * and event, the newest contact), so a tab polling every few seconds stays cheap. It says that
 * something changed, never what.
 */
export type Pulse = Partial<Record<"mail" | "email" | "domains" | "campaigns" | "contacts", string>>;

export async function pulse(accountId: string, domainId: string | undefined, mailOnly: boolean): Promise<Pulse> {
  const mail = sql`(select md5(concat_ws('|',
      count(*), count(*) filter (where unread), count(*) filter (where archived), count(*) filter (where spam), max(last_message_at),
      (select concat(count(*), max(updated_at)) from thread_drafts d where d.account_id = ${accountId})
    )) from threads t where t.domain_id in (select id from domains where account_id = ${accountId}))`;
  if (mailOnly) {
    const [row] = await db.execute<{ mail: string }>(sql`select ${mail} as mail`);
    return { mail: row!.mail };
  }
  const d = domainId ?? "";
  const [row] = await db.execute<Required<Pulse>>(sql`select
    ${mail} as mail,
    (select md5(concat_ws('|', (select max(created_at) from emails where domain_id = ${d}), (select max(last_event_at) from emails where domain_id = ${d})))) as email,
    (select md5(string_agg(concat_ws(':', id, status, dkim_status, mail_from_status, link_status), ',' order by id)) from domains where account_id = ${accountId}) as domains,
    (select md5(string_agg(concat_ws(':', id, status), ',' order by id)) from broadcasts where domain_id = ${d}) as campaigns,
    (select md5(coalesce(max(created_at)::text, '')) from contacts where domain_id = ${d}) as contacts`);
  return row!;
}
