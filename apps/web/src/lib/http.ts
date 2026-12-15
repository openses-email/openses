// HTTP client for the dashboard API (`/api/app`). In development Vite proxies `/api` to the
// local API; in production VITE_API_URL points at the API host and cookies are shared on the
// parent domain.

import { demoRead, isDemo, passesThrough } from "@/lib/demo";

const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";
/** Origin of the API, for links the browser follows directly (OAuth redirects). Empty in development, where Vite proxies. */
export const API_BASE = BASE;
/** Origin of this instance's API, for the examples the dashboard shows (curl, MCP). Never another instance's. */
export const API_ORIGIN = BASE || (typeof window === "undefined" ? "" : window.location.origin);

/**
 * A `next` parameter as a path on this site, or null. Anything a browser would resolve to another
 * origin ("//host", "/\\host", a full URL) is refused, so a crafted link cannot send someone
 * who just signed in to another site.
 */
export function localPath(next: string | undefined): string | null {
  if (!next || !next.startsWith("/")) return null;
  try {
    const url = new URL(next, window.location.origin);
    return url.origin === window.location.origin ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch {
    return null;
  }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
  // Demo mode answers reads with sample data and turns writes into an invitation to go live.
  if (isDemo() && !passesThrough(method, path)) {
    if (method === "GET") return demoRead(path, (query ?? {}) as Record<string, unknown>) as T;
    window.dispatchEvent(new CustomEvent("openses:demo"));
    throw new HttpError(409, "demo", "This is the demo. Connect Amazon SES to do this for real.");
  }
  const url = new URL(`${BASE}/api/app${path}`, window.location.origin);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  // An HTML page here means the request never reached the API (usually a build without VITE_API_URL).
  if (res.ok && data === null) throw new HttpError(res.status, "not_api", "The API did not answer. Check that VITE_API_URL points at the API host.");
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    // 402: an extension refused the action. It listens for this to explain why (see lib/extensions.tsx).
    if (res.status === 402) window.dispatchEvent(new CustomEvent("openses:blocked", { detail: { code: err?.code, message: err?.message } }));
    throw new HttpError(res.status, err?.code ?? "http_error", err?.message ?? res.statusText, err?.details);
  }
  return data as T;
}

export const http = {
  get: <T>(path: string, query?: Query) => request<T>("GET", path, undefined, query),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
  put: <T>(path: string, body?: unknown) => request<T>("PUT", path, body ?? {}),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  delete: <T = void>(path: string, query?: Query, body?: unknown) => request<T>("DELETE", path, body, query),
};

/** Words for a toast when something fails: the API's own message, or a plain sentence that says what to do. */
export function errorMessage(err: unknown): string {
  if (err instanceof HttpError) {
    if (err.status === 429) return "Too many tries in a row. Wait a minute, then try again.";
    if (err.status >= 500 && (!err.message || err.message === "Internal Server Error")) return "OpenSES had a problem on its side. Try again in a moment.";
    return err.message || "That didn't work. Try again.";
  }
  if (err instanceof TypeError) return "Couldn't reach OpenSES. Check your connection and try again.";
  return "That didn't work. Try again, and if it keeps happening, reload the page.";
}
