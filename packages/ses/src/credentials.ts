import { SESv2Client } from "@aws-sdk/client-sesv2";
import { SESClient } from "@aws-sdk/client-ses";
import { S3Client } from "@aws-sdk/client-s3";
import { SNSClient } from "@aws-sdk/client-sns";
import { STSClient, GetCallerIdentityCommand } from "@aws-sdk/client-sts";
import { CloudWatchClient } from "@aws-sdk/client-cloudwatch";
import { ACMClient } from "@aws-sdk/client-acm";
import { CloudFrontClient } from "@aws-sdk/client-cloudfront";
import { Route53Client } from "@aws-sdk/client-route-53";
import { fromTemporaryCredentials } from "@aws-sdk/credential-providers";
import type { AwsCredentialIdentityProvider } from "@smithy/types";

/**
 * Where an account's AWS credentials come from.
 *
 * - `environment`: whatever the process has (the Lambda execution role on a self-hosted
 *   stack, or the local AWS CLI profile in development).
 * - `role`: assume a role in the customer's account with a per-account External ID.
 * - `keys`: a plain IAM access key pair.
 */
export type AwsCredentials =
  | { method: "environment" }
  | { method: "role"; roleArn: string; externalId: string }
  | { method: "keys"; accessKeyId: string; secretAccessKey: string };

function provider(creds: AwsCredentials): AwsCredentialIdentityProvider | undefined {
  switch (creds.method) {
    case "environment":
      return undefined;
    case "role":
      return fromTemporaryCredentials({
        params: { RoleArn: creds.roleArn, ExternalId: creds.externalId, RoleSessionName: "openses", DurationSeconds: 3600 },
      });
    case "keys":
      return async () => ({ accessKeyId: creds.accessKeyId, secretAccessKey: creds.secretAccessKey });
  }
}

/** Builds the AWS SDK clients for one account in one region. Clients are cheap; build them per request. */
export function awsClients(creds: AwsCredentials, region: string) {
  const credentials = provider(creds);
  return {
    ses: new SESv2Client({ region, credentials }),
    sns: new SNSClient({ region, credentials }),
    sts: new STSClient({ region, credentials }),
    cloudwatch: new CloudWatchClient({ region, credentials }),
    /** SES v1, only for receipt rules (receiving has no v2 API). */
    sesClassic: new SESClient({ region, credentials }),
    s3: new S3Client({ region, credentials }),
    /** CloudFront only accepts certificates from us-east-1; CloudFront and Route 53 are global. */
    acm: new ACMClient({ region: "us-east-1", credentials }),
    cloudfront: new CloudFrontClient({ region: "us-east-1", credentials }),
    route53: new Route53Client({ region: "us-east-1", credentials }),
  };
}

export type AwsClients = ReturnType<typeof awsClients>;

/** Resolves the AWS account id behind a set of credentials, which also proves they work. */
export async function whoAmI(creds: AwsCredentials, region = "us-east-1"): Promise<{ accountId: string; arn: string }> {
  const { sts } = awsClients(creds, region);
  const out = await sts.send(new GetCallerIdentityCommand({}));
  return { accountId: out.Account ?? "", arn: out.Arn ?? "" };
}
