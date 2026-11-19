import { createMiddleware } from "hono/factory";
import type { AppEnv } from "@/context";
import { ApiError } from "@/lib/errors";
import { principalFromSession } from "./session";
import { ACCESS, principalFromApiKey } from "./api-key";
import { assertAccountWide, scopeOf } from "./scope";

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
