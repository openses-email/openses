import { createHash } from "node:crypto";
import { and, domains, eq, lt, oauthClients, oauthCodes } from "@openses/db";
import type { ApiKey, OAuthClient } from "@openses/db";
import { db } from "@/db";
import { randomToken, sha256 } from "@/lib/crypto";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import * as keys from "./api-keys";

/**
 * OAuth 2.1 for MCP clients, kept as small as the MCP authorization spec allows: public clients
 * that register themselves, the authorization code grant with PKCE, and a consent page in the
 * dashboard. The access token is an ordinary API key, so it shows up under "API & MCP" with the
 * client's name and is revoked there like any other key.
 */

const CODE_TTL_MS = 60_000;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Schemes a redirect may never use: the consent page sends the browser there. */
const UNSAFE_SCHEMES = new Set(["javascript:", "data:", "vbscript:", "file:", "blob:", "about:"]);

type Access = ApiKey["access"];

/** An error in the shape OAuth clients expect: `{ error, error_description }`. */
export class OAuthError extends Error {
  constructor(public code: string, message: string, public status: 400 | 401 = 400) {
    super(message);
  }
}

function parse(uri: string): URL | null {
  try { return new URL(uri); } catch { return null; }
}

/** https anywhere, http on loopback only, or an app's own scheme (cursor://…). Never a fragment. */
function acceptableRedirect(uri: string): boolean {
  const u = parse(uri);
  if (!u || u.hash) return false;
  if (u.protocol === "https:") return true;
  if (u.protocol === "http:") return LOOPBACK.has(u.hostname);
  return !UNSAFE_SCHEMES.has(u.protocol);
}

/** Exact match, except that a loopback redirect may use any port (RFC 8252 §7.3). */
function sameRedirect(registered: string, given: string): boolean {
  if (registered === given) return true;
  const a = parse(registered);
  const b = parse(given);
  if (!a || !b || a.protocol !== "http:" || b.protocol !== "http:") return false;
  return LOOPBACK.has(a.hostname) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

export async function registerClient(input: { name?: string; redirectUris: string[] }): Promise<OAuthClient> {
  const uris = [...new Set(input.redirectUris)];
  if (!uris.length || uris.length > 10 || !uris.every(acceptableRedirect)) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must be https URLs, http://localhost URLs or app schemes, without fragments");
  }
  const [row] = await db.insert(oauthClients).values({ id: ids.oauthClient(), name: (input.name ?? "").trim().slice(0, 80) || "MCP client", redirectUris: uris }).returning();
  return row!;
}

/** The client, if it exists and may be sent back to `redirectUri`. Nothing is redirected anywhere before this passes. */
export async function clientFor(clientId: string | undefined, redirectUri: string | undefined): Promise<OAuthClient> {
  const client = clientId ? await db.query.oauthClients.findFirst({ where: eq(oauthClients.id, clientId) }) : undefined;
  if (!client) throw new OAuthError("invalid_client", "unknown client_id");
  if (!redirectUri || !acceptableRedirect(redirectUri) || !client.redirectUris.some((r) => sameRedirect(r, redirectUri))) {
    throw new OAuthError("invalid_request", "redirect_uri does not match the ones this client registered");
  }
  return client;
}

/** `redirectUri` with query parameters added, for answering the client. */
export function redirectWith(redirectUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v);
  return url.toString();
}

export interface Grant { clientId: string; redirectUri: string; codeChallenge: string; access: Access; domainId: string | null }

/** Records what the signed-in user approved and returns the one-time code for the client. */
export async function approve(accountId: string, userId: string, grant: Grant): Promise<string> {
  await clientFor(grant.clientId, grant.redirectUri);
  if (grant.domainId) {
    const domain = await db.query.domains.findFirst({ where: and(eq(domains.id, grant.domainId), eq(domains.accountId, accountId)), columns: { id: true } });
    if (!domain) throw ApiError.notFound("domain");
  }
  const code = randomToken(32);
  await db.insert(oauthCodes).values({ hash: sha256(code), accountId, userId, ...grant, expiresAt: new Date(Date.now() + CODE_TTL_MS) });
  return code;
}

/** Trades a code for an API key. The code is spent whether or not the rest checks out. */
export async function exchange(input: { code?: string; codeVerifier?: string; clientId?: string; redirectUri?: string }): Promise<{ key: string; access: Access }> {
  if (!input.code || !input.codeVerifier) throw new OAuthError("invalid_request", "code and code_verifier are required");
  const [grant] = await db.delete(oauthCodes).where(eq(oauthCodes.hash, sha256(input.code))).returning();
  if (!grant || grant.expiresAt < new Date()) throw new OAuthError("invalid_grant", "the authorization code is unknown, already used or expired");
  if (grant.clientId !== input.clientId) throw new OAuthError("invalid_grant", "the code was issued to another client");
  if (input.redirectUri !== undefined && input.redirectUri !== grant.redirectUri) throw new OAuthError("invalid_grant", "redirect_uri differs from the authorization request");
  if (createHash("sha256").update(input.codeVerifier).digest("base64url") !== grant.codeChallenge) throw new OAuthError("invalid_grant", "code_verifier does not match the code_challenge");

  const client = await db.query.oauthClients.findFirst({ where: eq(oauthClients.id, grant.clientId) });
  const { key } = await keys.createKey(grant.accountId, { name: `${client?.name ?? "MCP client"} (OAuth)`, access: grant.access, domainId: grant.domainId, expiresAt: null });
  return { key, access: grant.access };
}

/** Drops expired codes. */
export async function pruneOAuth(): Promise<void> {
  await db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, new Date()));
}
