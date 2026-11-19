/// <reference path="./.sst/platform/config.d.ts" />

/**
 * The whole OpenSES deployment, in your own AWS account: one Lambda that serves the API, the MCP
 * server, SNS ingest and the dashboard behind a CloudFront address; a one-minute cron that runs the
 * jobs table; a function that creates and updates the tables on every deploy; and, if you ask for it,
 * a small PostgreSQL database.
 *
 * `pnpm selfhost setup` asks the questions, writes the answers to `.env.<stage>` and runs this. To
 * drive it by hand, see docs/configuration.md. Settings read at deploy time:
 *
 *   OPENSES_AWS_REGION  where the stack lives (default us-east-1)
 *   OPENSES_HOST        your own address, e.g. mail.example.com. Unset: a CloudFront address.
 *   OPENSES_DNS         where that host's DNS is: route53 (default), cloudflare, or none with
 *                       OPENSES_CERT_ARN (a validated ACM certificate in us-east-1)
 *   OPENSES_DATABASE    rds: create a PostgreSQL database here (secret DatabasePassword).
 *                       url (default): use your own (secret DatabaseUrl).
 *   OPENSES_DATABASE_SIZE  instance class of that database (default db.t4g.micro)
 *   OPENSES_MIGRATE     off: do not touch the tables on deploy
 *
 * Secrets (`npx sst secret set <Name> <value> --stage <stage>`): EncryptionKey, always; then
 * DatabaseUrl or DatabasePassword.
 *
 * Advanced, for a dashboard on a separate host: OPENSES_DOMAIN=example.com puts the API at
 * api.<domain> (DNS on Cloudflare) and expects the dashboard at app.<domain>, built and hosted by you.
 */
export default $config({
  app(input) {
    // Production cannot be removed by accident. `pnpm selfhost remove` lifts this on purpose.
    const keep = input?.stage === "production" && process.env.OPENSES_ALLOW_REMOVE !== "true";
    return {
      name: "openses",
      removal: keep ? "retain" : "remove",
      protect: keep,
      home: "aws",
      providers: {
        aws: { region: process.env.OPENSES_AWS_REGION ?? "us-east-1" },
        ...(process.env.OPENSES_DOMAIN || process.env.OPENSES_DNS === "cloudflare" ? { cloudflare: true } : {}),
      },
    };
  },
  async run() {
    const { existsSync } = await import("node:fs");
    const production = $app.stage === "production";
    const keep = production && process.env.OPENSES_ALLOW_REMOVE !== "true";
    const encryptionKey = new sst.Secret("EncryptionKey");

    // Where it is served. One address for everything, unless OPENSES_DOMAIN splits API and dashboard.
    const domain = process.env.OPENSES_DOMAIN;
    const host = domain ? `api.${domain}` : process.env.OPENSES_HOST;
    const dns = process.env.OPENSES_DNS ?? "route53";
    const router = new sst.aws.Router("Router", {
      domain: !host
        ? undefined
        : domain || dns === "cloudflare"
          ? { name: host, dns: sst.cloudflare.dns() }
          : dns === "none"
            ? { name: host, dns: false, cert: process.env.OPENSES_CERT_ARN }
            : { name: host, dns: sst.aws.dns() },
    });
    const origin = host ? `https://${host}` : router.url;
    const appUrl = domain ? `https://app.${domain}` : process.env.OPENSES_APP_URL ?? origin;

    // The dashboard is served by the API unless it lives on a host of its own.
    const servesDashboard = !domain && !process.env.OPENSES_APP_URL;
    if (servesDashboard && !existsSync("apps/web/dist/index.html")) {
      throw new Error("The dashboard is not built yet. Run `pnpm selfhost deploy` (it builds, then deploys), or `pnpm --filter @openses/web build` first.");
    }

    // The database: one created here, or your own.
    let databaseUrl: $util.Output<string>;
    if (process.env.OPENSES_DATABASE === "rds") {
      const password = new sst.Secret("DatabasePassword");
      const vpc = await aws.ec2.getVpc({ default: true });
      // Lambda reaches it over the internet, like any hosted Postgres: TLS only (RDS refuses plain
      // connections on PostgreSQL 15 and later) and a long generated password.
      const access = new aws.ec2.SecurityGroup("DatabaseAccess", {
        vpcId: vpc.id,
        description: "OpenSES database: PostgreSQL over TLS",
        ingress: [{ protocol: "tcp", fromPort: 5432, toPort: 5432, cidrBlocks: ["0.0.0.0/0"] }],
      });
      const database = new aws.rds.Instance("Database", {
        identifier: `openses-${$app.stage}`,
        engine: "postgres",
        engineVersion: "17",
        autoMinorVersionUpgrade: true,
        instanceClass: process.env.OPENSES_DATABASE_SIZE ?? "db.t4g.micro",
        allocatedStorage: 20,
        maxAllocatedStorage: 200,
        storageType: "gp3",
        storageEncrypted: true,
        dbName: "openses",
        username: "openses",
        password: password.value,
        publiclyAccessible: true,
        vpcSecurityGroupIds: [access.id],
        backupRetentionPeriod: 7,
        deletionProtection: keep,
        // Removing production leaves one last snapshot behind.
        skipFinalSnapshot: !production,
        finalSnapshotIdentifier: production ? "openses-final" : undefined,
        applyImmediately: true,
      });
      databaseUrl = $interpolate`postgres://openses:${password.value}@${database.address}:5432/openses?sslmode=require`;
    } else {
      databaseUrl = new sst.Secret("DatabaseUrl").value;
    }

    // An add-on (apps/api/src/addons/<name>, see apps/api/src/extensions.ts) names its own entry file and
    // the settings it needs passed through to the functions. Unset, the core runs as it is.
    const entry = process.env.OPENSES_ENTRY ?? "apps/api/src/lambda";
    const extra = Object.fromEntries((process.env.OPENSES_EXTRA_ENV ?? "").split(",").map((k) => k.trim()).filter(Boolean).map((k) => [k, process.env[k] ?? ""]));

    const environment = {
      NODE_ENV: "production",
      DATABASE_URL: databaseUrl,
      ENCRYPTION_KEY: encryptionKey.value,
      API_URL: origin,
      APP_URL: appUrl,
      COOKIE_DOMAIN: domain ? `.${domain}` : "",
      API_KEY_PREFIX: production ? "os_live_" : "os_test_",
      // CloudFront appends the viewer's address to X-Forwarded-For and the function URL passes it on, so the last entry is the client.
      TRUSTED_PROXY_HOPS: "0",
      ...(servesDashboard ? { WEB_DIR: "web" } : {}),
      ...extra,
    };

    /** What the API needs in the AWS account it runs in (SES, its SNS topics, reputation metrics, role assumption). */
    const permissions = [
      { actions: ["ses:*"], resources: ["*"] },
      { actions: ["sns:CreateTopic", "sns:DeleteTopic", "sns:SetTopicAttributes", "sns:GetTopicAttributes", "sns:Subscribe", "sns:Unsubscribe", "sns:ListSubscriptionsByTopic"], resources: ["*"] },
      { actions: ["cloudwatch:GetMetricData"], resources: ["*"] },
      // Inbound mail: the receipt rule writes to a bucket OpenSES creates in this account.
      { actions: ["s3:CreateBucket", "s3:ListBucket", "s3:GetBucketLocation", "s3:PutBucketPolicy", "s3:PutBucketPublicAccessBlock", "s3:GetObject", "s3:PutObject"], resources: ["arn:aws:s3:::openses-inbound-*", "arn:aws:s3:::openses-inbound-*/*"] },
      { actions: ["sts:AssumeRole", "sts:GetCallerIdentity"], resources: ["*"] },
      // Link domains on the stack's own account (environment credentials): certificate, distribution, Route 53 records.
      { actions: ["acm:RequestCertificate", "acm:DescribeCertificate", "acm:DeleteCertificate", "acm:AddTagsToCertificate"], resources: ["*"] },
      { actions: ["cloudfront:CreateDistribution", "cloudfront:CreateDistributionWithTags", "cloudfront:GetDistribution", "cloudfront:GetDistributionConfig", "cloudfront:UpdateDistribution", "cloudfront:DeleteDistribution", "cloudfront:TagResource"], resources: ["*"] },
      { actions: ["route53:ListHostedZonesByName", "route53:ChangeResourceRecordSets", "route53:GetChange"], resources: ["*"] },
    ];

    const shared = {
      runtime: "nodejs22.x" as const,
      architecture: "arm64" as const,
      memory: "1024 MB",
      environment,
      permissions,
      nodejs: { format: "esm" as const },
    };

    // Tables are created and updated here, on every deploy, before the new code takes requests.
    const migrated =
      process.env.OPENSES_MIGRATE === "off"
        ? []
        : [
            new aws.lambda.Invocation("Migration", {
              functionName: new sst.aws.Function("Migrate", {
                runtime: shared.runtime,
                architecture: shared.architecture,
                memory: "512 MB",
                timeout: "5 minutes",
                handler: "apps/api/src/migrate.handler",
                environment: { DATABASE_URL: databaseUrl },
                copyFiles: [{ from: "packages/db/migrations", to: "migrations" }],
                nodejs: shared.nodejs,
              }).name,
              // A new input every deploy, so every deploy runs it. Applied migrations are skipped.
              input: JSON.stringify({ deploy: Date.now() }),
            }),
          ];

    const api = new sst.aws.Function(
      "Api",
      {
        ...shared,
        handler: `${entry}.api`,
        timeout: "30 seconds",
        copyFiles: servesDashboard ? [{ from: "apps/web/dist", to: "web" }] : undefined,
        // Hono sets CORS for the dashboard origin (with credentials); the function URL must not add its own.
        url: { cors: false, router: { instance: router } },
      },
      { dependsOn: migrated },
    );

    // The jobs runner shares the API's role: customer roles trust exactly one principal (the API's,
    // from principalArn()), and sequence steps and broadcasts assume those roles from here.
    new sst.aws.Cron("Jobs", {
      schedule: "rate(1 minute)",
      // A few database connections, so a broadcast tick can send several emails at once.
      function: { ...shared, environment: { ...environment, DATABASE_POOL_MAX: "8" }, role: api.nodes.role.arn, handler: `${entry}.cron`, timeout: "5 minutes" },
    });

    // `cdn` is what a DNS record for your own host points at when its DNS is not managed here.
    return { url: appUrl, api: origin, cdn: router.nodes.cdn.nodes.distribution.domainName, functionUrl: api.url };
  },
});
