import { createHmac } from "node:crypto";
import { awsConnections, eq } from "@openses/db";
import type { AwsConnection } from "@openses/db";
import { whoAmI } from "@openses/ses";
import { db } from "@/db";
import { env } from "@/env";
import { ext } from "@/extensions";
import { seal } from "@/lib/crypto";
import { ApiError } from "@/lib/errors";
import { ids } from "@/lib/ids";
import { credentialsOf } from "./aws";
import { notifyAccountEvent } from "./notify";
import { firstAccountId } from "./signup";

export type ConnectInput =
  | { method: "environment" }
  | { method: "role"; roleArn: string }
  | { method: "keys"; accessKeyId: string; secretAccessKey: string };

export type ConnectionMethod = ConnectInput["method"];

/**
 * How the account may connect its AWS account: the server's own credentials (the stack runs in
 * that AWS account) or an access key pair of it. An extension may offer other ways.
 */
export async function connectionMethods(accountId: string): Promise<ConnectionMethod[]> {
  if (ext.connectionMethods) return ext.connectionMethods(accountId);
  return [...((await environmentAllowed(accountId)) ? (["environment"] as const) : []), "keys"];
}

/**
 * Whether this account may run on the process's own AWS credentials. Anyone allowed can send
 * from, and receive for, every identity in that AWS account, so by default it is only the
 * instance's first account: the one its deployer created.
 */
export async function environmentAllowed(accountId: string): Promise<boolean> {
  if (ext.environmentAllowed) return ext.environmentAllowed(accountId);
  return (await firstAccountId()) === accountId;
}

/**
 * The External ID used when credentials come from a role in another AWS account. Derived from
 * the account id with the app key, so it is stable, unguessable and needs no stored row.
 */
export function externalIdFor(accountId: string): string {
  return createHmac("sha256", Buffer.from(env.ENCRYPTION_KEY, "base64")).update(`external-id:${accountId}`).digest("base64url").slice(0, 32);
}

export function getConnection(accountId: string): Promise<AwsConnection | undefined> {
  return db.query.awsConnections.findFirst({ where: eq(awsConnections.accountId, accountId) });
}

/** Validates the credentials against STS, then saves them. Replaces an existing connection. */
export async function connectAws(accountId: string, input: ConnectInput): Promise<AwsConnection> {
  if (!(await connectionMethods(accountId)).includes(input.method)) {
    throw ApiError.forbidden("this way of connecting AWS is not offered on this instance");
  }
  const draft: typeof awsConnections.$inferInsert = {
    id: ids.connection(),
    accountId,
    method: input.method,
    roleArn: input.method === "role" ? input.roleArn : null,
    externalId: input.method === "role" ? externalIdFor(accountId) : null,
    accessKeyId: input.method === "keys" ? input.accessKeyId : null,
    secretAccessKeyEnc: input.method === "keys" ? seal(input.secretAccessKey) : null,
  };
  const probe = await whoAmI(credentialsOf(draft as AwsConnection)).catch((err: Error) => {
    throw new ApiError(400, "aws_credentials_invalid", `AWS rejected the credentials: ${err.message}`);
  });
  draft.awsAccountId = probe.accountId;
  draft.lastCheckedAt = new Date();

  const [row] = await db
    .insert(awsConnections)
    .values(draft)
    .onConflictDoUpdate({
      target: awsConnections.accountId,
      set: {
        method: draft.method,
        roleArn: draft.roleArn,
        externalId: draft.externalId,
        accessKeyId: draft.accessKeyId,
        secretAccessKeyEnc: draft.secretAccessKeyEnc,
        awsAccountId: draft.awsAccountId,
        lastCheckedAt: draft.lastCheckedAt,
      },
    })
    .returning();
  await notifyAccountEvent(accountId, "☁️ AWS connected", { Method: row!.method, "AWS account": row!.awsAccountId });
  return row!;
}

/** Re-checks that the stored credentials still work. */
export async function testConnection(accountId: string): Promise<{ awsAccountId: string; arn: string }> {
  const conn = await getConnection(accountId);
  if (!conn) throw new ApiError(409, "aws_not_connected", "connect an AWS account first");
  const probe = await whoAmI(credentialsOf(conn));
  await db.update(awsConnections).set({ lastCheckedAt: new Date(), awsAccountId: probe.accountId }).where(eq(awsConnections.id, conn.id));
  return { awsAccountId: probe.accountId, arn: probe.arn };
}

/** What the dashboard sees. Secrets never leave the server. */
export function serializeConnection(conn: AwsConnection) {
  return {
    id: conn.id,
    method: conn.method,
    accountId: conn.awsAccountId ?? "",
    roleArn: conn.roleArn ?? undefined,
    externalId: conn.externalId ?? undefined,
    accessKeyId: conn.accessKeyId ? `${conn.accessKeyId.slice(0, 4)}…${conn.accessKeyId.slice(-4)}` : undefined,
    connectedAt: conn.createdAt.toISOString(),
    lastCheckedAt: (conn.lastCheckedAt ?? conn.updatedAt).toISOString(),
  };
}
