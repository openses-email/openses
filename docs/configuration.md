# Configuration

`pnpm selfhost setup` writes everything on this page for you. Read on if you want to change a setting
by hand, deploy from CI, or understand what a value does.

## Where settings live

| What | Where | Committed? |
|---|---|---|
| Deploy settings (`OPENSES_…`) | `.env.<stage>` in the repository folder, e.g. `.env.production` | No |
| Secrets | SST's secret store: encrypted, in an S3 bucket in your AWS account | No |
| Local development settings | `.env` | No |

## Deploy settings

| Setting | Default | Meaning |
|---|---|---|
| `OPENSES_AWS_REGION` | `us-east-1` | Region the stack runs in. Do not change it after the first deploy. |
| `OPENSES_HOST` | none | Your own address, e.g. `mail.example.com`. Without it you get a CloudFront address. |
| `OPENSES_DNS` | `route53` | Where the host's DNS is: `route53`, `cloudflare`, or `none`. |
| `OPENSES_CERT_ARN` | none | With `OPENSES_DNS=none`: a validated ACM certificate in us-east-1 for the host. |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_DEFAULT_ACCOUNT_ID` | none | With `OPENSES_DNS=cloudflare`. |
| `OPENSES_DATABASE` | `url` | `rds` creates a PostgreSQL in your account; `url` uses the `DatabaseUrl` secret. |
| `OPENSES_DATABASE_SIZE` | `db.t4g.micro` | Instance class of the created database. |
| `OPENSES_MIGRATE` | on | `off` stops the deploy from creating and updating tables; you then run `pnpm db:migrate` yourself. |
| `GTAG_ID` | none | A Google tag id (`G-…`) for analytics on your own instance, or a Tag Manager container id (`GTM-…`), which receives each page as an `openses_page` event with `page_path`, `page_location` and `page_title`. Off unless set. |
| `OPENSES_URL` | written by deploy | The address of the last deploy, used by `pnpm selfhost doctor`. |

## Secrets

| Secret | When | Meaning |
|---|---|---|
| `EncryptionKey` | Always | 32 random bytes, base64. Seals DKIM private keys and stored AWS secrets. Never change it. |
| `DatabasePassword` | `OPENSES_DATABASE=rds` | Password of the created database. |
| `DatabaseUrl` | `OPENSES_DATABASE=url` | `postgres://user:password@host/database?sslmode=require` |

```bash
npx sst secret list --stage production
npx sst secret set DatabaseUrl "postgres://…" --stage production
```

## Without the questions

Setup accepts every answer as a flag, for scripts and CI:

```bash
pnpm selfhost setup --yes \
  --region eu-west-1 \
  --host mail.example.com --dns route53 \
  --database rds
# or: --database "postgres://user:password@host/db?sslmode=require"
# or: --dns none --cert arn:aws:acm:us-east-1:123456789012:certificate/…
```

After the first setup, a pipeline only needs AWS credentials, the `.env.<stage>` file and:

```bash
pnpm install --frozen-lockfile
pnpm selfhost deploy
```

## By hand

The script is a convenience around [SST](https://sst.dev). The same result without it:

```bash
echo "OPENSES_AWS_REGION=us-east-1" >> .env.production
echo "OPENSES_DATABASE=rds" >> .env.production
npx sst secret set EncryptionKey "$(openssl rand -base64 32)" --stage production
npx sst secret set DatabasePassword "$(openssl rand -hex 24)" --stage production
pnpm --filter @openses/web build
npx sst deploy --stage production
```

`sst.config.ts` is the whole deployment and is meant to be read.

## Settings of the running API

The stack sets these on the functions; you only meet them in local development (`.env`) or when you
run the API somewhere else.

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string. |
| `ENCRYPTION_KEY` | Same value as the `EncryptionKey` secret. |
| `API_URL` | Public address of the API. SES delivers its events here, so it must be reachable from the internet. |
| `APP_URL` | Address of the dashboard. The same as `API_URL` unless the dashboard is hosted separately. |
| `WEB_DIR` | Folder with a dashboard build (`apps/web/dist`). When set, the API serves the dashboard itself. |
| `COOKIE_DOMAIN` | Only when dashboard and API are on sibling hosts: the parent domain, e.g. `.example.com`. |
| `API_KEY_PREFIX` | `os_live_` in production, `os_test_` elsewhere. |
| `TRUSTED_PROXY_HOPS` | Proxies of your own in front of the API beyond the first (default 0). |
| `DATABASE_POOL_MAX` | Database connections per process (default 1; the jobs runner uses 8). |

## Dashboard on a separate host

By default the API serves the dashboard and there is one address. To host the dashboard yourself
(any static host), set `OPENSES_DOMAIN=example.com` instead of `OPENSES_HOST`: the API is served at
`api.example.com` (DNS on Cloudflare), expects the dashboard at `app.example.com`, and shares the
session cookie across the two. Build the dashboard with `VITE_API_URL=https://api.example.com
pnpm --filter @openses/web build` and upload `apps/web/dist`.
