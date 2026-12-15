import { and, asc, eq, inArray, templates } from "@openses/db";
import type { Template } from "@openses/db";
import { db } from "@/db";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";

/** `{{name}}`, or `{{name|fallback}}` to use the fallback when the value is missing or empty. */
const VARIABLE = /{{\s*([a-zA-Z0-9_.]+)\s*(?:\|([^{}]*))?}}/g;

/** Variable names used in a set of strings, in order of first appearance. */
export function variablesIn(...parts: string[]): string[] {
  const seen = new Set<string>();
  for (const part of parts) for (const m of part.matchAll(VARIABLE)) seen.add(m[1]!);
  return [...seen];
}

/** Replaces `{{name}}` with the value; unknown variables become empty strings, or the `|fallback` when one is given. */
export function render(source: string, variables: Record<string, string>): string {
  return source.replace(VARIABLE, (_, name: string, fallback?: string) => variables[name] || (fallback?.trim() ?? ""));
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/**
 * `render` for an HTML body whose values come from contacts. A contact's name, company and
 * properties are written by whoever subscribed that address, so they go in as text, never as
 * markup. `raw` names the variables the server made itself (the unsubscribe links).
 */
export function renderHtml(source: string, variables: Record<string, string>, raw: readonly string[] = []): string {
  return source.replace(VARIABLE, (_, name: string, fallback?: string) => {
    const value = variables[name];
    return value ? (raw.includes(name) ? value : escapeHtml(value)) : (fallback?.trim() ?? "");
  });
}

export interface TemplateInput { name: string; subject: string; html: string; text: string }

export function listTemplates(accountId: string, domainId: string): Promise<Template[]> {
  return db.query.templates.findMany({ where: and(eq(templates.accountId, accountId), eq(templates.domainId, domainId)), orderBy: asc(templates.name) });
}

export async function getTemplate(accountId: string, id: string): Promise<Template> {
  const row = await db.query.templates.findFirst({ where: and(eq(templates.id, id), eq(templates.accountId, accountId)) });
  if (!row) throw ApiError.notFound("template");
  return row;
}

export async function createTemplate(accountId: string, domainId: string, input: TemplateInput): Promise<Template> {
  const [row] = await db.insert(templates).values({ id: ids.template(), accountId, domainId, ...input, variables: variablesIn(input.subject, input.html, input.text) }).returning();
  return row!;
}

export async function updateTemplate(accountId: string, id: string, input: Partial<TemplateInput>): Promise<Template> {
  const current = await getTemplate(accountId, id);
  const next = { ...current, ...input };
  const [row] = await db.update(templates).set({ ...input, variables: variablesIn(next.subject, next.html, next.text) }).where(eq(templates.id, id)).returning();
  return row!;
}

export async function duplicateTemplate(accountId: string, id: string): Promise<Template> {
  const src = await getTemplate(accountId, id);
  return createTemplate(accountId, src.domainId, { name: `${src.name}-copy`, subject: src.subject, html: src.html, text: src.text });
}

export async function removeTemplate(accountId: string, id: string): Promise<void> {
  await getTemplate(accountId, id);
  await db.delete(templates).where(eq(templates.id, id));
}

/**
 * Subject and bodies of a template rendered with variables, for sends that reference one. The
 * reference is the template id, or its name within the sender's domain family (the API examples
 * use names). With `domainIds`, only templates of those domains are found, by id or by name.
 * Pass `contact` when the variables are a contact's fields: they are then escaped in the HTML.
 */
export async function renderTemplate(accountId: string, ref: string, variables: Record<string, string>, domainIds: string[] = [], contact?: { raw: readonly string[] }) {
  const family = domainIds.length ? inArray(templates.domainId, domainIds) : undefined;
  let t = await db.query.templates.findFirst({ where: and(eq(templates.id, ref), eq(templates.accountId, accountId), family) });
  if (!t && family) t = await db.query.templates.findFirst({ where: and(eq(templates.accountId, accountId), family, eq(templates.name, ref)) });
  if (!t) throw ApiError.notFound(`template "${ref}"`);
  // Variables passed by the sender's own API call are theirs to format. A contact's fields are not.
  const html = t.html ? (contact ? renderHtml(t.html, variables, contact.raw) : render(t.html, variables)) : undefined;
  return { id: t.id, subject: render(t.subject, variables), html, text: t.text ? render(t.text, variables) : undefined };
}

export function serializeTemplate(row: Template) {
  return {
    id: row.id,
    domainId: row.domainId,
    name: row.name,
    subject: row.subject,
    html: row.html,
    text: row.text,
    variables: row.variables,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
