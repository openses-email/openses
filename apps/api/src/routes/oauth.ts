import { Hono } from "hono";
import { cors } from "hono/cors";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import { env } from "@/env";
import { audit } from "@/services/audit";
import * as oauth from "@/services/oauth";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { OAuthError } from "@/services/oauth";

/**
 * OAuth for the MCP server (see services/oauth.ts). An MCP client that gets a 401 from `/mcp`
 * reads the metadata here, registers itself, opens `/oauth/authorize` in the browser, and trades
 * the code it is handed for an API key at `/oauth/token`.
 */

const open = cors({ origin: "*", allowMethods: ["GET", "POST", "OPTIONS"], allowHeaders: ["content-type", "authorization", "mcp-protocol-version"] });

const fail = (err: unknown) => {
  if (err instanceof OAuthError) return { body: { error: err.code, error_description: err.message }, status: err.status };
  throw err;
};

/** Discovery documents, at the root and with the `/mcp` suffix clients derive from the resource URL. */
export const oauthMetadataRoutes = new Hono<AppEnv>()
  .use("*", open)
  .on("GET", ["/oauth-protected-resource", "/oauth-protected-resource/mcp"], (c) =>
    c.json({ resource: `${env.API_URL}/mcp`, authorization_servers: [env.API_URL], bearer_methods_supported: ["header", "query"], resource_name: "OpenSES" }))
  .on("GET", ["/oauth-authorization-server", "/oauth-authorization-server/mcp"], (c) =>
    c.json({
      issuer: env.API_URL,
      authorization_endpoint: `${env.API_URL}/oauth/authorize`,
      token_endpoint: `${env.API_URL}/oauth/token`,
      registration_endpoint: `${env.API_URL}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    }));

export const oauthRoutes = new Hono<AppEnv>()
  .use("*", open)
  // Dynamic client registration (RFC 7591).
  .post("/register", async (c) => {
    // Registration is open by design (RFC 7591), so it is the one unauthenticated write: bound it.
    const ip = clientIp(c);
    if (ip) { try { await rateLimit(`oauth-register:ip:${ip}`, 20, 3600); } catch { return c.json({ error: "temporarily_unavailable", error_description: "too many registrations; try again later" }, 429); } }
    const body = (await c.req.json().catch(() => null)) as { client_name?: unknown; redirect_uris?: unknown } | null;
    const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === "string") : [];
    try {
      const client = await oauth.registerClient({ name: typeof body?.client_name === "string" ? body.client_name : undefined, redirectUris: uris });
      return c.json({
        client_id: client.id,
        client_name: client.name,
        redirect_uris: client.redirectUris,
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
      }, 201);
    } catch (err) { const f = fail(err); return c.json(f.body, f.status); }
  })
  // Checks the request, then hands the browser to the dashboard, where the signed-in user decides.
  .get("/authorize", async (c) => {
    const q = c.req.query();
    try {
      await oauth.clientFor(q.client_id, q.redirect_uri);
    } catch (err) { const f = fail(err); return c.text(`This sign-in link is not valid: ${f.body.error_description}.`, f.status); }
    const back = (error: string, description: string) => c.redirect(oauth.redirectWith(q.redirect_uri!, { error, error_description: description, state: q.state }), 302);
    if (q.response_type !== "code") return back("unsupported_response_type", "only response_type=code is supported");
    if (!q.code_challenge || q.code_challenge_method !== "S256") return back("invalid_request", "PKCE with code_challenge_method=S256 is required");
    const consent = new URL(`${env.APP_URL}/oauth/consent`);
    for (const k of ["client_id", "redirect_uri", "code_challenge", "state"] as const) if (q[k]) consent.searchParams.set(k, q[k]);
    return c.redirect(consent.toString(), 302);
  })
  .post("/token", async (c) => {
    const form = c.req.header("content-type")?.includes("json") ? ((await c.req.json().catch(() => ({}))) as Record<string, unknown>) : await c.req.parseBody();
    const str = (k: string) => (typeof form[k] === "string" ? (form[k] as string) : undefined);
    c.header("Cache-Control", "no-store");
    try {
      if (str("grant_type") !== "authorization_code") throw new OAuthError("unsupported_grant_type", "only grant_type=authorization_code is supported");
      const { key } = await oauth.exchange({ code: str("code"), codeVerifier: str("code_verifier"), clientId: str("client_id"), redirectUri: str("redirect_uri") });
      // No expires_in and no refresh token: the key lasts until it is revoked in the dashboard.
      return c.json({ access_token: key, token_type: "Bearer" });
    } catch (err) { const f = fail(err); return c.json(f.body, f.status); }
  });

const request = z.object({ clientId: z.string(), redirectUri: z.string() });
const decision = request.extend({
  codeChallenge: z.string().min(43).max(128),
  state: z.string().max(2000).optional(),
  access: z.enum(["full", "send", "read"]),
  domainId: z.string().nullable().default(null),
});

/** The consent page's side of it, under `/api/app/oauth` with the dashboard session. */
export const oauthConsentRoutes = new Hono<AppEnv>()
  .get("/request", zValidator("query", request), async (c) => {
    const { clientId, redirectUri } = c.req.valid("query");
    try {
      const client = await oauth.clientFor(clientId, redirectUri);
      return c.json({ client: client.name, denyUrl: oauth.redirectWith(redirectUri, { error: "access_denied", error_description: "the user declined", state: c.req.query("state") }) });
    } catch (err) { const f = fail(err); return c.json({ error: { code: f.body.error, message: f.body.error_description } }, f.status); }
  })
  .post("/approve", zValidator("json", decision), async (c) => {
    const principal = c.get("principal");
    if (principal.kind !== "session") return c.json({ error: { code: "forbidden", message: "sign in to approve" } }, 403);
    const { state, ...grant } = c.req.valid("json");
    try {
      const code = await oauth.approve(principal.account.id, principal.user.id, grant);
      await audit(c, "oauth.authorized", grant.clientId, { access: grant.access, domainId: grant.domainId });
      return c.json({ redirectTo: oauth.redirectWith(grant.redirectUri, { code, state }) });
    } catch (err) { const f = fail(err); return c.json({ error: { code: f.body.error, message: f.body.error_description } }, f.status); }
  });
