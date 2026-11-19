import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Context } from "hono";

/**
 * Serves the built dashboard (`apps/web/dist`) from the API itself, so one address carries both and a
 * self-hosted instance needs no second host, no CORS and no shared cookie domain. On when WEB_DIR
 * points at a build (the SST stack sets it); off in development, where Vite serves the dashboard.
 */
const dir = process.env.WEB_DIR ? path.resolve(process.env.WEB_DIR) : null;
export const servesDashboard = !!dir && existsSync(path.join(dir, "index.html"));

/** Paths that belong to the API: an unknown one stays a JSON 404 instead of becoming the dashboard. */
const API_PATHS = /^\/(api|v1|mcp|ingest|u|\.well-known|health)(\/|$)/;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".map": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

/** The same protections `apps/web/public/_headers` gives the dashboard on a static host. */
const SECURITY = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Content-Security-Policy": "script-src 'self' https:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'",
};

const cache = new Map<string, Buffer>();

async function load(file: string): Promise<Buffer | null> {
  const hit = cache.get(file);
  if (hit) return hit;
  try {
    const body = await readFile(file);
    cache.set(file, body);
    return body;
  } catch {
    return null;
  }
}

/** The dashboard's answer for a path the API has no route for, or null when it is not the dashboard's to answer. */
export async function dashboardResponse(c: Context): Promise<Response | null> {
  if (!dir || !servesDashboard) return null;
  if (c.req.method !== "GET" && c.req.method !== "HEAD") return null;
  let pathname: string;
  try {
    pathname = decodeURIComponent(c.req.path);
  } catch {
    return null;
  }
  if (API_PATHS.test(pathname)) return null;

  const file = path.join(dir, pathname);
  const ext = path.extname(pathname).toLowerCase();
  // A real file: hashed assets never change, so browsers and the CDN may keep them for a year.
  if (ext && file.startsWith(dir + path.sep) && pathname !== "/index.html" && path.basename(pathname) !== "_headers") {
    const body = await load(file);
    if (!body) return c.json({ error: { code: "not_found", message: `no file at ${pathname}` } }, 404);
    const immutable = pathname.startsWith("/assets/");
    return new Response(c.req.method === "HEAD" ? null : new Uint8Array(body), {
      headers: { "Content-Type": TYPES[ext] ?? "application/octet-stream", "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "public, max-age=3600", ...SECURITY },
    });
  }
  // Every other path is a page of the single-page app.
  const index = await load(path.join(dir, "index.html"));
  if (!index) return null;
  return new Response(c.req.method === "HEAD" ? null : new Uint8Array(index), {
    headers: { "Content-Type": TYPES[".html"]!, "Cache-Control": "no-cache", ...SECURITY },
  });
}
