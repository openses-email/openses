import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { AppEnv } from "@/context";
import { ApiError } from "@/lib/errors";
import { sessionIdOf } from "@/auth/session";
import * as push from "@/services/push";

/** The mobile app registers its device token here after sign-in, and removes it before signing out. */
export const pushRoutes = new Hono<AppEnv>()
  .post("/devices", zValidator("json", z.object({ token: z.string().regex(/^[0-9a-fA-F]{32,200}$/), sandbox: z.boolean().default(false) })), async (c) => {
    const p = c.get("principal");
    if (p.kind !== "session") throw ApiError.forbidden("sign in to register a device");
    const { token, sandbox } = c.req.valid("json");
    await push.registerDevice({ token: token.toLowerCase(), userId: p.user.id, accountId: p.account.id, sessionId: sessionIdOf(c) ?? null, sandbox });
    return c.json({ registered: true, delivering: push.pushConfigured() }, 201);
  })
  .delete("/devices/:token", async (c) => {
    const p = c.get("principal");
    if (p.kind !== "session") throw ApiError.forbidden("sign in first");
    await push.removeDevice(p.user.id, c.req.param("token").toLowerCase());
    return c.body(null, 204);
  });
