import { Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { env } from "@/env";
import type { AppEnv } from "@/context";
import { mailboxGate, requireSession } from "@/auth/middleware";
import { errorHandler } from "@/lib/errors";
import { authRoutes } from "@/routes/app/auth";
import { accountRoutes } from "@/routes/app/account";
import { ext } from "@/extensions";
import { domainRoutes } from "@/routes/app/domains";
import { emailRoutes } from "@/routes/app/emails";
import { overviewRoutes } from "@/routes/app/overview";
import { pulseRoutes } from "@/routes/app/pulse";
import { apiKeyRoutes } from "@/routes/app/api-keys";
import { templateRoutes } from "@/routes/app/templates";
import { webhookRoutes } from "@/routes/app/webhooks";
import { suppressionRoutes } from "@/routes/app/suppressions";
import { contactRoutes, segmentRoutes, topicRoutes, unsubscribeSettingsRoutes } from "@/routes/app/contacts";
import { v1Contacts } from "@/routes/v1/contacts";
import { unsubscribeRoutes } from "@/routes/public/unsubscribe";
import { broadcastRoutes } from "@/routes/app/broadcasts";
import { sequenceRoutes } from "@/routes/app/sequences";
import { inboxRoutes, senderRoutes } from "@/routes/app/inboxes";
import { threadRoutes } from "@/routes/app/threads";
import { memberRoutes } from "@/routes/app/members";
import { aiRoutes } from "@/routes/app/ai";
import { triageRoutes } from "@/routes/app/triage";
import { pushRoutes } from "@/routes/app/push";
import { privacyRoutes } from "@/routes/app/privacy";
import { v1Sequences } from "@/routes/v1/sequences";
import { registerTriggers } from "@/services/sequences";
import { recordApiUsage } from "@/services/api-usage";
import { v1Emails } from "@/routes/v1/emails";
import { v1Domains } from "@/routes/v1/domains";
import { v1Topics } from "@/routes/v1/topics";
import { v1Templates } from "@/routes/v1/templates";
import { v1Suppressions } from "@/routes/v1/suppressions";
import { v1Inboxes } from "@/routes/v1/inboxes";
import { v1Threads } from "@/routes/v1/threads";
import { v1Webhooks } from "@/routes/v1/webhooks";
import { ingestRoutes } from "@/routes/ingest";
import { dashboardResponse } from "@/web";
import { mcpRoutes } from "@/routes/mcp";
import { oauthConsentRoutes, oauthMetadataRoutes, oauthRoutes } from "@/routes/oauth";

/**
 * The OpenSES HTTP surface:
 * - `/api/app/*`  dashboard, session cookie
 * - `/api/v1/*`   public API, bearer API key (also served at `/v1/*`)
 * - `/mcp`        MCP server (Streamable HTTP), bearer API key
 * - `/oauth/*`    OAuth for MCP clients, with `/.well-known/*` for discovery
 * - `/ingest/*`   SNS subscriptions
 * - `/u/*`        hosted unsubscribe page (public)
 * - everything else: the dashboard, when a build is served from here (web.ts)
 */
export function createApp() {
  registerTriggers();
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  // `/mcp?token=<key>` carries an API key in the URL; keep it out of the logs.
  if (env.NODE_ENV !== "test") app.use(logger((line) => console.log(line.replace(/([?&](?:token|code)=)[^&\s]+/g, "$1…"))));
  app.use("/api/*", cors({ origin: env.APP_URL, credentials: true, allowHeaders: ["content-type", "authorization", "idempotency-key"] }));

  app.get("/health", (c) => c.json({ ok: true }));

  const dashboard = new Hono<AppEnv>().route("/auth", authRoutes);
  if (ext.authRoutes) dashboard.route("/auth", ext.authRoutes);
  dashboard
    .use("*", requireSession)
    .use("*", mailboxGate)
    .route("/", accountRoutes)
    .route("/", overviewRoutes)
    .route("/", pulseRoutes)
    .route("/domains", domainRoutes)
    .route("/emails", emailRoutes)
    .route("/api-keys", apiKeyRoutes)
    .route("/templates", templateRoutes)
    .route("/webhooks", webhookRoutes)
    .route("/suppressions", suppressionRoutes)
    .route("/contacts", contactRoutes)
    .route("/topics", topicRoutes)
    .route("/segments", segmentRoutes)
    .route("/unsubscribe-settings", unsubscribeSettingsRoutes)
    .route("/broadcasts", broadcastRoutes)
    .route("/sequences", sequenceRoutes)
    .route("/inboxes", inboxRoutes)
    .route("/threads", threadRoutes)
    .route("/members", memberRoutes)
    .route("/ai", aiRoutes)
    .route("/triage", triageRoutes)
    .route("/push", pushRoutes)
    .route("/oauth", oauthConsentRoutes)
    .route("/", privacyRoutes)
    .route("/", senderRoutes);
  if (ext.dashboardRoutes) dashboard.route("/", ext.dashboardRoutes);

  app.route("/api/app", dashboard);
  // The public API answers under /api/v1 and, as a shorter alias, under /v1.
  for (const base of ["/api/v1", "/v1"]) {
    app.use(`${base}/*`, recordApiUsage);
    app.route(`${base}/domains`, v1Domains);
    app.route(`${base}/emails`, v1Emails);
    app.route(`${base}/contacts`, v1Contacts);
    app.route(`${base}/topics`, v1Topics);
    app.route(`${base}/templates`, v1Templates);
    app.route(`${base}/automations`, v1Sequences);
    // The name from before Sequences became Automations; kept so existing integrations keep working.
    app.route(`${base}/sequences`, v1Sequences);
    app.route(`${base}/suppressions`, v1Suppressions);
    app.route(`${base}/inboxes`, v1Inboxes);
    app.route(`${base}/threads`, v1Threads);
    app.route(`${base}/webhooks`, v1Webhooks);
  }
  app.use("/mcp", recordApiUsage);
  app.route("/mcp", mcpRoutes);
  app.route("/oauth", oauthRoutes);
  if (ext.rootRoutes) app.route("/", ext.rootRoutes);
  app.route("/.well-known", oauthMetadataRoutes);
  app.route("/u", unsubscribeRoutes);
  app.route("/ingest", ingestRoutes);
  // With a dashboard build next to the API (WEB_DIR), every path that is not the API's is the dashboard.
  app.notFound(async (c) => (await dashboardResponse(c)) ?? c.json({ error: { code: "not_found", message: `no route for ${c.req.method} ${c.req.path}` } }, 404));
  return app;
}

export type App = ReturnType<typeof createApp>;
