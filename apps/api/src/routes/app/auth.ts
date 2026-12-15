import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import { createSession, createTokenSession, destroySession, principalFromSession } from "@/auth/session";
import { accessFor } from "@/auth/inbox-access";
import { accessibleInboxes } from "@/services/inboxes";
import { ApiError } from "@/lib/errors";
import { env } from "@/env";
import * as account from "@/services/account";
import * as domains from "@/services/domains";
import { rateLimit, rateLimitIp } from "@/lib/rate-limit";
import { signupOpen } from "@/services/signup";
import * as login from "@/services/login";
import * as members from "@/services/members";
import { sentLast30Days } from "@/services/stats";

const credentials = z.object({ email: z.string().email(), password: z.string().min(8).max(200) });

function requirePasswordLogin(): void {
  if (!login.loginMethods().password) throw ApiError.forbidden("password sign-in is off on this instance");
}

export const authRoutes = new Hono<AppEnv>()
  /** Which sign-in methods this instance offers; the login page renders accordingly. */
  // `appUrl`: where the dashboard is, so the mobile app can open its web sign-in.
  .get("/methods", async (c) => c.json({ ...login.loginMethods(), signup: await signupOpen(), appUrl: env.APP_URL }))

  .post("/register", zValidator("json", credentials.extend({ name: z.string().min(1).max(120) })), async (c) => {
    requirePasswordLogin();
    await rateLimitIp(c, "register", 5, 3600);
    const user = await account.register(c.req.valid("json"));
    await createSession(c, user.id);
    return c.json({ user: account.serializeUser(user) }, 201);
  })
  .post("/login", zValidator("json", credentials), async (c) => {
    requirePasswordLogin();
    const { email, password } = c.req.valid("json");
    await rateLimitIp(c, "login", 30, 900);
    await rateLimit(`login:${email.trim().toLowerCase()}`, 10, 900, "too many sign-in attempts for this address; try again in 15 minutes");
    const user = await account.authenticate(email, password);
    await createSession(c, user.id);
    return c.json({ user: account.serializeUser(user) });
  })

  // ----- invitation link: see who invites, then choose a password and join -----
  .get("/invitation/:token", async (c) => {
    await rateLimitIp(c, "invitation", 60, 600);
    return c.json(await members.invitationByToken(c.req.param("token")));
  })
  .post("/invitation/accept", zValidator("json", z.object({ token: z.string().max(200), name: z.string().max(120).default(""), password: z.string().min(8).max(200) })), async (c) => {
    requirePasswordLogin();
    await rateLimitIp(c, "invitation", 60, 600);
    const { token, name, password } = c.req.valid("json");
    const user = await members.joinByToken(token, name, password);
    await createSession(c, user.id);
    return c.json({ user: account.serializeUser(user), setupCompleted: await login.setupCompleted(user.id) }, 201);
  })

  // ----- mobile app: the session goes to the app as a bearer token instead of a cookie -----
  .post("/mobile/login", zValidator("json", credentials), async (c) => {
    requirePasswordLogin();
    const { email, password } = c.req.valid("json");
    await rateLimitIp(c, "login", 30, 900);
    await rateLimit(`login:${email.trim().toLowerCase()}`, 10, 900, "too many sign-in attempts for this address; try again in 15 minutes");
    const user = await account.authenticate(email, password);
    const { token, expiresAt } = await createTokenSession(user.id);
    return c.json({ token, expiresAt: expiresAt.toISOString(), user: account.serializeUser(user) });
  })
  /**
   * Signed in on the web (any sign-in method: password, code, Google), the dashboard's /mobile page
   * asks for a token and hands it to the app through its URL scheme.
   */
  .post("/mobile/token", async (c) => {
    const principal = await principalFromSession(c);
    if (!principal || principal.kind !== "session") throw ApiError.unauthorized();
    await rateLimit(`mobile-token:${principal.user.id}`, 20, 3600, "too many app sign-ins; try again later");
    const { token, expiresAt } = await createTokenSession(principal.user.id);
    return c.json({ token, expiresAt: expiresAt.toISOString() });
  })

  .post("/logout", async (c) => {
    await destroySession(c);
    return c.body(null, 204);
  })
  .get("/me", async (c) => {
    const principal = await principalFromSession(c);
    if (!principal || principal.kind !== "session") throw ApiError.unauthorized();
    const [all, sent] = await Promise.all([domains.listDomains(principal.account.id), sentLast30Days(principal.account.id)]);
    // A mailbox user sees only the domains their inboxes are on.
    let rows = all;
    if (principal.member.role === "mailbox") {
      const mine = new Set((await accessibleInboxes(principal.account.id, await accessFor(principal))).map((i) => i.domainId));
      rows = all.filter((d) => mine.has(d.id));
    }
    return c.json({
      user: account.serializeUser(principal.user),
      account: await account.serializeAccount(principal.account),
      role: principal.member.role,
      domains: rows.map((d) => domains.serializeDomain(d, sent[d.id] ?? 0)),
    });
  });
