<p align="center">
  <a href="https://openses.email">
    <img src="apps/web/public/icon.svg" width="88" alt="OpenSES logo">
  </a>
</p>

<h1 align="center">OpenSES</h1>

<p align="center">
  <strong>The open-source email platform for founders, on your own Amazon SES.</strong><br>
  Mailbox, campaigns, automations, contacts and a transactional API in one dashboard, running in
  your own AWS account. An open-source alternative to Loops, Resend, Mailchimp and SendGrid.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" alt="License: AGPL-3.0"></a>
  <a href="https://github.com/openses-email/openses/stargazers"><img src="https://img.shields.io/github/stars/openses-email/openses?style=flat&color=4361ee" alt="GitHub stars"></a>
  <a href="https://www.npmjs.com/package/openses-sdk"><img src="https://img.shields.io/npm/v/openses-sdk?label=openses-sdk" alt="openses-sdk on npm"></a>
  <a href="https://www.npmjs.com/package/openses-cli"><img src="https://img.shields.io/npm/v/openses-cli?label=openses-cli" alt="openses-cli on npm"></a>
  <a href="https://www.npmjs.com/package/openses-mcp"><img src="https://img.shields.io/npm/v/openses-mcp?label=openses-mcp" alt="openses-mcp on npm"></a>
</p>

<p align="center">
  <a href="https://openses.email"><strong>Website</strong></a>
  ·
  <a href="https://openses.email/docs"><strong>Docs</strong></a>
  ·
  <a href="docs/self-hosting.md"><strong>Self-hosting guide</strong></a>
  ·
  <a href="docs/api.md"><strong>Public API</strong></a>
  ·
  <a href="https://openses.email/academy"><strong>SES Academy</strong></a>
</p>

<p align="center">
  <a href="https://github.com/openses-email/openses-node">TypeScript SDK</a>
  ·
  <a href="https://github.com/openses-email/cli">CLI</a>
  ·
  <a href="https://github.com/openses-email/mcp-server">MCP server</a>
  ·
  <a href="https://github.com/openses-email/n8n-nodes-openses">n8n node</a>
  ·
  <a href="https://github.com/openses-email/plugin">Claude plugin</a>
  ·
  <a href="https://github.com/openses-email/agent-skill">Agent skill</a>
</p>

<p align="center"><strong>Works with your AI agent:</strong></p>
<p align="center">
  <img src=".github/assets/agents/claude.png" width="32" alt="Claude" title="Claude">&nbsp;
  <img src=".github/assets/agents/chatgpt.png" width="32" alt="ChatGPT" title="ChatGPT">&nbsp;
  <img src=".github/assets/agents/codex.png" width="32" alt="Codex" title="Codex">&nbsp;
  <img src=".github/assets/agents/grok.png" width="32" alt="Grok" title="Grok">&nbsp;
  <img src=".github/assets/agents/hermes.png" width="32" alt="Hermes" title="Hermes">
</p>

<br>

<p align="center">
  <img src=".github/assets/screenshots/overview.png" alt="The OpenSES dashboard: emails sent, delivered and opened on acme.com" width="100%">
</p>

## Why OpenSES

Amazon SES sends email for **$0.10 per 1,000**, but it is only a sending pipe: no inbox, no
campaigns, no automations, no contact list. So most teams pay an email tool on top of it, priced by
the size of their list. OpenSES is that missing product, open source and installed in your own AWS
account. Email goes out through your SES, so there is no markup on sending and no shared reputation.

What 25,000 contacts cost a month, at each tool's list price:

| Tool | Plan | Per month |
|---|---|---|
| Mailchimp | Standard | $340 |
| MailerLite | Power | $239 |
| Resend | Marketing + Pro sending | $200 |
| Kit | Creator | $199 |
| Loops | Growth | $199 |
| **OpenSES** | **Self-hosted** | **$10 of SES for 100,000 emails (4 to each contact), plus your AWS hosting** |

Prices from each vendor's pricing page, checked 13 December 2026. Hosting is one Lambda function and
a PostgreSQL database: about $15 a month with Amazon RDS, less with a database you already run. The
full comparison, with a calculator, is at [openses.email/pricing](https://openses.email/pricing).

## Features

<table>
  <tr>
    <td width="50%"><img src=".github/assets/screenshots/mailbox.png" alt="Mailbox: shared inboxes with threads and replies"></td>
    <td width="50%"><img src=".github/assets/screenshots/campaigns.png" alt="Campaigns: one email to a segment, with delivery and open stats"></td>
  </tr>
  <tr>
    <td><strong>Mailbox</strong>: receive mail on your domain in shared inboxes (hi@, support@) and reply as a team.</td>
    <td><strong>Campaigns</strong>: one email to a segment or topic, now or scheduled, paced, with one-click unsubscribe.</td>
  </tr>
  <tr>
    <td><img src=".github/assets/screenshots/automations.png" alt="Automations: an onboarding flow of several emails over days"></td>
    <td><img src=".github/assets/screenshots/contacts.png" alt="Contacts: properties, topics and segments"></td>
  </tr>
  <tr>
    <td><strong>Automations</strong>: several emails per person over days, such as onboarding, trial reminders and sales follow-ups that stop when someone replies.</td>
    <td><strong>Contacts</strong>: topics for consent, segments built from rules, and a hosted unsubscribe page.</td>
  </tr>
</table>

| | |
|---|---|
| **Send API** | One HTTP call or the SDK, with templates, attachments, scheduling and idempotency keys |
| **Transactional** | One template per kind (verification code, receipt, password reset), sent with `template` + `variables`, with stats per kind |
| **Email log** | Every email with its delivery timeline: sent, delivered, opened, bounced, complained |
| **Webhooks** | Signed events for delivery, bounces, complaints and inbound mail, retried with backoff |
| **Suppressions** | Bounces and complaints are blocked automatically and mirrored to SES |
| **Domains** | DKIM, SPF, DMARC and a custom MAIL FROM, with the DNS records listed and checked for you |
| **AI agents** | An MCP server for Claude, ChatGPT, Codex and Cursor to read the inbox, send and check delivery |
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

New to SES? Your account starts in the SES sandbox (200 emails a day, verified recipients only)
until AWS grants production access. The [SES Academy](https://openses.email/academy) walks through
it, from the request letter to SPF, DKIM and DMARC.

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

Or use the [CLI](https://github.com/openses-email/cli) (`npm install -g openses-cli`), or plain HTTP
(see the [Public API](docs/api.md)).

## Use it from your AI agent

Every instance serves an MCP server at `/mcp`. Create an API key in the dashboard (**API & MCP**),
then add the server to Claude Code, Codex, Cursor or any MCP client:

```bash
claude mcp add --transport http openses https://mail.yourcompany.com/mcp \
  --header "Authorization: Bearer $OPENSES_API_KEY"
```

Then ask in plain words: *"Reply to the unread support emails"*, *"Did the welcome email reach
dana@northwind.io?"*, *"Add everyone who signed up this week to the onboarding automation"*. A key
can be limited to **read** or **send** access and to one domain; drafts wait for a person to send
them. For clients that only run local servers there is the
[`openses-mcp`](https://github.com/openses-email/mcp-server) package, and for n8n the
[community node](https://github.com/openses-email/n8n-nodes-openses).

## Documentation

| | |
|---|---|
| [Self-hosting guide](docs/self-hosting.md) | What is installed and what it costs, your own domain, the SES sandbox, updating, backups, removing |
| [Configuration](docs/configuration.md) | Every setting, unattended installs, deploying by hand |
| [Troubleshooting](docs/troubleshooting.md) | Common errors during setup and sending |
| [Public API](docs/api.md) | Every endpoint, with the full reference and examples at [openses.email/docs](https://openses.email/docs) |
| [How OpenSES works](docs/how-it-works.md) | Sign-in, AWS connection, domain verification, each module, storage, background jobs, extension points |
| [SES Academy](https://openses.email/academy) | Free lessons on Amazon SES and email delivery |

## Tech stack

- **TypeScript** throughout, in a pnpm workspace
- **API**: [Hono](https://hono.dev), running on AWS Lambda or plain Node
- **Dashboard**: Vite, React and Tailwind CSS, served as a static build
- **Database**: PostgreSQL with [Drizzle](https://orm.drizzle.team) migrations
- **Email**: Amazon SES for sending and receiving, SNS for delivery events, S3 for inbound mail
- **Deploy**: [SST](https://sst.dev), one Lambda function behind CloudFront and an EventBridge schedule

## Repository layout

```
  apps/api/           # Hono API: /api/app (dashboard), /api/v1 (public), /mcp, /ingest (SNS). Lambda or Node.
  apps/web/           # Vite + React dashboard (static build)
  packages/db/        # Drizzle schema, migrations, database client
  packages/ses/       # AWS: credentials, BYODKIM, identities, region provisioning, sending, SNS verification
  scripts/selfhost.mjs # pnpm selfhost setup | update | doctor | remove | dev
  sst.config.ts       # the whole deployment
  docs/               # self-hosting guide, configuration, troubleshooting, API, internals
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

## Contributing

Bug reports, fixes and ideas are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md), then open an
[issue](https://github.com/openses-email/openses/issues/new/choose) or a pull request. Please follow
the [code of conduct](CODE_OF_CONDUCT.md). Security problems go to security@openses.email, not to
issues; see [SECURITY.md](SECURITY.md).

<a href="https://github.com/openses-email/openses/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=openses-email/openses" alt="Contributors">
</a>

## Sponsor OpenSES

OpenSES is free and has no paid tier in this repository. If it saves you money on email, you can
support development on [Open Collective](https://opencollective.com/openses).

## Star history

<a href="https://star-history.com/#openses-email/openses&Date">
  <img src="https://api.star-history.com/svg?repos=openses-email/openses&type=Date" alt="Star history chart" width="600">
</a>

## License

AGPL-3.0-only, copyright the OpenSES contributors. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
