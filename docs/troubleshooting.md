# Troubleshooting

Start with:

```bash
pnpm selfhost doctor
```

It checks your machine, your AWS sign-in, the saved settings, the secrets and whether the instance
answers, and says what to fix.

## During setup

**"No working AWS credentials in this shell"**
Your terminal is not signed in to AWS. See [AWS credentials](self-hosting.md#aws-credentials). With
several profiles, `export AWS_PROFILE=name` first. Setup always shows the account number before it
changes anything.

**The account number shown is the wrong one**
Answer no, switch credentials (`AWS_PROFILE`, or other keys) and run setup again.

**"Could not connect to that database"**
The connection string is wrong, or the database does not accept connections from the internet. Check
the password, that the host allows your IP and AWS (most hosted providers allow all by default), and
that the string ends in `?sslmode=require`.

**The deploy fails with "AccessDenied" or "is not authorized to perform"**
The AWS identity in your terminal lacks a permission. The message names the action. Deploy with an
identity that has `AdministratorAccess`, or add the missing permission.

**"no default VPC" while creating the database**
The built-in database is placed in the region's default VPC, and this account has none in that
region. Create one (VPC console › Actions › Create default VPC) and run `pnpm selfhost deploy`, or
choose your own PostgreSQL in setup.

**The deploy fails at "Migration"**
The tables could not be created: the database was not reachable or refused the sign-in. Look at the
log of the function whose name contains `Migrate` in CloudWatch, fix the cause and deploy again.

**Certificate validation hangs (own domain)**
With Route 53, the domain's hosted zone must be in the same AWS account and be the one the domain's
name servers point to. With Cloudflare, the token needs *Edit zone DNS* on that zone.

**The deploy was interrupted**
Run `pnpm selfhost deploy` again. If it says the app is locked: `npx sst unlock --stage production`.

## After setup

**The address does not answer right after the first deploy**
A new CloudFront address or DNS record can take a few minutes. Try `pnpm selfhost doctor` again.

**The page loads but signing in fails**
Check the API log (`npx sst logs --stage production`). A database that is paused or unreachable shows
up there as a connection error.

**Emails only reach my own addresses**
SES is in the sandbox. See [SES sandbox](self-hosting.md#ses-sandbox).

**Events (delivered, bounced, opened) do not arrive**
SES posts events to your instance's address. If you changed the address, click **Reconnect events**
on each region in Settings › AWS. The address must be reachable from the internet.

**I lost the encryption key**
If the stack still exists, it is in the secret store: `npx sst secret list --stage production`. If it
is gone for good, the sealed DKIM keys cannot be read: remove each domain in the dashboard and add it
again, then update its DNS record.

**I want to start over**
`pnpm selfhost remove`, then `pnpm selfhost setup`. See what removal leaves behind in
[Removing OpenSES](self-hosting.md#removing-openses).

## Local development

**`pnpm selfhost dev` cannot start Postgres**
Docker is not running, or port 6833 is taken. Start Docker; change the port in `compose.yml` and
`DATABASE_URL` in `.env` if needed.

**A region cannot be enabled locally**
SES needs to reach your API. Run a tunnel (`ngrok http 6805`) and set `API_URL` in `.env` to the
tunnel address.

Still stuck? Open an issue at https://github.com/openses-email/openses/issues with the output of
`pnpm selfhost doctor`.
