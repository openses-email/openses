/**
 * Optional analytics through Google's gtag.js. Nothing loads and nothing is sent unless the build
 * sets GTAG_ID: a Google tag id (G-XXXXXXXXXX), or a Tag Manager container id (GTM-XXXXXXX) whose
 * own tags decide where page views go. See .env.example.
 *
 * Calls never throw: tracking must not interrupt the product. Event names and property values are
 * fixed tokens; never pass user text, addresses, URLs or ids of customer objects. Page views send
 * the path only, with ids replaced by a placeholder and no query string.
 */
type Method = "identify" | "resetIdentity" | "track";
type Props = Record<string, string | number>;

const raw = (import.meta.env as Record<string, string | undefined>).GTAG_ID ?? "";
const GTAG_ID = /^[A-Z]{1,4}-[A-Z0-9-]{4,32}$/.test(raw) ? raw : "";
/** A Tag Manager container: page views go to it as `openses_page` events for its tags to pick up. */
const CONTAINER = GTAG_ID.startsWith("GTM-");

let started = false;
let lastPath = "";
const queue: Array<[Method, ...unknown[]]> = [];

function gtag(..._args: unknown[]): void {
  const w = window as Window & { dataLayer?: unknown[] };
  // gtag.js reads the arguments object itself, not an array.
  // eslint-disable-next-line prefer-rest-params
  (w.dataLayer ||= []).push(arguments);
}

const RESOURCES = new Set(["automations", "campaigns", "contacts", "domains", "emails", "inbox", "mailbox", "segments", "templates"]);

/** `/emails/em_123` becomes `/emails/:id`, so no customer id reaches an analytics service. */
export function pagePath(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean).slice(0, 2);
  if (parts.length === 2 && parts[1] !== "new") {
    if (RESOURCES.has(parts[0]!)) parts[1] = ":id";
    else if (!/^[a-z-]{1,24}$/.test(parts[1]!)) parts.pop();
  }
  return "/" + parts.join("/");
}

function pageView(): void {
  const path = pagePath(location.pathname);
  if (path === lastPath) return;
  const referrer = lastPath ? location.origin + lastPath : document.referrer ? safeOrigin(document.referrer) : "";
  lastPath = path;
  if (CONTAINER) ((window as Window & { dataLayer?: unknown[] }).dataLayer ||= []).push({ event: "openses_page", page_path: path, page_location: location.origin + path, page_title: path });
  else gtag("event", "page_view", { page_location: location.origin + path, page_path: path, page_title: path, page_referrer: referrer });
}

function safeOrigin(url: string): string {
  try { return new URL(url).origin; } catch { return ""; }
}

function run(method: Method, ...args: unknown[]): void {
  // The internal user id only: Google prohibits an email address as User-ID.
  if (method === "identify" || method === "resetIdentity") {
    const user_id = method === "identify" ? args[0] : null;
    if (CONTAINER) gtag("set", { user_id });
    else gtag("config", GTAG_ID, { user_id, update: true, send_page_view: false });
  }
  else gtag("event", args[0], (args[1] as Props | undefined) ?? {});
}

export function journey(method: Method, ...args: unknown[]): void {
  if (!GTAG_ID || typeof window === "undefined") return;
  try {
    if (started) run(method, ...args);
    else if (queue.push([method, ...args]) > 100) queue.shift();
  } catch { /* Tracking cannot interrupt the product. */ }
}

/** Crawlers, automated browsers and headless default window sizes: no analytics for them. */
const automated = () =>
  navigator.webdriver === true ||
  /bot|crawl|spider|lighthouse|headless|prerender/i.test(navigator.userAgent) ||
  ["800x600", "1280x1200", "1280x1280", "1600x1600"].includes(`${screen.width}x${screen.height}`);

/** Starts analytics once, when the build set GTAG_ID. Does nothing otherwise, or for bots. */
export function loadJourney(): void {
  if (!GTAG_ID || started || typeof document === "undefined" || automated()) return;
  try {
    if (CONTAINER) {
      ((window as Window & { dataLayer?: unknown[] }).dataLayer ||= []).push({ "gtm.start": Date.now(), event: "gtm.js" });
    } else {
      gtag("js", new Date());
      gtag("config", GTAG_ID, { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false });
    }
    const script = document.createElement("script");
    script.async = true;
    script.src = `https://www.googletagmanager.com/${CONTAINER ? "gtm.js" : "gtag/js"}?id=${GTAG_ID}`;
    document.head.appendChild(script);
    started = true;
    // Identity first, so the first page view and the queued events belong to the user.
    for (const [method, ...args] of queue) if (method !== "track") run(method, ...args);
    pageView();
    for (const [method, ...args] of queue) if (method === "track") run(method, ...args);
    queue.length = 0;
    for (const method of ["pushState", "replaceState"] as const) {
      const original = history[method];
      history[method] = function (this: History, ...args: Parameters<History["pushState"]>) {
        original.apply(this, args);
        try { pageView(); } catch { /* ignore */ }
      };
    }
    window.addEventListener("popstate", () => { try { pageView(); } catch { /* ignore */ } });
  } catch { /* Blocked analytics cannot block the product. */ }
}

/** Gives events a short, bounded chance to send before a full-page navigation. */
export async function flushJourney(timeoutMs = 1200): Promise<void> {
  if (!started) return;
  await new Promise((r) => setTimeout(r, Math.max(0, Math.min(400, timeoutMs))));
}

/** Fires an event once per browser, for milestones that must not repeat on reload (sign-up, setup done). */
export function trackOnce(name: string, key: string, properties: Record<string, string | number> = {}): void {
  const storageKey = `openses_journey_${name}_${key}`;
  try {
    if (localStorage.getItem(storageKey)) return;
    localStorage.setItem(storageKey, "1");
  } catch { /* Private mode: the event may repeat after a reload. */ }
  journey("track", name, properties);
}

/** Remembers how the user is signing in, so the next identified page load records the login. */
export function markLogin(method: string): void {
  try { sessionStorage.setItem("openses_login_method", method); } catch { /* ignore */ }
}

let identified: string | null = null;

/** Links this browser's visits to the signed-in user, by internal id. */
export function identifyUser(user: { id: string; email: string; createdAt?: string }): void {
  if (identified !== user.id) {
    identified = user.id;
    journey("identify", user.id, user.email);
  }
  try {
    const method = sessionStorage.getItem("openses_login_method");
    if (method) { sessionStorage.removeItem("openses_login_method"); journey("track", "login", { method }); }
  } catch { /* ignore */ }
  // A brand-new user: the account was created by this sign-in.
  if (user.createdAt && Date.now() - new Date(user.createdAt).getTime() < 30 * 60_000) trackOnce("account_created", user.id);
}

export function resetUser(): void {
  identified = null;
  journey("track", "logout");
  journey("resetIdentity");
}

/** A core product action, named by a fixed token. */
export function featureUsed(feature: string, properties: Record<string, string | number> = {}): void {
  journey("track", "feature_used", { feature, ...properties });
}
