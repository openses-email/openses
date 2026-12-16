<p align="center">
  <a href="https://openses.email">
    <img src="apps/web/public/icon.svg" width="88" alt="OpenSES logo">
  </a>
</p>

<h1 align="center">OpenSES</h1>

<p align="center">
  <strong>The open-source email platform for founders, on your own Amazon SES.</strong><br>
  An open-source alternative to Loops, Resend, SendGrid, Mailgun and Postmark. Bring your own SES:
  you pay Amazon's price and keep your domain reputation.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" alt="License: AGPL-3.0"></a>
  <a href="https://www.npmjs.com/package/openses-sdk"><img src="https://img.shields.io/npm/v/openses-sdk?label=openses-sdk" alt="openses-sdk on npm"></a>
  <a href="https://www.npmjs.com/package/openses-cli"><img src="https://img.shields.io/npm/v/openses-cli?label=openses-cli" alt="openses-cli on npm"></a>
</p>

<p align="center">
  <a href="https://openses.email"><strong>Website</strong></a>
  ·
  <a href="https://openses.email/docs"><strong>Docs</strong></a>
  ·
  <a href="docs/self-hosting.md"><strong>Self-hosting guide</strong></a>
  ·
  <a href="#public-api"><strong>Public API</strong></a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/openses-sdk">TypeScript SDK</a>
  ·
  <a href="https://www.npmjs.com/package/openses-cli">CLI</a>
  ·
  <a href="https://github.com/openses-email/mcp-server">MCP server</a>
  ·
  <a href="https://github.com/openses-email/n8n-nodes-openses">n8n node</a>
  ·
  <a href="https://github.com/openses-email/plugin">Claude plugin</a>
</p>

<br>

Amazon SES sends email for $0.10 per 1,000, but it is only a sending pipe. OpenSES is everything
around it: an API, a dashboard, an inbox and marketing tools, running in your own AWS account.
Email goes out through your SES, so there is no markup on sending and no shared reputation.

## Features

| | |
|---|---|
| **Send API** | One HTTP call or the SDK, with templates, attachments, scheduling and idempotency keys |
| **Transactional** | One template per kind (verification code, receipt, password reset), sent with `template` + `variables`, with stats per kind |
| **Email log** | Every email with its delivery timeline: sent, delivered, opened, bounced, complained |
| **Webhooks** | Signed events for delivery, bounces, complaints and inbound mail, retried with backoff |
| **Inbox** | Receive mail on your domain, read it as threads and reply from the dashboard |
| **Contacts** | Topics for consent, segments built from rules, a hosted unsubscribe page |
| **Campaigns** | One email to a segment or topic, now or scheduled, paced, with one-click unsubscribe |
| **Automations** | Several emails per person over days: onboarding, trial reminders, sales follow-ups that stop when someone replies |
| **Suppressions** | Bounces and complaints are blocked automatically and mirrored to SES |
| **Domains** | DKIM, SPF, DMARC and a custom MAIL FROM, with the DNS records listed and checked for you |
| **AI agents** | An MCP server for Claude, ChatGPT and Cursor to read the inbox, send and check delivery |
| **AI writer** | Draft and rewrite replies with your own Anthropic, OpenAI or DeepSeek key |

OpenSES is built to be self-hosted by one team, in that team's own AWS account, for its own email.
An instance has one account and one AWS account (with as many SES regions as you enable). The first
person to open it creates the login that owns it; everyone else joins through an invitation link.
There is no public sign-up, no plans and no limits; every feature is on.

## Install

OpenSES installs into your own AWS account with one command. You need an AWS account, AWS
credentials in your terminal, Node 22 and pnpm 10.

```bash
git clone https://github.com/openses-email/openses.git
cd openses
pnpm install
pnpm selfhost setup
```

Setup shows the AWS account it found, asks for a region, an address (one from AWS, or your own
domain) and a database (it can create one for you), then deploys. About 15 minutes later it prints
the address of your instance. Open it, create the owner's login, and the wizard in the dashboard
connects SES and adds your first domain.

| | |
|---|---|
| `pnpm selfhost setup` | Install, or change an answer |
| `pnpm selfhost update` | Get the latest version and deploy it |
| `pnpm selfhost doctor` | Check your machine, AWS and the running instance |
| `pnpm selfhost remove` | Take it down |

What you get is one Lambda function behind CloudFront that serves the dashboard and the API on one
address, a one-minute schedule for background work, and PostgreSQL. Tables are created and updated
by the deploy itself.

- **[Self-hosting guide](docs/self-hosting.md)**: what is installed and what it costs, your own
  domain, the SES sandbox, updating, backups, removing.
- **[Configuration](docs/configuration.md)**: every setting, unattended installs, deploying by hand.
- **[Troubleshooting](docs/troubleshooting.md)**

## Send your first email

```bash
npm install openses-sdk
```

```ts
import { OpenSES } from 'openses-sdk';

const openses = new OpenSES({ apiKey: process.env.OPENSES_API_KEY, baseUrl: 'https://mail.yourcompany.com' });

await openses.emails.send({
  from: 'hello@yourcompany.com',
  to: 'dana@example.com',
  subject: 'Welcome',
  html: '<p>Thanks for signing up.</p>',
});
```

Or use the [CLI](https://www.npmjs.com/package/openses-cli) (`npm install -g openses-cli`), or plain
HTTP (see [Public API](#public-api)).

## Sponsor OpenSES

OpenSES is free and has no paid tier in this repository. If it saves you money on email, you can
support development on Open Collective: https://opencollective.com/openses

## Repository layout

```
  apps/api/           # Hono API: /api/app (dashboard), /api/v1 (public), /ingest (SNS). Lambda or Node.
  apps/web/           # Vite + React dashboard (static build)
  packages/db/        # Drizzle schema, migrations, database client
  packages/ses/       # AWS: credentials, BYODKIM, identities, region provisioning, sending, SNS verification
  scripts/selfhost.mjs # pnpm selfhost setup | update | doctor | remove
  sst.config.ts       # the whole deployment
  docs/               # self-hosting guide, configuration, troubleshooting
```

## Development

To work on OpenSES on your machine you need Node 22, pnpm 10, Docker and AWS credentials in the
environment.

```bash
pnpm install
pnpm selfhost dev             # creates .env, starts Postgres in Docker, creates the tables, runs both apps
```

The dashboard is on http://localhost:6804 and the API on :6805. Create the first login and run
setup; connect AWS with "This server's role", which here means your own AWS credentials.

SES delivers events to an HTTPS address, so the API must be reachable from the internet before a
region is enabled. Locally: `ngrok http 6805` and set `API_URL` in `.env` to the tunnel address.

```bash
pnpm dev                      # the two apps, when Postgres is already running
pnpm typecheck                # every package
pnpm db:generate              # new migration after editing packages/db/src/schema.ts
pnpm db:migrate               # apply migrations to the database in DATABASE_URL
```

## Signing in

Email and password. The first person to open a new instance creates the owner's login; after that
the login page only signs people in. To add someone, an owner or admin invites their address in
Settings › Members and passes on the link it shows: the link works once, expires after two weeks, and
lets that person choose a name and password. Sign-in and invitation attempts are rate limited per
visitor and per address. There is no password reset by email: remove the member and invite them again.

## Connecting AWS

One AWS account per instance, any number of its SES regions.

- **This server's role**: the API's own credentials. On an installed instance that is the Lambda role in the
  AWS account you deployed to; in development, your AWS CLI profile. Nothing is stored.
- **Access keys**: an IAM user of the same AWS account, for when you would rather not use the server's
  role. Give it the permissions in the `permissions` list of `sst.config.ts`. The secret key is sealed
  at rest with `ENCRYPTION_KEY` and never returned by the API.

## How a domain is verified

1. `POST /api/app/domains` generates a 2048-bit RSA key pair, seals the private key with
   `ENCRYPTION_KEY`, and calls `CreateEmailIdentity` with BYODKIM (selector `openses`). The same key is
   reused when the domain is added to a second region, so one TXT record covers all regions.
2. A custom MAIL FROM domain `send.<domain>` is set unless the identity already had one.
3. The response lists the DNS records: `openses._domainkey` TXT, `send` MX and SPF TXT, `_dmarc` TXT
   (and the receiving MX when inbound is on).
4. `POST /api/app/domains/:id/check` reads `GetEmailIdentity` and looks every record up over
   DNS-over-HTTPS; `status` becomes `verified` when SES reports the identity verified for sending.

A domain that is already verified in SES (by another tool or the console) is adopted without touching its DKIM.
Configuration sets are passed per send, never attached to the identity.

## Public API

Bearer API keys (`os_test_` in development, `os_live_` in production), hashed in the database, with
`full`, `send` or `read` access. Served under `/api/v1` and, as a shorter alias,
under `/v1`.

- `POST /v1/emails` (alias `/v1/emails/send`) takes `from`, `to`, `cc`, `bcc`,
  `reply_to`, `subject`, `html`, `text`, `headers`, `attachments[{filename, content, content_type}]`,
  `tags`, `tag`, `scheduled_at`, plus `template` (id or name) with `variables` (string values), and an
  optional `Idempotency-Key` header. Send JSON with `Content-Type: application/json`.
  `GET /v1/emails`, `GET /v1/emails/:id`, `POST /v1/emails/:id/cancel`.
- `GET /v1/templates?domain=`, `GET /v1/templates/:id`, `PUT /v1/templates` (upsert by name).
- `POST /v1/contacts` upserts a contact on a domain (`domain`, `email`, `name`, `properties`, `topics`);
  `GET /v1/contacts?domain=`, `GET /v1/contacts/:id`, `POST /v1/contacts/:id/unsubscribe`, `DELETE`.
- `GET /v1/automations`, `PUT /v1/automations` (upsert with steps), `POST /v1/automations/:id/enroll`
  with `contact_id` or `email` (the contact is created when needed), `POST /v1/automations/:id/stop`.
- An automation can be for a segment: `GET /v1/automations/:id/audience` shows who it would email,
  `POST /v1/automations/:id/enroll-audience` enrolls them all at the automation's speed, and with
  `exit_on_leave` a contact who stops matching the segment is taken out. `/v1/sequences/*` still
  works as an alias.
- `GET /v1/domains`, `GET /v1/topics`, `GET /v1/inboxes`, `GET /v1/threads`, `GET /v1/threads/:id`,
  `POST /v1/threads/:id/reply`, `PUT`/`DELETE /v1/threads/:id/draft` (a reply kept for a person to
  review and send), `PATCH /v1/threads/:id`.
- `GET`/`POST /v1/suppressions`, `DELETE /v1/suppressions/:email`; `GET`/`POST /v1/webhooks`,
  `DELETE /v1/webhooks/:id` (these need a `full` key that covers every domain).

The full reference, with examples, is at https://openses.email/docs.

## Modules

Everything below is per main domain; alias domains share it.

- **Templates**: subject + HTML + text with `{{variables}}`; the variable list is derived on save.
  Emails sent with a template are grouped by it on the Transactional page.
- **Webhooks**: account-wide HTTPS endpoints, payload `{ id, type, created_at, data }` with
  event names (`email.delivered`, `email.bounced`, `email.received`, …), signed with
  `X-OpenSES-Signature: t=<unix>,v1=<hex hmac-sha256(secret, "<t>.<body>")>`, retried with backoff
  by the jobs runner. `email.received` carries the parsed text, attachments and a one-hour presigned
  link to the raw message in your bucket.
- **Suppressions**: a local table mirrored with the SES account-level list of every enabled region.
  Hard bounces and complaints land there from the event pipeline; the send path refuses suppressed
  recipients with `400 suppressed`.
- **Contacts, topics, segments**: consent is per topic (no topics = transactional only). Segment
  rules compile to SQL. The hosted preference page lives at `/u/:token`; marketing sends carry
  `List-Unsubscribe` and the RFC 8058 one-click header.
- **Campaigns** (one email each): audience = segment ∩ topic minus suppressed, frozen into recipient rows when the
  send starts, spread round-robin across the chosen sender addresses and paced by the sending speed
  (the jobs runner sends one batch per tick).
- **Automations**: ordered steps with delays; enrollments are scheduled as jobs. Sales mode threads
  follow-ups under the first email (`In-Reply-To`, `Re:` subject); marketing mode sends standalone
  emails with unsubscribe links. Triggers: API, contact created, topic subscribed, segment joined.
  A reply to an inbox, or an unsubscribe, ends the enrollment.
- **Inbox**: turning receiving on for a domain creates a receipt rule in the region's active rule
  set (or the `openses` set) that stores mail in an S3 bucket in your account
  (`openses-inbound-<account>-<region>`) and notifies the region's topic. Messages are parsed with
  mailparser, threaded by `In-Reply-To`/`References` or by correspondent and subject, and replies go
  out through SES from the inbox address with the right threading headers. A domain can receive on a
  subdomain (`inboundSubdomain`, e.g. `mail`) so its own MX record stays with another mailbox
  provider; inboxes then send from the domain with `Reply-To` at the subdomain. Attachments and inline
  images are stored next to the raw message in the bucket (the database keeps metadata); HTML is
  capped at 1 MB with oversized `data:` images stripped, text at 200 KB, so long threads stay fast.

## Storage footprint

Millions of emails must stay cheap, so nothing is stored one row per event:

- An email is one row. Its SES events are appended to a `timeline` jsonb column as
  `{type, at, detail}`; the raw SES payload is not kept. About 1 KB per email with four events.
- Bodies (`html`, `text`) are the only large fields. `privacy.storeBodies` turns them off; otherwise
  `privacy.bodyRetentionDays` (default 30) clears them later while metadata and timeline stay.
- Webhook deliveries keep the newest 200 per endpoint, and successful ones for 30 days.
- API usage is one counter row per key and day (`api_key_usage`); only failed calls are kept as rows,
  the newest 100 per key.
- Inbound attachments and raw messages live in the customer's S3 bucket; the database holds metadata.

The hourly maintenance step of the cron (`services/maintenance.ts`) enforces all of this. Owners can export
the account as JSON, erase a single address, or delete the account from Settings › General; every dashboard
change is written to a per-account audit log (Settings › Audit log). See `SECURITY.md` for the protections built in.

## Scheduling and background work

Everything delayed is a row in `jobs` (`type`, `payload`, `run_at`): scheduled sends, webhook
deliveries, broadcast ticks, sequence steps. An EventBridge rule runs the cron Lambda every minute;
it claims due rows in batches of 100 with `FOR UPDATE SKIP LOCKED`, runs them concurrently, and keeps
draining for up to four minutes. Failures retry with exponential backoff up to `max_attempts`; a job
locked for more than five minutes is considered dead and picked up again. Ticks may overlap safely.
No SQS, no per-region EventBridge, nothing to drain.

## Extending

`apps/api/src/extensions.ts` and `apps/web/src/lib/extensions.tsx` list the points where an add-on can
change behaviour without patching the core: who may sign up, how people sign in, a check before a send,
extra routes, extra Settings tabs. An add-on is a folder under `apps/api/src/addons/` and `apps/web/src/addons/`; none ships
here. `OPENSES_ENTRY` and `OPENSES_EXTRA_ENV` let a deployment start from an add-on's entry file and
pass its settings through.

## Analytics

Off by default: nothing is loaded and nothing is sent. To measure your own instance, set `GTAG_ID`
(a Google tag id such as `G-XXXXXXXXXX`, or a Tag Manager container id such as `GTM-XXXXXXX`)
before building the dashboard. Page views carry the path
only, with ids replaced by `:id`, and events carry fixed names, never customer data.

## License

AGPL-3.0-only, copyright the OpenSES contributors. See `LICENSE` and `NOTICE`. To report a vulnerability, see `SECURITY.md`; to contribute, see
`CONTRIBUTING.md`.
