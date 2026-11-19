import { Hono } from "hono";
import * as unsubscribe from "@/services/unsubscribe";
import { CHECK_BODY } from "@/services/link-domains";

/**
 * `/u/:token`: the hosted unsubscribe page linked from every marketing email, and the target of
 * the RFC 8058 one-click `List-Unsubscribe-Post` request mail clients send.
 */
export const unsubscribeRoutes = new Hono()
  // Link domains (services/link-domains.ts) load this through the customer's CloudFront to prove the path works.
  .get("/_check", (c) => c.text(CHECK_BODY))
  .get("/:token", async (c) => {
    const ctx = await unsubscribe.pageContext(c.req.param("token"));
    if (!ctx) return c.html("<!doctype html><p>This link is not valid.</p>", 404);
    return c.html(unsubscribe.renderPage(ctx, "form"));
  })
  .post("/:token", async (c) => {
    const token = c.req.param("token");
    const body = await c.req.parseBody({ all: true });
    const oneClick = body["List-Unsubscribe"] === "One-Click" || body["all"] === "1";
    const picked = body["topics"];
    const topics = Array.isArray(picked) ? picked.map(String) : typeof picked === "string" ? [picked] : [];
    const contact = await unsubscribe.apply(token, oneClick ? { all: true } : { topics });
    if (!contact) return c.html("<!doctype html><p>This link is not valid.</p>", 404);
    if (body["List-Unsubscribe"] === "One-Click") return c.body(null, 204);
    const ctx = (await unsubscribe.pageContext(token))!;
    if (ctx.settings.redirectUrl) return c.redirect(ctx.settings.redirectUrl, 303);
    return c.html(unsubscribe.renderPage(ctx, oneClick ? "unsubscribed" : "saved"));
  });
