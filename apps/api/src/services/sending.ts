import type { Account, Contact, Domain } from "@openses/db";
import { ApiError } from "@/lib/errors";
import { unsubscribeHeaders, unsubscribeUrl } from "@/lib/unsubscribe";
import { addressOf } from "./emails";
import { family, inboxForAddress, replyAddress } from "./inboxes";
import { render, renderHtml } from "./templates";
import { getSettings } from "./unsubscribe";
import { linkBaseFor } from "./link-domains";

export type Speed = "auto" | "warmup" | "steady" | "fast";

/**
 * Total emails per hour for a send. Mirrors the dashboard's `speedPerHour`: null means "as fast
 * as the region's SES rate allows".
 */
export function speedPerHour(speed: Speed, recipients: number): number | null {
  switch (speed) {
    case "fast": return null;
    case "warmup": return 100 / 24;
    case "steady": return 1_000;
    case "auto": return recipients <= 1_000 ? null : recipients <= 5_000 ? 2_000 : recipients <= 20_000 ? 3_000 : 4_000;
  }
}

/** A tick sends for at most this long, so it is done before the next minute's tick starts. */
export const TICK_SEND_MS = 50_000;

/** Emails sent side by side each second: 80% of the region's SES rate, leaving room for other mail. */
export function sliceSize(maxSendRate: number): number {
  return Math.max(1, Math.floor(Math.max(maxSendRate, 1) * 0.8));
}

/** How many emails one runner tick (every minute) may send. */
export function batchSize(speed: Speed, recipients: number, maxSendRate: number): number {
  const perHour = speedPerHour(speed, recipients);
  if (perHour === null) return sliceSize(maxSendRate) * (TICK_SEND_MS / 1_000);
  // Warmup sends about four an hour; send them as one small batch and let the runner pace the rest.
  return Math.max(1, Math.round(perHour / 60));
}

/**
 * When the next tick is due. Counted from when this tick started, less a few seconds, so the
 * time the batch took never pushes the next one past the following minute's runner.
 */
export function nextTick(started: number, minutes: number): Date {
  return new Date(Math.max(Date.now(), started + minutes * 60_000 - 5_000));
}

/** Minutes between runner ticks for this speed, so slow speeds do not wake every minute for nothing. */
export function tickMinutes(speed: Speed, recipients: number): number {
  const perHour = speedPerHour(speed, recipients);
  if (perHour === null || perHour >= 60) return 1;
  return Math.max(1, Math.round(60 / perHour));
}

export interface ResolvedSender { address: string; replyTo: string | null; inboxId: string | null }

/** Checks every sender belongs to the domain or an alias and attaches each inbox's reply-to. */
export async function resolveSenders(accountId: string, domainId: string, senders: string[]): Promise<ResolvedSender[]> {
  if (!senders.length) throw ApiError.badRequest("no_senders", "pick at least one sender address");
  const { main, aliases } = await family(accountId, domainId);
  const hosts = new Set([main, ...aliases].map((d) => d.name));
  const out: ResolvedSender[] = [];
  for (const raw of senders) {
    const address = addressOf(raw);
    const host = address.split("@")[1] ?? "";
    if (!hosts.has(host)) throw ApiError.badRequest("invalid_sender", `${address} is not on ${main.name} or one of its aliases`);
    const owner = await inboxForAddress(accountId, address);
    out.push({ address, replyTo: owner ? replyAddress(owner.inbox, address, [owner.domain]) : null, inboxId: owner?.inbox.id ?? null });
  }
  return out;
}

/** `{{name}}`, `{{first_name}}`, `{{email}}`, `{{company}}`, every property, and `{{unsubscribe_url}}`. */
export function personalise(source: string, contact: Contact, linkBase?: string): string {
  return render(source, contactVariables(contact, linkBase));
}

/** The contact variables the server builds itself; everything else is the contact's own data. */
export const CONTACT_RAW = ["unsubscribe_url", "unsubscribe_link"] as const;

/** `personalise` for an HTML body: the contact's fields go in as text, so they cannot add markup or links. */
export function personaliseHtml(source: string, contact: Contact, linkBase?: string): string {
  return renderHtml(source, contactVariables(contact, linkBase), CONTACT_RAW);
}

/** The placeholders a contact fills, for `personalise` and for rendering a template for that contact. */
export function contactVariables(contact: Contact, linkBase?: string): Record<string, string> {
  return {
    ...contact.properties,
    name: contact.name,
    first_name: contact.name.split(/\s+/)[0] ?? "",
    last_name: contact.name.split(/\s+/).slice(1).join(" "),
    email: contact.email,
    company: contact.company,
    unsubscribe_url: unsubscribeUrl(contact.id, linkBase),
    unsubscribe_link: unsubscribeUrl(contact.id, linkBase),
  };
}

/** Adds the unsubscribe link to the bottom of the HTML unless the template placed it itself. */
export function withUnsubscribeFooter(html: string, contact: Contact, linkBase?: string): string {
  if (html.includes(unsubscribeUrl(contact.id, linkBase))) return html;
  const footer = `<p style="font-size:12px;color:#888;text-align:center;margin-top:32px">You receive this because you subscribed. <a href="${unsubscribeUrl(contact.id, linkBase)}" style="color:#888">Unsubscribe or manage preferences</a>.</p>`;
  return html.includes("</body>") ? html.replace("</body>", `${footer}</body>`) : html + footer;
}

/** The same for a plain-text body: adds the unsubscribe line unless the text already carries the link. */
export function withUnsubscribeText(text: string, contact: Contact, linkBase?: string): string {
  const url = unsubscribeUrl(contact.id, linkBase);
  return text.includes(url) ? text : `${text.trimEnd()}\n\nUnsubscribe: ${url}`;
}

/** List-Unsubscribe headers when both the account and the domain want them. */
export async function marketingHeaders(account: Account, domain: Domain, contact: Contact): Promise<Record<string, string>> {
  const settings = await getSettings(account.id, domain.aliasOf ?? domain.id);
  return account.privacy.listUnsubscribe && settings.listUnsubscribeHeader ? unsubscribeHeaders(contact.id, await linkBaseFor(contact.domainId)) : {};
}

/** The address at index `i` of a round-robin over the senders. */
export function pickSender<T>(senders: T[], i: number): T {
  return senders[i % senders.length]!;
}

/** Display name + address, as SES wants it, when the domain has a default from name. */
export function formatFrom(address: string, fromName: string): string {
  return fromName ? `${fromName.replace(/[<>"]/g, "")} <${address}>` : address;
}
