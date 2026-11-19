import { z } from "zod";
import { ApiError } from "@/lib/errors";
import * as domains from "@/services/domains";
import * as regions from "@/services/regions";
import * as stats from "@/services/stats";
import { allowedDomains } from "@/auth/scope";
import { READ, tool } from "./tool";

/** Health older than this is fetched from SES again before it is reported. */
const HEALTH_MAX_AGE_MS = 10 * 60_000;

export const accountTools = [
  tool({
    name: "domains_status",
    title: "Domain status",
    description: "The account's domains with verification state and the DNS records each one needs, with whether each record was found.",
    kind: "read",
    access: READ,
    input: z.object({ domain: z.string().optional().describe("One domain name; all domains otherwise") }),
    run: async (ctx, a) => {
      const all = await allowedDomains(ctx);
      const rows = a.domain ? all.filter((d) => d.name === a.domain!.trim().toLowerCase()) : all;
      if (a.domain && !rows.length) throw ApiError.badRequest("domain_not_found", `${a.domain} is not a domain this key can use`);
      return {
        domains: rows.map((d) => {
          const s = domains.serializeDomain(d);
          return { name: s.name, region: s.region, status: s.status, dkim: s.dkim, mail_from: s.mailFrom, dmarc: s.dmarc, receiving: s.inbound, receiving_domain: s.inbound ? s.inboundDomain : null, alias_of: all.find((m) => m.id === s.aliasOf)?.name ?? null, last_checked_at: s.lastCheckedAt, records: s.records };
        }),
      };
    },
  }),
  tool({
    name: "account_health",
    title: "Account health",
    description: "Sending health per enabled SES region, read from Amazon SES: sandbox, daily quota, bounce and complaint rates, and ses_sent_last_24h, which counts everything the AWS account sent through SES, also outside OpenSES. `usage` counts what OpenSES itself holds: emails sent through it this calendar month, inboxes and contacts.",
    kind: "read",
    access: READ,
    input: z.object({}),
    run: async (ctx) => {
      const [rows, usage] = await Promise.all([regions.listRegions(ctx.account.id), stats.accountUsage(ctx.account.id)]);
      const fresh = await Promise.all(rows.map(async (r) => {
        const age = r.health?.checkedAt ? Date.now() - Date.parse(r.health.checkedAt) : Infinity;
        if (r.status !== "ready" || age < HEALTH_MAX_AGE_MS) return r;
        // SES being unreachable should not hide the last known numbers.
        return regions.refreshHealth(ctx.account.id, r.region).catch(() => r);
      }));
      return {
        regions: fresh.map((r) => {
          const s = regions.serializeRegion(r.region, r);
          return { region: s.id, status: s.status, error: s.error, sandbox: s.sandbox, quota_per_day: s.quotaPerDay, ses_sent_last_24h: s.sentToday, max_send_rate: s.maxRate, bounce_rate: s.bounceRate, complaint_rate: s.complaintRate, checked_at: r.health?.checkedAt ?? null };
        }),
        usage: { emails_this_month: usage.emailsThisMonth, inboxes: usage.inboxes, contacts: usage.contacts },
      };
    },
  }),
];
