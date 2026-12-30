import { createMiddleware } from "hono/factory";
import type { AppEnv } from "@/context";
import { ApiError } from "@/lib/errors";
import { principalFromSession } from "./session";
import { ACCESS, principalFromApiKey } from "./api-key";
import { assertAccountWide, scopeOf } from "./scope";
import { isMailboxUser } from "./inbox-access";

/** Dashboard routes: a valid session cookie. */
export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  const principal = await principalFromSession(c);
  if (!principal) throw ApiError.unauthorized();
  c.set("principal", principal);
  c.set("account", principal.account);
  await next();
});

/** Public API routes: a bearer API key with at least the given access. */
export function requireApiKey(level: keyof typeof ACCESS) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const principal = await principalFromApiKey(c);
    if (!principal) throw ApiError.unauthorized("invalid or missing API key");
    if (principal.kind === "api_key" && !ACCESS[level].has(principal.apiKey.access)) {
      throw ApiError.forbidden(`this API key has ${principal.apiKey.access} access; ${level} is required`);
    }
    c.set("principal", principal);
    c.set("account", principal.account);
    await next();
  });
}

/** Public API routes that act on the whole account; keys limited to one domain get 403 `domain_limited_key`. */
export function requireAccountWide(what: string) {
  return createMiddleware<AppEnv>(async (c, next) => {
    assertAccountWide(scopeOf(c), what);
    await next();
  });
}

/**
 * What a mailbox user may call in the dashboard API: their inboxes, the threads in them, AI help
 * with writing, and their own invitation. Everything else (emails, templates, contacts,
 * broadcasts, sequences, domains, API keys, settings, triage, billing) answers 403.
 */
const MAILBOX_ROUTES: [method: string, path: RegExp][] = [
  ["GET", /^\/pulse$/],
  ["GET", /^\/inboxes\/?$/],
  ["GET", /^\/inboxes\/[^/]+$/],
  ["*", /^\/threads(\/.*)?$/],
  ["GET", /^\/ai\/?$/],
  ["POST", /^\/ai\/(draft|rewrite)$/],
  ["*", /^\/members\/invitation(\/(accept|decline))?$/],
  ["*", /^\/push\/devices(\/[^/]+)?$/],
];

export const mailboxGate = createMiddleware<AppEnv>(async (c, next) => {
  if (isMailboxUser(c.get("principal"))) {
    const path = c.req.path.replace(/^\/api\/app/, "");
    const ok = MAILBOX_ROUTES.some(([method, re]) => (method === "*" || method === c.req.method) && re.test(path));
    if (!ok) throw new ApiError(403, "mailbox_only", "this login has access to its own inboxes only");
  }
  await next();
});
