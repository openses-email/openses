import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(6805),
  DATABASE_URL: z.string().url(),
  /** Public origin of this API, used for the SNS subscription endpoint. */
  API_URL: z.string().url(),
  /** Origin of the dashboard, allowed for CORS with credentials. */
  APP_URL: z.string().url(),
  /** 32 bytes, base64. Seals AWS secret keys and DKIM private keys at rest. */
  ENCRYPTION_KEY: z.string().min(40),
  /** Set to the parent domain (".example.com") when the dashboard and API live on sibling hosts. */
  COOKIE_DOMAIN: z.string().optional(),
  /** Prefix of API keys: `os_live_` on production, `os_test_` elsewhere. */
  API_KEY_PREFIX: z.string().default("os_test_"),
  /**
   * How many entries at the end of X-Forwarded-For were added by your own proxies after the one
   * that recorded the client (lib/rate-limit.ts). 0 fits the SST stack (CloudFront appends the
   * viewer's address) and a single reverse proxy; raise it for each extra proxy in the chain.
   */
  /**
   * Push notifications for the iOS app, sent straight to Apple (APNs) with a token-based key.
   * All four are needed; without them nothing is sent. APNS_KEY is the .p8 file's contents
   * (newlines may be written as \n). APNS_TOPIC is the app's bundle id.
   */
  APNS_KEY: z.string().optional(),
  APNS_KEY_ID: z.string().optional(),
  APNS_TEAM_ID: z.string().optional(),
  APNS_TOPIC: z.string().optional(),
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
});

export type Env = z.infer<typeof schema>;

export const env: Env = schema.parse(process.env);

