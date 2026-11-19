import { Fragment, useEffect, useMemo, useRef, useState } from "react";

/** Where mail clients put the earlier message they quote under a reply. */
const QUOTES = '[class*="gmail_quote"], .gmail_extra, blockquote[type="cite"], .moz-cite-prefix, .yahoo_quoted, .protonmail_quote, [id$="divRplyFwdMsg"], [id$="appendonsend"]';
/** "On 12 Nov 2026, Ada wrote:", the line a client puts above the mail it quotes. */
const ATTRIBUTION = /^On\b.{8,300}\bwrote:$/s;
/** Markup that plain text cannot stand in for; a message with none of it reads better as text. */
const RICH = "table, img, a[href], h1, h2, h3, h4, ul, ol, b, strong, em, i, u, font, center, hr, pre, style";
const UNSAFE = "script, iframe, frame, object, embed, form, base, link, meta[http-equiv]";

const BASE_STYLE = `
html { overflow-x: auto; overflow-y: hidden; }
body { margin: 0; font: 13.5px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #18181b; overflow-wrap: anywhere; }
img, table { max-width: 100%; }
img { height: auto; }
a { color: #2563eb; }
blockquote { margin: 8px 0; padding-left: 12px; border-left: 2px solid #e4e4e7; color: #71717a; }
pre { white-space: pre-wrap; }
`;

export interface PreparedHtml {
  /** False when the message is plain writing, which the conversation shows as text. */
  rich: boolean;
  /** The message quotes an earlier one, left out of `document`. */
  quoted: boolean;
  /** A complete document for a sandboxed frame. */
  document: string;
}

/**
 * Makes a received HTML body safe to show: scripts, forms and frames are dropped, links open in
 * a new tab and, unless asked for, the earlier mail quoted under a reply is left out.
 */
export function prepareHtml(html: string, withQuoted = false): PreparedHtml {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll(UNSAFE).forEach((el) => el.remove());
  let quoted = false;
  doc.querySelectorAll(QUOTES).forEach((el) => {
    quoted = true;
    if (withQuoted) return;
    // Outlook marks only the header of the quoted mail; the mail itself follows it.
    if (el.id.endsWith("divRplyFwdMsg") || el.id.endsWith("appendonsend")) while (el.nextSibling) el.nextSibling.remove();
    el.remove();
  });
  // Clients that mark a quote with nothing but its attribution line and a plain blockquote.
  doc.querySelectorAll("blockquote").forEach((el) => {
    const line = el.previousElementSibling;
    if (!line || !ATTRIBUTION.test(line.textContent?.trim() ?? "")) return;
    quoted = true;
    if (withQuoted) return;
    // The pair often sits alone in a wrapper that draws a rule above it.
    const wrapper = el.parentElement;
    line.remove();
    el.remove();
    if (wrapper && wrapper !== doc.body && !wrapper.textContent?.trim() && !wrapper.querySelector("img, table")) wrapper.remove();
  });
  // What is left above a quote often ends in the blank lines that separated the two.
  for (let last = doc.body.lastChild; last && isBlank(last); last = doc.body.lastChild) last.remove();
  const rich = doc.body.querySelector(RICH) !== null;
  doc.querySelectorAll("*").forEach((el) => {
    for (const attr of [...el.attributes]) {
      if (attr.name.startsWith("on") || (/^(href|src|action)$/.test(attr.name) && /^\s*javascript:/i.test(attr.value))) el.removeAttribute(attr.name);
    }
  });
  doc.querySelectorAll("a[href]").forEach((a) => { a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener noreferrer"); });
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'"><base target="_blank"><style>${BASE_STYLE}</style>`;
  doc.head.insertAdjacentHTML("afterbegin", head);
  return { rich, quoted, document: `<!doctype html>${doc.documentElement.outerHTML}` };
}

function isBlank(node: ChildNode): boolean {
  if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.COMMENT_NODE) return node.nodeType === Node.COMMENT_NODE || !node.textContent?.trim();
  return node instanceof Element && (node.tagName === "BR" || (!node.textContent?.trim() && !node.matches("img, hr, table") && !node.querySelector("img, hr, table")));
}

/** A received HTML message in a frame that cannot run scripts and is as tall as its content. */
export function MessageHtml({ document: source, onResize }: { document: string; onResize?: () => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(40);
  const resized = useRef(onResize);
  resized.current = onResize;

  useEffect(() => {
    const frame = ref.current;
    if (!frame) return;
    let observer: ResizeObserver | undefined;
    const measure = () => {
      const root = frame.contentDocument?.documentElement;
      if (root) setHeight(Math.ceil(root.getBoundingClientRect().height));
    };
    const watch = () => {
      measure();
      observer?.disconnect();
      const root = frame.contentDocument?.documentElement;
      if (!root) return;
      // Images arrive after the frame loads and make the message taller.
      observer = new ResizeObserver(measure);
      observer.observe(root);
    };
    frame.addEventListener("load", watch);
    watch();
    return () => { frame.removeEventListener("load", watch); observer?.disconnect(); };
  }, [source]);
  useEffect(() => { resized.current?.(); }, [height]);

  return <iframe ref={ref} title="Message" srcDoc={source} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" style={{ height }} className="block w-full border-0" />;
}

const URL_PATTERN = /https?:\/\/[^\s<>"']+/g;

/** Plain text with its web addresses as links. */
export function Linkified({ text }: { text: string }) {
  const parts = useMemo(() => {
    const out: { text: string; href?: string }[] = [];
    let last = 0;
    for (const match of text.matchAll(URL_PATTERN)) {
      // Punctuation that ends the sentence is not part of the address.
      const url = match[0].replace(/[.,;:!?)\]}'"]+$/, "");
      out.push({ text: text.slice(last, match.index) }, { text: url, href: url });
      last = match.index + url.length;
    }
    out.push({ text: text.slice(last) });
    return out;
  }, [text]);
  return <>{parts.map((p, i) => (p.href ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer" className="text-blue underline underline-offset-2 hover:no-underline">{p.text}</a> : <Fragment key={i}>{p.text}</Fragment>))}</>;
}
