import { and, awsConnections, awsRegions, eq } from "@openses/db";
import type { AwsConnection, AwsRegion } from "@openses/db";
import { awsClients, type AwsClients, type AwsCredentials } from "@openses/ses";
import { db } from "@/db";
import { open } from "@/lib/crypto";
import { ApiError } from "@/lib/errors";

/** Turns the stored connection into credentials the SDK can use. */
export function credentialsOf(conn: AwsConnection): AwsCredentials {
  switch (conn.method) {
    case "environment":
      return { method: "environment" };
    case "role":
      if (!conn.roleArn || !conn.externalId) throw new ApiError(409, "aws_not_connected", "the IAM role is not configured");
      return { method: "role", roleArn: conn.roleArn, externalId: conn.externalId };
    case "keys":
      if (!conn.accessKeyId || !conn.secretAccessKeyEnc) throw new ApiError(409, "aws_not_connected", "access keys are not configured");
      return { method: "keys", accessKeyId: conn.accessKeyId, secretAccessKey: open(conn.secretAccessKeyEnc) };
  }
}

export async function connectionOf(accountId: string): Promise<AwsConnection> {
  const conn = await db.query.awsConnections.findFirst({ where: eq(awsConnections.accountId, accountId) });
  if (!conn) throw new ApiError(409, "aws_not_connected", "connect an AWS account first");
  return conn;
}

/** The enabled region row, or a 409 explaining the region must be enabled first. */
export async function readyRegion(accountId: string, region: string): Promise<AwsRegion> {
  const row = await db.query.awsRegions.findFirst({ where: and(eq(awsRegions.accountId, accountId), eq(awsRegions.region, region)) });
  if (!row || row.status !== "ready") throw new ApiError(409, "region_not_enabled", `enable ${region} under Settings › AWS first`);
  return row;
}

/** SDK clients for one account in one region. */
export async function clientsFor(accountId: string, region: string): Promise<AwsClients> {
  const conn = await connectionOf(accountId);
  return awsClients(credentialsOf(conn), region);
}
