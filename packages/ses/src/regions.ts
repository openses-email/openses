import {
  CreateConfigurationSetCommand, CreateConfigurationSetEventDestinationCommand, DeleteConfigurationSetCommand,
  GetAccountCommand, PutAccountDetailsCommand, UpdateConfigurationSetEventDestinationCommand,
  type EventType as SesEventType,
} from "@aws-sdk/client-sesv2";
import { CreateTopicCommand, DeleteTopicCommand, ListSubscriptionsByTopicCommand, SetTopicAttributesCommand, SubscribeCommand, UnsubscribeCommand } from "@aws-sdk/client-sns";
import { GetMetricDataCommand } from "@aws-sdk/client-cloudwatch";
import type { AwsClients } from "./credentials";

/** Every SES event we subscribe to. Open and click only fire when tracking is on for the send. */
export const SES_EVENT_TYPES: SesEventType[] = [
  "SEND", "REJECT", "BOUNCE", "COMPLAINT", "DELIVERY", "OPEN", "CLICK", "RENDERING_FAILURE", "DELIVERY_DELAY", "SUBSCRIPTION",
];

const EVENT_DESTINATION_NAME = "openses";

function errName(err: unknown): string | undefined {
  return typeof err === "object" && err !== null ? (err as { name?: string }).name : undefined;
}

export interface ProvisionRegionInput {
  /** AWS account id the credentials belong to; used to scope the topic policy. */
  awsAccountId: string;
  configurationSet: string;
  topicName: string;
  /** Where SNS delivers events. HTTPS endpoint of this OpenSES instance. */
  endpoint: string;
}

export interface ProvisionedRegion { topicArn: string; subscriptionArn: string | null }

/**
 * Sets up one SES region for an account: a configuration set every send goes through, an
 * SNS topic that receives its events, and an HTTPS subscription back to OpenSES.
 * Safe to run again; existing resources are reused.
 */
export async function provisionRegion(clients: AwsClients, input: ProvisionRegionInput): Promise<ProvisionedRegion> {
  try {
    await clients.ses.send(new CreateConfigurationSetCommand({
      ConfigurationSetName: input.configurationSet,
      ReputationOptions: { ReputationMetricsEnabled: true },
      SendingOptions: { SendingEnabled: true },
    }));
  } catch (err) {
    if (errName(err) !== "AlreadyExistsException") throw err;
  }

  const topic = await clients.sns.send(new CreateTopicCommand({ Name: input.topicName }));
  const topicArn = topic.TopicArn;
  if (!topicArn) throw new Error("SNS did not return a topic ARN");

  await clients.sns.send(new SetTopicAttributesCommand({
    TopicArn: topicArn,
    AttributeName: "Policy",
    AttributeValue: JSON.stringify({
      Version: "2012-10-17",
      Statement: [{
        Sid: "AllowSesPublish",
        Effect: "Allow",
        Principal: { Service: "ses.amazonaws.com" },
        Action: "sns:Publish",
        Resource: topicArn,
        Condition: { StringEquals: { "AWS:SourceAccount": input.awsAccountId } },
      }],
    }),
  }));

  const destination = { Enabled: true, MatchingEventTypes: SES_EVENT_TYPES, SnsDestination: { TopicArn: topicArn } };
  try {
    await clients.ses.send(new CreateConfigurationSetEventDestinationCommand({
      ConfigurationSetName: input.configurationSet, EventDestinationName: EVENT_DESTINATION_NAME, EventDestination: destination,
    }));
  } catch (err) {
    if (errName(err) !== "AlreadyExistsException") throw err;
    await clients.ses.send(new UpdateConfigurationSetEventDestinationCommand({
      ConfigurationSetName: input.configurationSet, EventDestinationName: EVENT_DESTINATION_NAME, EventDestination: destination,
    }));
  }

  const sub = await clients.sns.send(new SubscribeCommand({
    TopicArn: topicArn, Protocol: "https", Endpoint: input.endpoint, ReturnSubscriptionArn: true,
  }));
  const subscriptionArn = sub.SubscriptionArn && sub.SubscriptionArn !== "pending confirmation" ? sub.SubscriptionArn : null;

  // The instance moved to another address: drop the subscription to the old one, or every event
  // would arrive twice while both addresses answer. Best effort; a role without these two
  // permissions keeps the old subscription, which only matters after an address change.
  try {
    const path = new URL(input.endpoint).pathname;
    const subs = await clients.sns.send(new ListSubscriptionsByTopicCommand({ TopicArn: topicArn }));
    for (const s of subs.Subscriptions ?? []) {
      if (s.Protocol !== "https" || !s.Endpoint || s.Endpoint === input.endpoint || !s.SubscriptionArn?.startsWith("arn:")) continue;
      if (new URL(s.Endpoint).pathname === path) await clients.sns.send(new UnsubscribeCommand({ SubscriptionArn: s.SubscriptionArn }));
    }
  } catch {}
  return { topicArn, subscriptionArn };
}

/** Removes what provisionRegion created. Identities in the region are left alone. */
export async function deprovisionRegion(clients: AwsClients, configurationSet: string, topicArn: string | null): Promise<void> {
  try {
    await clients.ses.send(new DeleteConfigurationSetCommand({ ConfigurationSetName: configurationSet }));
  } catch (err) {
    if (errName(err) !== "NotFoundException") throw err;
  }
  if (topicArn) await clients.sns.send(new DeleteTopicCommand({ TopicArn: topicArn }));
}

export interface AccountHealth {
  sandbox: boolean;
  sendingEnabled: boolean;
  quotaPerDay: number;
  sentLast24h: number;
  maxSendRate: number;
  bounceRate: number | null;
  complaintRate: number | null;
}

/** Sandbox state, quotas and the account reputation metrics SES publishes to CloudWatch. */
export async function getAccountHealth(clients: AwsClients): Promise<AccountHealth> {
  const [account, reputation] = await Promise.all([
    clients.ses.send(new GetAccountCommand({})),
    reputationMetrics(clients).catch(() => ({ bounceRate: null, complaintRate: null })),
  ]);
  return {
    sandbox: !(account.ProductionAccessEnabled ?? false),
    sendingEnabled: account.SendingEnabled ?? false,
    quotaPerDay: account.SendQuota?.Max24HourSend ?? 0,
    sentLast24h: account.SendQuota?.SentLast24Hours ?? 0,
    maxSendRate: account.SendQuota?.MaxSendRate ?? 0,
    ...reputation,
  };
}

async function reputationMetrics(clients: AwsClients): Promise<{ bounceRate: number | null; complaintRate: number | null }> {
  const end = new Date();
  const start = new Date(end.getTime() - 24 * 3600 * 1000);
  const out = await clients.cloudwatch.send(new GetMetricDataCommand({
    StartTime: start, EndTime: end, ScanBy: "TimestampDescending",
    MetricDataQueries: ["BounceRate", "ComplaintRate"].map((name) => ({
      Id: name.toLowerCase(),
      MetricStat: { Metric: { Namespace: "AWS/SES", MetricName: `Reputation.${name}` }, Period: 86400, Stat: "Average" },
    })),
  }));
  const latest = (id: string) => out.MetricDataResults?.find((r) => r.Id === id)?.Values?.[0] ?? null;
  return { bounceRate: latest("bouncerate"), complaintRate: latest("complaintrate") };
}

export interface ProductionAccessRequest { websiteUrl: string; useCase: string; mailType: "TRANSACTIONAL" | "MARKETING" }

/** Asks AWS to move the region out of the SES sandbox. AWS answers by email within a day or two. */
export async function requestProductionAccess(clients: AwsClients, req: ProductionAccessRequest): Promise<void> {
  await clients.ses.send(new PutAccountDetailsCommand({
    MailType: req.mailType, WebsiteURL: req.websiteUrl, UseCaseDescription: req.useCase, ContactLanguage: "EN", ProductionAccessEnabled: true,
  }));
}
