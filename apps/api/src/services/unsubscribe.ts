import { eq, unsubscribeSettings } from "@openses/db";
import type { UnsubscribeSettings } from "@openses/db";
import { db } from "@/db";
import { contactIdFromToken } from "@/lib/unsubscribe";
import * as contacts from "./contacts";
import * as topics from "./topics";

export type UnsubscribeInput = Partial<Omit<UnsubscribeSettings, "domainId" | "accountId" | "createdAt" | "updatedAt">>;

/** Settings of the hosted page, with defaults until the domain saves its own. */
export async function getSettings(accountId: string, domainId: string): Promise<UnsubscribeSettings> {
  const row = await db.query.unsubscribeSettings.findFirst({ where: eq(unsubscribeSettings.domainId, domainId) });
  if (row) return row;
  const [created] = await db.insert(unsubscribeSettings).values({ domainId, accountId }).onConflictDoNothing().returning();
  return created ?? (await db.query.unsubscribeSettings.findFirst({ where: eq(unsubscribeSettings.domainId, domainId) }))!;
}

export async function saveSettings(accountId: string, domainId: string, patch: UnsubscribeInput): Promise<UnsubscribeSettings> {
  await getSettings(accountId, domainId);
  const [row] = await db.update(unsubscribeSettings).set(patch).where(eq(unsubscribeSettings.domainId, domainId)).returning();
  return row!;
}

export function serializeSettings(row: UnsubscribeSettings) {
  const { accountId: _a, createdAt: _c, updatedAt: _u, ...rest } = row;
  return rest;
}

/** What the public page needs for one token: the contact, its domain's settings and visible topics. */
export async function pageContext(token: string) {
  const contactId = contactIdFromToken(token);
  if (!contactId) return null;
  const contact = await db.query.contacts.findFirst({ where: (c, { eq }) => eq(c.id, contactId) });
  if (!contact) return null;
  const [settings, allTopics] = await Promise.all([getSettings(contact.accountId, contact.domainId), topics.listTopics(contact.accountId, contact.domainId)]);
  return { contact, settings, topics: allTopics.filter((t) => t.visible) };
}

/** Applies a choice made on the page: a new topic list, or everything off. */
export async function apply(token: string, choice: { all: true } | { topics: string[] }) {
  const ctx = await pageContext(token);
  if (!ctx) return null;
  if ("all" in choice) return contacts.unsubscribeAll(ctx.contact.accountId, ctx.contact.id);
  const allowed = new Set(ctx.topics.map((t) => t.id));
  const hidden = ctx.contact.topics.filter((t) => !allowed.has(t));
  const next = [...hidden, ...choice.topics.filter((t) => allowed.has(t))];
  if (!next.length) return contacts.unsubscribeAll(ctx.contact.accountId, ctx.contact.id);
  return contacts.updateContact(ctx.contact.accountId, ctx.contact.id, { topics: next });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** The hosted preference page. Plain HTML, no scripts, so it renders inside any mail client's browser. */
export function renderPage(ctx: NonNullable<Awaited<ReturnType<typeof pageContext>>>, state: "form" | "saved" | "unsubscribed"): string {
  const { contact, settings } = ctx;
  const topicRows = settings.allowTopics ? ctx.topics.map((t) => `
      <label class="row"><input type="checkbox" name="topics" value="${esc(t.id)}" ${contact.topics.includes(t.id) ? "checked" : ""}>
        <span><strong>${esc(t.name)}</strong>${t.description ? `<br><small>${esc(t.description)}</small>` : ""}</span></label>`).join("") : "";
  const message = state === "saved" ? `<p class="ok">Your preferences are saved.</p>` : state === "unsubscribed" ? `<p class="ok">You are unsubscribed from everything. You will only receive emails about your account.</p>` : "";
  const form = state === "form" || state === "saved" ? `
    <form method="post">
      ${topicRows ? `<div class="topics">${topicRows}</div><button class="primary" type="submit">Save preferences</button>` : ""}
      <button class="link" type="submit" name="all" value="1">Unsubscribe from everything</button>
    </form>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(settings.pageTitle)}</title>
<style>
  body{margin:0;background:#f6f6f4;font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1a1a1a}
  main{max-width:460px;margin:48px auto;background:#fff;border:1px solid #e6e6e2;border-radius:12px;padding:32px}
  img.logo{max-height:40px;margin-bottom:20px}
  h1{font-size:20px;margin:0 0 8px}p{margin:0 0 16px;color:#444}.ok{color:#15803d}
  .topics{display:grid;gap:10px;margin:16px 0}.row{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border:1px solid #e6e6e2;border-radius:8px}
  .row input{margin-top:4px}small{color:#666}
  button{font:inherit;cursor:pointer}.primary{width:100%;padding:10px;border:0;border-radius:8px;background:#1a1a1a;color:#fff;font-weight:600}
  .link{display:block;margin:16px auto 0;background:none;border:0;color:#666;text-decoration:underline}
  footer{margin-top:24px;font-size:12px;color:#888;text-align:center}
</style></head><body><main>
  ${settings.logoUrl ? `<img class="logo" src="${esc(settings.logoUrl)}" alt="">` : ""}
  <h1>${esc(settings.pageTitle)}</h1>
  <p>${esc(settings.pageText)}</p>
  <p><small>${esc(contact.email)}</small></p>
  ${message}${form}
  ${settings.footerText ? `<footer>${esc(settings.footerText)}</footer>` : ""}
</main></body></html>`;
}
