// Attachment picker and chips, shared by compose, reply and inbox messages.
// Files are read client-side and sent base64 in the request body; the API keeps a copy in your own S3 bucket.
import { useRef, useState } from "react";
import { Paperclip, X, FileText, Image as ImageIcon, File, Download, ExternalLink } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Attachment } from "@/lib/types";
import { cn } from "@/lib/utils";

export const MAX_TOTAL = 10 * 1024 * 1024;

export function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

/** Plain text as HTML paragraphs, for appending a signature to an HTML body. */
export function textToHtml(text: string) {
  return `<p>${text.replace(/[&<>"]/g, (ch) => ESCAPES[ch]!).replace(/\r?\n/g, "<br>")}</p>`;
}

/** Plain-text version of an HTML body, for the text part of the email. */
export function stripHtml(html: string) {
  return html
    .replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, "\n").replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n").trim();
}

function iconFor(type: string) {
  if (type.startsWith("image/")) return <ImageIcon size={12} />;
  if (type === "application/pdf" || type.startsWith("text/")) return <FileText size={12} />;
  return <File size={12} />;
}

type Preview = "image" | "pdf" | "video" | "audio" | "text";

/** How the browser can show a file by itself, if it can. */
function previewKind(type: string): Preview | null {
  if (/^image\/(png|jpe?g|gif|webp|avif|svg\+xml|bmp)$/.test(type)) return "image";
  if (type === "application/pdf") return "pdf";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  if (type === "text/plain" || type === "text/csv") return "text";
  return null;
}

/** A stored attachment shown in place when the browser can render it, with a download link either way. */
function AttachmentPreview({ file, onClose }: { file: Attachment | null; onClose: () => void }) {
  const url = file?.url;
  const kind = file ? previewKind(file.contentType) : null;
  return (
    <Dialog open={!!file} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-3 p-4 sm:max-w-3xl sm:p-5">
        <DialogHeader className="min-w-0 pr-8 text-left">
          <DialogTitle className="truncate text-[14px]">{file?.filename}</DialogTitle>
          <DialogDescription className="text-[12px]">{file && `${formatSize(file.size)} · ${file.contentType}`}</DialogDescription>
        </DialogHeader>
        {url && (
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto rounded-md border border-border bg-canvas">
            {kind === "image" && <img src={url} alt={file.filename} className="max-h-[68dvh] max-w-full object-contain" />}
            {kind === "pdf" && <iframe src={url} title={file.filename} className="h-[68dvh] w-full" />}
            {kind === "text" && <iframe src={url} title={file.filename} sandbox="" className="h-[68dvh] w-full bg-white" />}
            {kind === "video" && <video src={url} controls className="max-h-[68dvh] max-w-full" />}
            {kind === "audio" && <audio src={url} controls className="m-6 w-full max-w-md" />}
            {!kind && <p className="px-6 py-12 text-center text-[13px] text-muted-foreground">This kind of file can't be shown here. Download it to open it.</p>}
          </div>
        )}
        {url && (
          <div className="flex items-center justify-end gap-2">
            {kind && <a href={url} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] text-foreground/70 hover:bg-muted hover:text-foreground"><ExternalLink size={13} />Open in new tab</a>}
            <a href={`${url}?download=1`} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-foreground px-3 text-[12.5px] font-medium text-background hover:opacity-90"><Download size={13} />Download</a>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function AttachmentChips({ value, onRemove, className }: { value: Attachment[]; onRemove?: (index: number) => void; className?: string }) {
  const [open, setOpen] = useState<Attachment | null>(null);
  if (!value.length) return null;
  return (
    <div className={cn("flex flex-wrap gap-1.5", className)}>
      <AttachmentPreview file={open} onClose={() => setOpen(null)} />
      {value.map((a, i) => {
        const chip = "inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-canvas px-2 py-1 text-[12px]";
        const inner = (
          <>
            <span className="text-muted-foreground">{iconFor(a.contentType)}</span>
            <span className="truncate">{a.filename}</span>
            <span className="shrink-0 text-muted-foreground">{formatSize(a.size)}</span>
          </>
        );
        if (a.url) return <button type="button" key={`${a.filename}-${i}`} onClick={() => setOpen(a)} title="Open" className={cn(chip, "hover:border-foreground/30 hover:bg-muted")}>{inner}</button>;
        return (
          <span key={`${a.filename}-${i}`} className={chip}>
            {inner}
            {onRemove && <button type="button" onClick={() => onRemove(i)} className="ml-0.5 shrink-0 text-muted-foreground hover:text-foreground"><X size={12} /></button>}
          </span>
        );
      })}
    </div>
  );
}

/** Paperclip button that opens a multi-file picker. Chips render separately with AttachmentChips. */
export function AttachmentPicker({ value, onChange, className, label }: { value: Attachment[]; onChange: (v: Attachment[]) => void; className?: string; label?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const total = value.reduce((a, f) => a + f.size, 0);
  const pick = async (files: FileList | null) => {
    if (!files) return;
    const read = (f: globalThis.File) => new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
      r.onerror = () => reject(r.error);
      r.readAsDataURL(f);
    });
    const next = [...value];
    for (const f of Array.from(files)) next.push({ filename: f.name, size: f.size, contentType: f.type || "application/octet-stream", content: await read(f) });
    onChange(next);
    if (ref.current) ref.current.value = "";
  };
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <input ref={ref} type="file" multiple className="hidden" onChange={(e) => pick(e.target.files)} />
      <button type="button" onClick={() => ref.current?.click()} title="Attach files" className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px] text-foreground/70 hover:bg-muted hover:text-foreground">
        <Paperclip size={14} />{label}
      </button>
      {total > MAX_TOTAL && <span className="text-[11.5px] text-rose">Over 10 MB</span>}
    </span>
  );
}
