# Security

How to report a problem, and the protections built into the software. Whoever deploys an
installation operates it and is responsible for its hosts, backups and access.

## Reporting a vulnerability

Email security@openses.email. We acknowledge within two business days and keep you informed
until the fix ships. Please do not test against other people's accounts or data.

## Data protection measures

- AWS access uses the credentials of the server OpenSES runs on, or an access key pair whose secret
  is sealed with AES-256-GCM (`ENCRYPTION_KEY`), as are DKIM private keys.
- API keys are stored as SHA-256 hashes. Webhook deliveries are signed (HMAC-SHA256, timestamped).
  SNS messages are verified against Amazon's certificate before processing.
- Minimal storage: no raw SES payloads, optional message bodies with a default 30-day retention,
  raw received mail and attachments stay in the customer's S3 bucket. See the README section
  "Storage footprint".
- Per-account audit log of dashboard changes, kept 90 days. Export, single-address erasure and
  account deletion are self-service in Settings.

## Supported versions

Security fixes land on `main`. Self-hosters should track it and redeploy when a fix is announced.
