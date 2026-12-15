// Small form helpers shared by every create/edit dialog so they all look the same.
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function Field({ label, hint, children, className }: { label: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label className="text-[12.5px] font-medium text-foreground/80">{label}</Label>
      {children}
      {hint && <p className="text-[12px] leading-snug text-muted-foreground/90">{hint}</p>}
    </div>
  );
}

/** Toggle chips, used for events, scopes, topics. */
export function Chips<T extends string>({ options, value, onChange, labelFor, className }: { options: readonly T[]; value: T[]; onChange: (v: T[]) => void; labelFor?: (v: T) => string; className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-1.5", className)}>
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button key={o} type="button" onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])} className={cn("rounded-md border px-2.5 py-1.5 text-left text-[12px] transition-colors", on ? "border-foreground bg-foreground text-white" : "border-border hover:border-foreground/40")}>
            {labelFor ? labelFor(o) : o}
          </button>
        );
      })}
    </div>
  );
}

/** Row of mutually exclusive choices rendered as cards. */
export function Choice<T extends string>({ options, value, onChange, cols = 3 }: { options: { id: T; title: string; description?: string; icon?: React.ReactNode; disabled?: boolean }[]; value: T; onChange: (v: T) => void; cols?: 2 | 3 | 4 }) {
  return (
    <div className={cn("grid gap-2", cols === 2 ? "sm:grid-cols-2" : cols === 4 ? "sm:grid-cols-4" : "sm:grid-cols-3")}>
      {options.map((o) => (
        <button key={o.id} type="button" disabled={o.disabled} onClick={() => onChange(o.id)} className={cn("rounded-lg border bg-white p-3 text-left transition-colors", value === o.id ? "border-foreground ring-1 ring-foreground" : "border-border hover:border-foreground/40", o.disabled && "cursor-not-allowed opacity-50")}>
          {o.icon && <span className="mb-1.5 block text-foreground/70">{o.icon}</span>}
          <span className="block text-[13px] font-medium">{o.title}</span>
          {o.description && <span className="mt-0.5 block text-[12px] text-muted-foreground">{o.description}</span>}
        </button>
      ))}
    </div>
  );
}

/** A subdomain label typed in front of a fixed domain, e.g. `mail` + `.acme.com`. */
export function SubdomainInput({ value, onChange, domain, placeholder = "mail" }: { value: string; onChange: (v: string) => void; domain: string; placeholder?: string }) {
  return (
    <div className="flex min-w-0 flex-1 items-center rounded-md border border-input bg-white focus-within:ring-2 focus-within:ring-ring/40">
      <input value={value} onChange={(e) => onChange(e.target.value.toLowerCase())} placeholder={placeholder} aria-label="Subdomain" className="mono h-9 min-w-0 flex-1 bg-transparent px-3 text-[13px] outline-none" />
      <span className="mono max-w-[60%] shrink-0 truncate border-l border-border bg-muted/50 px-3 py-2 text-[12.5px] text-muted-foreground">.{domain || "yourdomain.com"}</span>
    </div>
  );
}

/** True for one or more DNS labels: `mail`, `in.mail`. */
export const isSubdomain = (v: string) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(v.trim());

/** Standard dialog footer with cancel + primary. */
export function DialogActions({ onCancel, onSubmit, label = "Save", busy, disabled, destructive }: { onCancel: () => void; onSubmit: () => void; label?: string; busy?: boolean; disabled?: boolean; destructive?: boolean }) {
  return (
    // Pinned to the bottom of the dialog, so the main button is always in view on a long form.
    <div className="sticky -bottom-6 z-10 -mx-6 -mb-6 flex justify-end gap-2 border-t border-border bg-white/95 px-6 py-3 backdrop-blur supports-[backdrop-filter]:bg-white/85">
      <Button variant="ghost" onClick={onCancel}>Cancel</Button>
      <Button onClick={onSubmit} disabled={disabled || busy} className={cn(destructive && "bg-rose text-white hover:bg-rose/90")}>{busy && <Loader2 size={13} className="animate-spin" />} {label}</Button>
    </div>
  );
}

/** Confirmation dialog for destructive actions. Optionally requires typing a word. */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmWord, label = "Delete", onConfirm, busy }: { open: boolean; onOpenChange: (v: boolean) => void; title: string; description?: React.ReactNode; confirmWord?: string; label?: string; onConfirm: () => void; busy?: boolean }) {
  const [typed, setTyped] = useState("");
  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) setTyped(""); }}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader><DialogTitle>{title}</DialogTitle>{description && <DialogDescription>{description}</DialogDescription>}</DialogHeader>
        {confirmWord && (
          <Field label={<>Type <span className="mono font-medium text-foreground">{confirmWord}</span> to confirm</>}>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} className="mono h-9 w-full rounded-md border border-input bg-white px-3 text-[13px] outline-none focus:ring-2 focus:ring-ring/40" />
          </Field>
        )}
        <DialogActions onCancel={() => onOpenChange(false)} onSubmit={onConfirm} label={label} busy={busy} disabled={!!confirmWord && typed !== confirmWord} destructive />
      </DialogContent>
    </Dialog>
  );
}

/** Simple key/value editor for contact properties. */
export function KvEditor({ value, onChange }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const rows = Object.entries(value);
  const [draft, setDraft] = useState({ k: "", v: "" });
  const inputCls = "h-8 w-full rounded-md border border-input bg-white px-2.5 text-[12.5px] outline-none focus:ring-2 focus:ring-ring/40";
  return (
    <div className="space-y-1.5">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-center gap-1.5">
          <input value={k} readOnly className={cn(inputCls, "mono w-[40%] bg-muted/50")} />
          <input value={v} onChange={(e) => onChange({ ...value, [k]: e.target.value })} className={inputCls} />
          <button type="button" className="shrink-0 px-1.5 text-[12px] text-muted-foreground hover:text-rose" onClick={() => { const n = { ...value }; delete n[k]; onChange(n); }}>Remove</button>
        </div>
      ))}
      <div className="flex items-center gap-1.5">
        <input value={draft.k} onChange={(e) => setDraft({ ...draft, k: e.target.value })} placeholder="key" className={cn(inputCls, "mono w-[40%]")} />
        <input value={draft.v} onChange={(e) => setDraft({ ...draft, v: e.target.value })} placeholder="value" className={inputCls} onKeyDown={(e) => { if (e.key === "Enter" && draft.k) { onChange({ ...value, [draft.k]: draft.v }); setDraft({ k: "", v: "" }); } }} />
        <button type="button" disabled={!draft.k} className="shrink-0 px-1.5 text-[12px] text-muted-foreground hover:text-foreground disabled:opacity-40" onClick={() => { onChange({ ...value, [draft.k]: draft.v }); setDraft({ k: "", v: "" }); }}>Add</button>
      </div>
    </div>
  );
}
