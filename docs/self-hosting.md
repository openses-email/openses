# Self-hosting OpenSES

OpenSES runs in your own AWS account. One command asks a few questions and installs everything:

```bash
git clone https://github.com/openses-email/openses.git
cd openses
pnpm install
pnpm selfhost setup
```

About 15 minutes later it prints the address of your instance. This page explains what that command
does, what it asks, and how to look after the result.

- [What gets installed](#what-gets-installed)
- [Before you start](#before-you-start)
- [Install](#install)
- [First sign-in](#first-sign-in)
- [SES sandbox](#ses-sandbox)
- [Your own address](#your-own-address)
- [The database](#the-database)
- [Updating](#updating)
- [Backups and secrets](#backups-and-secrets)
- [Logs and health](#logs-and-health)
- [A second copy for testing](#a-second-copy-for-testing)
- [Removing OpenSES](#removing-openses)

Something not working? [Troubleshooting](troubleshooting.md). Every setting: [Configuration](configuration.md).

## What gets installed

Everything lives in one AWS account and one region of your choice:

| Piece | AWS service | What it does |
|---|---|---|
| API and dashboard | One Lambda function behind CloudFront | Serves the dashboard, the API, the MCP server and receives SES events, all on one address |
| Jobs | The same code on a one-minute schedule | Scheduled sends, campaigns, automation steps, webhook deliveries, clean-up |
| Tables | A small function run on every deploy | Creates and updates the database tables |
| Database | Amazon RDS PostgreSQL, if you let setup create it | Your emails, contacts and settings |
| Secrets | SST's secret store, encrypted in an S3 bucket of yours | The encryption key and the database password |

What it costs depends on how much you send. With no traffic, Lambda and CloudFront cost close to
nothing; the database setup creates (the smallest RDS size) is about $15 a month; Amazon SES charges
$0.10 per 1,000 emails. Check current AWS prices for your region.

Email itself is sent by Amazon SES in the same account. OpenSES configures SES for you from the
dashboard after the install.

## Before you start

You need three things on your machine, and one AWS account.

1. **Node.js 22 or newer** and **pnpm 10** (`npm install -g pnpm`).
2. **Git**.
3. <a id="aws-credentials"></a>**AWS credentials in your terminal**, for the account OpenSES should live in. Any of these works:

   ```bash
   aws configure                                  # an access key
   aws sso login && export AWS_PROFILE=my-profile # single sign-on
   export AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=…
   ```

   The identity needs to create Lambda, CloudFront, IAM, S3, SSM and (for the built-in database) RDS
   and EC2 security group resources. The `AdministratorAccess` policy covers it. These credentials are
   used only on your machine to deploy; the running instance gets its own narrow role.

Setup shows the AWS account number it found and asks before it changes anything.

## Install

```bash
pnpm selfhost setup
```

It asks four things:

1. **Is this the right AWS account?** It shows the account your terminal is signed in to.
2. **Region.** Where OpenSES itself runs, for example `us-east-1` or `eu-west-1`. The SES regions you
   send from are chosen later in the dashboard and can be different.
3. **Address.** Take the address AWS gives you (`https://d1234abcd.cloudfront.net`) to be running in
   minutes, or use your own, such as `mail.example.com`. See [Your own address](#your-own-address).
   You can switch later.
4. **Database.** Let setup create one in your AWS account, or paste the connection string of a
   PostgreSQL you already have. See [The database](#the-database).

Then it shows a summary and asks once more before deploying. A run looks like this:

```
OpenSES setup  stage: production

1. This machine
  ✓ Node 22.12.0
  ✓ Dependencies installed
  ✓ AWS account 123456789012  arn:aws:iam::123456789012:user/you
  Install OpenSES in this AWS account? [Y/n]:
…
OpenSES is installed.

  Open  https://d1234abcd.cloudfront.net
```

Your answers are saved in `.env.production` in this folder (never committed), so the next run offers
them as defaults. Run `pnpm selfhost setup` again whenever you want to change one.

If the deploy stops halfway, read the message, fix the cause and run `pnpm selfhost deploy`. It
continues from where it stopped.

## First sign-in

Open the address. A new instance shows **Create the first login**: that person owns the instance.
After that, the page only signs people in, and others join through an invitation link from
Settings › Members.

The setup wizard in the dashboard then takes three steps:

1. **Connect AWS.** Choose *This server's role*. The instance uses its own role in the account you
   deployed to; there is no key to paste.
2. **Regions.** Turn on the SES regions you want to send from.
3. **Your first domain.** OpenSES shows the DNS records to add and checks them.

Then create an API key under API keys and send your first email:

```bash
curl https://YOUR-ADDRESS/v1/emails \
  -H "Authorization: Bearer os_live_…" -H "Content-Type: application/json" \
  -d '{"from":"you@example.com","to":"someone@example.com","subject":"Hello","text":"It works."}'
```

## SES sandbox

A new AWS account starts in the SES sandbox: it can only send to addresses and domains you verified,
at most 200 emails a day. Setup, the dashboard and `pnpm selfhost doctor` tell you when that is the
case.

To leave it, ask AWS for production access. The dashboard's setup wizard and Settings › AWS have a
**Request production access** button that files the request for you; you can also do it in the SES
console under *Account dashboard*. AWS usually answers within a day or two. Until then you can test
by sending to your own verified domain.

## Your own address

Setup offers four ways to be reached:

- **An address from AWS.** Nothing to configure. Good for trying it out.
- **Your domain, DNS on Route 53** in the same AWS account. Setup creates the certificate and the DNS
  record.
- **Your domain, DNS on Cloudflare.** Setup asks for an API token (create one at
  dash.cloudflare.com › My Profile › API Tokens with the *Edit zone DNS* template) and your account id,
  then creates the certificate and the record. The token is saved in `.env.production`.
- <a id="dns-elsewhere"></a>**Your domain, DNS elsewhere.** You create the certificate first:
  1. In the AWS console, switch to the **us-east-1** region (CloudFront only reads certificates from
     there), open Certificate Manager and request a public certificate for your address, for example
     `mail.example.com`, with DNS validation.
  2. Add the CNAME record it shows at your DNS provider and wait until the certificate says *Issued*.
  3. Run `pnpm selfhost setup`, choose *DNS somewhere else*, and paste the certificate's ARN.
  4. When the deploy finishes it prints a CloudFront name. Add a CNAME record from your address to it.

To move from the AWS address to your own later, run `pnpm selfhost setup` again and answer the
address question differently. SES delivers its events (delivered, bounced, opened) to the address of
your instance, so after a change open Settings › AWS in the dashboard and click **Reconnect events**
on each region.

## The database

OpenSES needs PostgreSQL. It is developed and tested on version 17.

**Created by setup.** An Amazon RDS PostgreSQL 17 instance (`db.t4g.micro`, 20 GB that grows on its
own, encrypted, a daily backup kept for 7 days). Setup generates the password and stores it as a
secret; you never see or type it. The instance accepts connections only over TLS. It is reachable
from the internet, like any hosted Postgres, because Lambda connects to it from outside your network;
the password is 48 random characters. To make it larger later, set `OPENSES_DATABASE_SIZE` in
`.env.production` (for example `db.t4g.small`) and run `pnpm selfhost deploy`.

**Your own.** Any PostgreSQL that accepts TLS connections from the internet: Neon, Supabase, an RDS
or Aurora you already run. Setup tests the connection before it saves the address. Use a database
that is empty or already holds OpenSES; the tables are created for you.

Tables are created and updated by the deploy itself, so there is no migration step to remember.

## Updating

```bash
pnpm selfhost update
```

It pulls the latest version, installs dependencies, builds and deploys. Tables are updated as part
of the deploy. If you keep local changes, pull and merge them yourself, then run
`pnpm selfhost deploy`.

## Backups and secrets

Two things cannot be recreated:

- **The encryption key.** It seals your DKIM private keys and any AWS secret stored in the database.
  Without it, those values cannot be read and every domain would have to be set up again. Print your
  secrets once and keep them in a password manager:

  ```bash
  npx sst secret list --stage production
  ```

  Setup never replaces an existing key.
- **The database.** The built-in one is backed up daily by RDS and can be restored to any moment in
  the last 7 days from the RDS console. For your own database, use your provider's backups. Owners
  can also export the whole account as JSON from Settings › General.

## Logs and health

```bash
pnpm selfhost doctor        # checks your machine, AWS, the secrets and the running instance
npx sst logs --stage production
```

`https://YOUR-ADDRESS/health` answers `{"ok":true}` when the API is up; point an uptime monitor at it.
Logs are in CloudWatch under the function names containing `Api`, `Jobs` and `Migrate`.

## A second copy for testing

Every command takes `--stage`. A stage is a complete, separate copy with its own settings, secrets
and data:

```bash
pnpm selfhost setup --stage staging
pnpm selfhost remove --stage staging
```

Stages other than `production` create `os_test_` API keys and are removed without a final snapshot.

## Removing OpenSES

```bash
pnpm selfhost remove
```

Production is protected against accidental removal, so this asks you to type `delete production`.
It removes the API, the address, the schedule and, if setup created it, the database (RDS keeps one
final snapshot named `openses-final`, which you can delete in the RDS console).

It leaves alone what OpenSES configured for you inside Amazon SES, because your domains may be in
use by other tools: domain identities and DKIM, the `openses-*` SNS topics and configuration sets,
receipt rules, and the `openses-inbound-*` S3 buckets with received mail. Delete those in the AWS
console if you want a clean account. Production's secrets also stay (`npx sst secret list --stage
production`): the encryption key is what reads the sealed values in the final snapshot. Remove them
with `npx sst secret remove <Name> --stage production` when you are sure.
