import type { Context } from "hono";
import { and, auditLog, desc, eq, lt } from "@openses/db";
import type { AuditEntry } from "@openses/db";
import type { AppEnv } from "@/context";
import { db } from "@/db";
import { clientIp } from "@/lib/rate-limit";
import { ids } from "@/lib/ids";

const KEEP_DAYS = 90;

/**
 * Records who did what from the dashboard. Called from routes after a change succeeded;
 * never throws, so a logging problem cannot fail the user's action.
 */
export async function audit(c: Context<AppEnv>, action: string, target = "", meta: Record<string, unknown> = {}): Promise<void> {
  try {
    const principal = c.get("principal");
    const account = c.get("account");
    await db.insert(auditLog).values({
      id: ids.audit(), accountId: account.id, action, target, meta, ip: clientIp(c),
      userId: principal.kind === "session" ? principal.user.id : null,
      userEmail: principal.kind === "session" ? principal.user.email : `api key ${principal.apiKey.prefix}`,
    });
  } catch (err) {
    console.error("audit", err);
  }
}

export function listAudit(accountId: string, limit = 200): Promise<AuditEntry[]> {
  return db.query.auditLog.findMany({ where: eq(auditLog.accountId, accountId), orderBy: desc(auditLog.createdAt), limit });
}

export async function pruneAudit(): Promise<void> {
  await db.delete(auditLog).where(and(lt(auditLog.createdAt, new Date(Date.now() - KEEP_DAYS * 86_400_000))));
}

export function serializeAudit(e: AuditEntry) {
  return { id: e.id, at: e.createdAt.toISOString(), who: e.userEmail, action: e.action, target: e.target, meta: e.meta, ip: e.ip ?? undefined };
}
