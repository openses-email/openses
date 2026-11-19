import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import { createSession, destroySession, principalFromSession } from "@/auth/session";
import { ApiError } from "@/lib/errors";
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
  .get("/methods", async (c) => c.json({ ...login.loginMethods(), signup: await signupOpen() }))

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

  .post("/logout", async (c) => {
    await destroySession(c);
    return c.body(null, 204);
  })
  .get("/me", async (c) => {
    const principal = await principalFromSession(c);
    if (!principal || principal.kind !== "session") throw ApiError.unauthorized();
    const [rows, sent] = await Promise.all([domains.listDomains(principal.account.id), sentLast30Days(principal.account.id)]);
    return c.json({
      user: account.serializeUser(principal.user),
      account: await account.serializeAccount(principal.account),
      role: principal.member.role,
      domains: rows.map((d) => domains.serializeDomain(d, sent[d.id] ?? 0)),
    });
  });
