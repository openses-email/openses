import { useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Monitor, Smartphone } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

const WIDTHS = { mobile: 375, desktop: 680 } as const;
type Device = keyof typeof WIDTHS;

/** Snippets from the visual editor get a plain document around them, like a mail client would show. */
function asDocument(html: string) {
  if (/^\s*<!doctype|^\s*<html/i.test(html)) return html;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;padding:16px;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#111}a{color:#2563eb}img{max-width:100%}</style></head><body>${html}</body></html>`;
}

const UNSAFE = "script, iframe, frame, object, embed, base, meta[http-equiv]";
const URL_ATTRS = /^(href|src|action|formaction|xlink:href|background|poster)$/i;
/** Schemes an email may link to or load from; anything else (javascript:, vbscript:, …) is dropped. */
const SAFE_SCHEME = /^(https?|mailto|tel|cid|data):$/i;

function safeUrl(value: string): boolean {
  // Browsers ignore tabs, newlines and leading control characters when they read a scheme.
  const url = value.replace(/[\u0000-\u0020]+/g, "");
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) return true;
  return SAFE_SCHEME.test(url.slice(0, url.indexOf(":") + 1));
}

/**
 * An email body as a document that is safe to put in a frame: no scripts, frames or event
 * handlers, links open in a new tab, and a policy that refuses scripts even if one slipped
 * through. The body is whatever a sender, an API key or a contact field put there, so it is
 * never trusted, and never placed in the dashboard's own page.
 */
export function safeEmailDocument(html: string): string {
  const doc = new DOMParser().parseFromString(asDocument(html), "text/html");
  doc.querySelectorAll(UNSAFE).forEach((el) => el.remove());
  doc.querySelectorAll("*").forEach((el) => {
    for (const attr of [...el.attributes]) {
      if (/^on/i.test(attr.name) || attr.name === "srcdoc" || (URL_ATTRS.test(attr.name) && !safeUrl(attr.value))) el.removeAttribute(attr.name);
    }
  });
  doc.querySelectorAll("a[href]").forEach((a) => { a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener noreferrer"); });
  doc.head.insertAdjacentHTML("afterbegin", `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'"><base target="_blank">`);
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

/** The email at a device width, scaled down to `avail` when it doesn't fit. Scripts never run. */
function Frame({ html, device, avail }: { html: string; device: Device; avail: number }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(480);
  const width = WIDTHS[device];
  const scale = Math.min(1, avail / width);
  const source = useMemo(() => safeEmailDocument(html), [html]);
  const measure = () => {
    const doc = frame.current?.contentDocument;
    if (doc) setHeight(Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0, 200));
  };
  // Images and fonts change the height after load.
  useEffect(() => { const t = setTimeout(measure, 400); return () => clearTimeout(t); }, [html, device]);
  return (
    <div className="mx-auto overflow-hidden rounded-md border border-border bg-white shadow-sm" style={{ width: width * scale, height: height * scale }}>
      <iframe ref={frame} title="Email preview" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" srcDoc={source} onLoad={measure}
        style={{ width, height, border: 0, transform: `scale(${scale})`, transformOrigin: "0 0", display: "block" }} />
    </div>
  );
}

function DeviceToggle({ device, onChange }: { device: Device; onChange: (d: Device) => void }) {
  return (
    <>
      {(["mobile", "desktop"] as const).map((d) => {
        const Icon = d === "mobile" ? Smartphone : Monitor;
        return (
          <button key={d} type="button" onClick={() => onChange(d)} aria-pressed={device === d}
            className={cn("inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[12px] capitalize transition-colors", device === d ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}>
            <Icon size={13} /> {d}
          </button>
        );
      })}
    </>
  );
}

/**
 * Renders an email in a sandboxed iframe at a phone or desktop width, scaled to the column.
 * The expand button shows it at full size.
 */
export function EmailPreview({ html, empty = "Nothing to preview yet.", initialDevice = "mobile" }: { html: string; empty?: string; initialDevice?: Device }) {
  const [device, setDevice] = useState<Device>(initialDevice);
  const [full, setFull] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState(340);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAvail(el.clientWidth - 24));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div>
      <div className="flex items-center justify-end gap-1 border-b border-border px-3 py-2">
        <DeviceToggle device={device} onChange={setDevice} />
        <button type="button" onClick={() => setFull(true)} disabled={!html} title="Full size" aria-label="Show full size"
          className="ml-1 inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"><Maximize2 size={13} /></button>
      </div>
      <div ref={box} className="max-h-[720px] overflow-auto bg-muted/40 p-3">
        {html ? <Frame html={html} device={device} avail={avail} /> : <p className="p-4 text-[13px] text-muted-foreground">{empty}</p>}
      </div>
      <Dialog open={full} onOpenChange={setFull}>
        <DialogContent className="flex max-h-[92vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[760px]">
          <div className="flex items-center gap-1 border-b border-border px-4 py-2.5 pr-12">
            <DialogTitle className="mr-auto text-[14px]">Preview</DialogTitle>
            <DeviceToggle device={device} onChange={setDevice} />
          </div>
          <div className="overflow-auto bg-muted/40 p-6">{html && <Frame html={html} device={device} avail={WIDTHS.desktop} />}</div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
