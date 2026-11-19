import type { Context } from "hono";
import type { Account, ApiKey, Domain } from "@openses/db";
import type { AppEnv } from "@/context";
import { ApiError } from "@/lib/errors";
import * as domains from "@/services/domains";
import { addressOf } from "@/services/emails";

/**
 * What an API key reaches. A key with `domainId` is limited to that domain and its aliases:
 * lists leave other domains out, rows of other domains are not found, and what applies to the
 * whole account is closed to it. The public API and the MCP server both go through here.
 */
export interface Scope { account: Account; apiKey: ApiKey }

/** The scope of the API key that authenticated the request. */
export function scopeOf(c: Context<AppEnv>): Scope {
  const principal = c.get("principal");
  if (principal.kind !== "api_key") throw ApiError.unauthorized("an API key is required");
  return { account: principal.account, apiKey: principal.apiKey };
}

/** The domains the key may use: all of the account's, or the key's domain and its aliases. */
export async function allowedDomains(scope: Scope): Promise<Domain[]> {
  const all = await domains.listDomains(scope.account.id);
  const only = scope.apiKey.domainId;
  return only ? all.filter((d) => d.id === only || d.aliasOf === only) : all;
}

const mainsOf = (all: Domain[]) => all.filter((d) => !d.aliasOf || !all.some((m) => m.id === d.aliasOf));

function named(all: Domain[], name: string): Domain {
  const hit = all.find((d) => d.name === name.trim().toLowerCase());
  if (!hit) throw ApiError.badRequest("domain_not_found", `${name} is not a domain this key can use`);
  return all.find((d) => d.id === hit.aliasOf) ?? hit;
}

/** For reads: the main domain called `name`, or every main domain the key reaches. */
export async function mainDomains(scope: Scope, name?: string): Promise<Domain[]> {
  const all = await allowedDomains(scope);
  return name ? [named(all, name)] : mainsOf(all);
}

/** For writes: resolves `domain` to a main domain; without it, the key must reach exactly one. */
export async function mainDomain(scope: Scope, name?: string): Promise<Domain> {
  const all = await allowedDomains(scope);
  if (name) return named(all, name);
  const mains = mainsOf(all);
  if (mains.length === 1) return mains[0]!;
  if (!mains.length) throw ApiError.badRequest("no_domains", "this account has no domains yet");
  throw ApiError.badRequest("domain_required", `pass domain, one of: ${mains.map((d) => d.name).join(", ")}`);
}

/** Ids of the domains a filter covers, aliases included: the main domain called `name`, or all the key reaches. */
export async function domainIds(scope: Scope, name?: string): Promise<string[]> {
  const all = await allowedDomains(scope);
  const mains = name ? [named(all, name)] : null;
  return all.filter((d) => !mains || mains.some((m) => d.id === m.id || d.aliasOf === m.id)).map((d) => d.id);
}

/** Rows fetched by id are checked against the key's domain limit, and are not found outside it. */
export async function assertDomain(scope: Scope, domainId: string, what: string): Promise<void> {
  if (!scope.apiKey.domainId) return;
  if (!(await allowedDomains(scope)).some((d) => d.id === domainId)) throw ApiError.notFound(what);
}

/** A key limited to one domain may only send from that domain or its aliases. */
export async function assertSendFrom(scope: Scope, from: string): Promise<void> {
  if (!scope.apiKey.domainId) return;
  const host = addressOf(from).split("@")[1];
  if (!(await allowedDomains(scope)).some((d) => d.name === host)) throw new ApiError(403, "domain_not_allowed", `this API key cannot send from ${host}`);
}

/** What acts on the whole account is closed to keys limited to one domain. */
export function assertAccountWide(scope: Scope, what: string): void {
  if (scope.apiKey.domainId) throw new ApiError(403, "domain_limited_key", `this API key is limited to one domain; ${what} applies to the whole account`);
}

/** Runs `list` for each domain and tags every row with the domain's name. */
export async function acrossDomains<T>(mains: Domain[], list: (d: Domain) => Promise<T[]>): Promise<{ row: T; domain: string }[]> {
  const pages = await Promise.all(mains.map(async (d) => (await list(d)).map((row) => ({ row, domain: d.name }))));
  return pages.flat();
}
