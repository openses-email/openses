# How OpenSES works

The parts of OpenSES you only need when you run, extend or audit it. For installing, see the
[self-hosting guide](self-hosting.md); for the HTTP endpoints, see the [Public API](api.md).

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
change is written to a per-account audit log (Settings › Audit log). See [`SECURITY.md`](../SECURITY.md) for the protections built in.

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
