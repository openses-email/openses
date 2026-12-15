import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "@/context";
import { ApiError } from "@/lib/errors";

/** Owners and admins manage the account. Members work with email; mailbox users only have their own inboxes. */
export const isAdminRole = (role: string | undefined): boolean => role === "owner" || role === "admin";

/**
 * Members work with email: sending, the inbox, contacts, templates. What decides where mail goes
 * and who can reach the account (the AWS connection, regions, domains, API keys, webhooks,
 * erasure, the audit log) is for owners and admins.
 */
export function requireAdmin(c: { get: (k: "principal") => { kind: string; member?: { role: string } } }, message = "only owners and admins can do this"): void {
  const p = c.get("principal");
  if (p.kind !== "session" || !p.member || !isAdminRole(p.member.role)) throw ApiError.forbidden(message);
}

/** `requireAdmin` as a route middleware. */
export const adminOnly: MiddlewareHandler<AppEnv> = async (c, next) => {
  requireAdmin(c);
  await next();
};
