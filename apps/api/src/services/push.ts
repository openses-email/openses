import { connect } from "node:http2";
import { createSign } from "node:crypto";
import { and, count, eq, inArray, inboxMembers, members, pushDevices, threads } from "@openses/db";
import type { Inbox, Thread } from "@openses/db";
import { db } from "@/db";
import { env } from "@/env";
import { threadCondition, userAccess } from "@/auth/inbox-access";

/**
 * Push notifications for the iOS app when mail arrives. They go to the people the inbox is
 * assigned to (inbox_members) and to nobody else: an owner or admin who is not assigned gets
 * nothing, as with reading the inbox. Sent straight to Apple (APNs) with a token-based key from
 * the environment; without one, nothing is sent and nothing fails.
 */

export interface PushMessage { title: string; body: string; badge?: number; threadId: string }
export interface PushResult { ok: boolean; status: number; reason?: string }
/** Delivers one notification to one device. Replaced in tests. */
export type PushTransport = (device: { token: string; sandbox: boolean }, message: PushMessage) => Promise<PushResult>;

export const pushConfigured = () => !!(env.APNS_KEY && env.APNS_KEY_ID && env.APNS_TEAM_ID && env.APNS_TOPIC);

let transport: PushTransport = apnsTransport;
export function setPushTransport(t: PushTransport | null): void {
  transport = t ?? apnsTransport;
}

/** Registers (or moves to this user and session) a device token. */
export async function registerDevice(input: { token: string; userId: string; accountId: string; sessionId: string | null; sandbox: boolean }): Promise<void> {
  const now = new Date();
  await db.insert(pushDevices).values({ ...input, platform: "ios", lastSeenAt: now })
    .onConflictDoUpdate({ target: pushDevices.token, set: { userId: input.userId, accountId: input.accountId, sessionId: input.sessionId, sandbox: input.sandbox, lastSeenAt: now } });
}

/** Removes a device token of this user (the app does this before it signs out). */
export async function removeDevice(userId: string, token: string): Promise<void> {
  await db.delete(pushDevices).where(and(eq(pushDevices.token, token), eq(pushDevices.userId, userId)));
}

/** Unread, non-archived threads the person can read: the app icon's badge. */
async function unreadFor(accountId: string, userId: string, role: string): Promise<number> {
  const access = await userAccess(accountId, userId, role);
  const [row] = await db.select({ n: count() }).from(threads).where(and(eq(threads.accountId, accountId), threadCondition(access), eq(threads.unread, true), eq(threads.archived, false), eq(threads.spam, false)));
  return row?.n ?? 0;
}

/**
 * Tells the people assigned to `inbox` that mail arrived in `thread`. Never throws: a failed push
 * must not hold up filing mail. Returns how many devices accepted it (for tests and logs).
 */
export async function notifyReceived(inbox: Inbox, thread: Thread, from: { address: string; name: string }, subject: string): Promise<number> {
  try {
    if (transport === apnsTransport && !pushConfigured()) return 0;
    if (thread.spam || thread.archived) return 0;
    const assigned = await db.select({ userId: inboxMembers.userId, role: members.role }).from(inboxMembers)
      .innerJoin(members, and(eq(members.userId, inboxMembers.userId), eq(members.accountId, inboxMembers.accountId)))
      .where(eq(inboxMembers.inboxId, inbox.id));
    if (!assigned.length) return 0;
    const devices = await db.select().from(pushDevices).where(and(eq(pushDevices.accountId, inbox.accountId), inArray(pushDevices.userId, assigned.map((a) => a.userId))));
    let delivered = 0;
    for (const person of assigned) {
      const mine = devices.filter((d) => d.userId === person.userId);
      if (!mine.length) continue;
      const badge = await unreadFor(inbox.accountId, person.userId, person.role);
      const message: PushMessage = { title: from.name || from.address, body: subject || "(no subject)", badge, threadId: thread.id };
      for (const d of mine) {
        const r = await transport(d, message).catch((err): PushResult => ({ ok: false, status: 0, reason: String(err) }));
        if (r.ok) delivered++;
        // Apple says the token is dead: the app was deleted or notifications were turned off for good.
        else if (r.status === 410 || r.reason === "BadDeviceToken" || r.reason === "Unregistered") await db.delete(pushDevices).where(eq(pushDevices.token, d.token));
        else console.error("push failed", r.status, r.reason);
      }
    }
    return delivered;
  } catch (err) {
    console.error("push notification failed", err);
    return 0;
  }
}

// ---------------------------------------------------------------------------
// APNs over HTTP/2 with a provider token (JWT, ES256), valid for an hour; renewed every 50 minutes.
// ---------------------------------------------------------------------------

let jwt: { token: string; at: number } | null = null;

function providerToken(): string {
  if (jwt && Date.now() - jwt.at < 50 * 60_000) return jwt.token;
  const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const head = b64({ alg: "ES256", kid: env.APNS_KEY_ID });
  const claims = b64({ iss: env.APNS_TEAM_ID, iat: Math.floor(Date.now() / 1000) });
  const key = env.APNS_KEY!.replace(/\\n/g, "\n");
  const signature = createSign("SHA256").update(`${head}.${claims}`).sign({ key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  jwt = { token: `${head}.${claims}.${signature}`, at: Date.now() };
  return jwt.token;
}

/** The APNs payload: sender as the title, subject as the body, the thread id for the app to open. */
export function apnsPayload(m: PushMessage) {
  return { aps: { alert: { title: m.title, body: m.body }, sound: "default", ...(m.badge !== undefined ? { badge: m.badge } : {}), "thread-id": m.threadId }, threadId: m.threadId };
}

async function apnsTransport(device: { token: string; sandbox: boolean }, m: PushMessage): Promise<PushResult> {
  const host = device.sandbox ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
  const client = connect(host);
  try {
    return await new Promise<PushResult>((resolve, reject) => {
      client.on("error", reject);
      const req = client.request({
        ":method": "POST", ":path": `/3/device/${device.token}`,
        authorization: `bearer ${providerToken()}`, "apns-topic": env.APNS_TOPIC!, "apns-push-type": "alert", "apns-priority": "10",
        "content-type": "application/json",
      });
      let status = 0;
      let body = "";
      req.setTimeout(10_000, () => req.close());
      req.on("response", (h) => { status = Number(h[":status"]); });
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        let reason: string | undefined;
        try { reason = body ? (JSON.parse(body) as { reason?: string }).reason : undefined; } catch { reason = body; }
        resolve({ ok: status === 200, status, reason });
      });
      req.on("error", reject);
      req.end(JSON.stringify(apnsPayload(m)));
    });
  } finally {
    client.close();
  }
}
