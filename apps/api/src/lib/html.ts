/**
 * Keeps received HTML at a size the database and the dashboard can handle. Mail clients embed
 * images as multi-megabyte `data:` URIs and long threads quote everything before them, which is
 * what used to make conversations disappear. The raw message always stays in the bucket.
 */

export const MAX_HTML_BYTES = 1_000_000;
export const MAX_TEXT_BYTES = 200_000;
const MAX_DATA_URI_BYTES = 32_000;

/** Replaces oversized `data:` images with a placeholder; small icons stay inline. */
export function stripLargeDataUris(html: string): string {
  return html.replace(/src=(["'])data:([^"']{0,20000000})\1/gi, (match, quote: string, body: string) =>
    body.length > MAX_DATA_URI_BYTES ? `src=${quote}${quote} data-openses-stripped="inline image too large"` : match,
  );
}

/** Cuts at a tag boundary and marks the cut, so a truncated message is still valid-ish HTML. */
export function capHtml(html: string, max = MAX_HTML_BYTES): string {
  if (Buffer.byteLength(html) <= max) return html;
  let cut = html.slice(0, max);
  const lastTag = cut.lastIndexOf("<");
  if (lastTag > max * 0.9) cut = cut.slice(0, lastTag);
  return `${cut}<p data-openses-truncated="true" style="color:#888">[Message truncated by OpenSES; the full message is in your inbound bucket.]</p>`;
}

export function capText(text: string, max = MAX_TEXT_BYTES): string {
  return Buffer.byteLength(text) <= max ? text : `${text.slice(0, max)}\n\n[Message truncated by OpenSES; the full message is in your inbound bucket.]`;
}

const ENTITIES: Record<string, string> = {
  nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
  mdash: "—", ndash: "–", hellip: "…", copy: "©", reg: "®", trade: "™", bull: "•", middot: "·", zwnj: "", zwj: "", shy: "",
};

function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n: string) => codePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => codePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (match, name: string) => ENTITIES[name.toLowerCase()] ?? match)
    .replace(/&amp;/g, "&");
}

const codePoint = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");

/**
 * A plain-text fallback for HTML-only messages: paragraphs, rows and list items become lines,
 * and a link keeps its address as "label (https://…)".
 */
export function htmlToText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1>/gi, "")
    // Line breaks in HTML source mean nothing; only the tags below make new lines.
    .replace(/\s+/g, " ")
    .replace(/<a\b[^>]*?\bhref=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi, (_, _quote: string, href: string, inner: string) => {
      const label = inner.replace(/<[^>]+>/g, "").trim();
      if (!/^https?:/i.test(href)) return label;
      return !label || label === href ? href : `${label} (${href})`;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<\/(p|h[1-6]|blockquote|table|ul|ol)>/gi, "\n\n")
    .replace(/<(p|h[1-6]|blockquote|table|tr|div)\b[^>]*>|<\/(div|tr)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(text).replace(/[ \t ]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Rewrites `cid:` image references to the URL the resolver gives for that Content-ID. */
export function resolveCidReferences(html: string, resolve: (cid: string) => string | null): string {
  return html.replace(/(src=["'])cid:([^"']+)(["'])/gi, (match, pre: string, cid: string, post: string) => {
    const url = resolve(decodeURIComponent(cid));
    return url ? `${pre}${url}${post}` : match;
  });
}
