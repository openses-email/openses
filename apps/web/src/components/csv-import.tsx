// Three-step CSV import: upload → map columns → options.
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Upload, Check, ArrowLeft, ArrowRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { num } from "@/lib/format";
import { Field, Chips } from "@/components/form";
import { CardList, CardRow } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const STEPS = ["Upload", "Map columns", "Options"];
const TARGETS = ["email", "name", "company", "plan", "country", "skip"] as const;

/** Minimal CSV parser: handles quotes, commas, CRLF. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

const guess = (h: string): string => {
  const k = h.toLowerCase().trim();
  if (/e-?mail/.test(k)) return "email";
  if (/^(full ?)?name$/.test(k) || k === "first_name" || k === "first name") return "name";
  if (/company|org/.test(k)) return "company";
  if (k === "plan" || k === "tier") return "plan";
  if (/country/.test(k)) return "country";
  return `property:${h.trim()}`;
};

export function CsvImportDialog({ open, onOpenChange, domainId }: { open: boolean; onOpenChange: (v: boolean) => void; domainId: string }) {
  const qc = useQueryClient();
  const [step, setStep] = useState(0);
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [map, setMap] = useState<Record<string, string>>({});
  const [topics, setTopics] = useState<string[]>([]);
  const [update, setUpdate] = useState(true);
  const topicsQ = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId), enabled: open });

  const parsed = useMemo(() => parseCsv(text), [text]);
  const headers = parsed[0] ?? [];
  const rows = parsed.slice(1);
  const mapping = headers.map((h) => map[h] ?? guess(h));
  const emailIdx = mapping.indexOf("email");
  const records = useMemo(() => rows.map((r) => {
    const rec: { email: string; name?: string } = { email: (r[emailIdx] ?? "").trim() };
    const ni = mapping.indexOf("name"); if (ni >= 0 && r[ni]) rec.name = r[ni].trim();
    return rec;
  }).filter((r) => r.email.includes("@")), [rows, mapping, emailIdx]);

  const reset = () => { setStep(0); setText(""); setFileName(null); setMap({}); setTopics([]); setUpdate(true); };
  const run = useMutation({
    mutationFn: () => api.importContacts(domainId, records, topics.length ? topics : (topicsQ.data ?? []).filter((t) => t.defaultOptIn).map((t) => t.id)),
    onSuccess: (r) => { toast.success(`${num(r.imported)} contacts imported`); qc.invalidateQueries({ queryKey: ["contacts"] }); onOpenChange(false); reset(); },
  });
  const onFile = (f: File | undefined) => { if (!f) return; setFileName(f.name); f.text().then(setText); };
  const sample = `email,name,company,plan\nolivia@example.com,Olivia Martin,Northwind,pro\nliam@example.org,Liam Costa,Contoso,free`;

  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) reset(); }}>
      <DialogContent className="sm:max-w-[720px]">
        <DialogHeader>
          <DialogTitle>Import contacts</DialogTitle>
          <DialogDescription>A CSV with a header row. One column must be the email address; the rest become fields or properties.</DialogDescription>
        </DialogHeader>
        <ol className="flex items-center gap-2">
          {STEPS.map((s, i) => (
            <li key={s} className="flex flex-1 items-center gap-2 last:flex-none">
              <span className={cn("inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold", i < step ? "bg-brand text-white" : i === step ? "bg-foreground text-white" : "bg-muted text-muted-foreground")}>{i < step ? <Check size={11} /> : i + 1}</span>
              <span className={cn("text-[12.5px]", i === step ? "font-medium" : "text-muted-foreground")}>{s}</span>
              {i < STEPS.length - 1 && <span className="h-px flex-1 bg-border" />}
            </li>
          ))}
        </ol>

        {step === 0 && (
          <div className="space-y-3">
            <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border bg-canvas px-4 py-6 text-center hover:border-foreground/40">
              <Upload size={16} className="text-muted-foreground" />
              <span className="text-[13px] font-medium">{fileName ?? "Choose a .csv file"}</span>
              <span className="text-[12px] text-muted-foreground">or paste below</span>
              <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
            </label>
            <Textarea value={text} onChange={(e) => { setText(e.target.value); setFileName(null); }} rows={5} placeholder={sample} className="mono text-[12px]" />
            {rows.length > 0 && (
              <div className="rounded-lg border border-border">
                <div className="border-b border-border px-3 py-1.5 text-[12px] text-muted-foreground">{num(rows.length)} rows · {headers.length} columns</div>
                <CardList inset>
                  {headers.map((h, j) => (
                    <CardRow key={h} inset className="py-2"
                      title={<span className="mono text-[12.5px]">{h}</span>}
                      subtitle={rows.slice(0, 3).map((r) => r[j]).filter(Boolean).join(" · ") || "empty"}
                    />
                  ))}
                </CardList>
              </div>
            )}
            {!rows.length && <button type="button" className="text-[12px] text-muted-foreground underline" onClick={() => setText(sample)}>Use a sample file</button>}
          </div>
        )}

        {step === 1 && (
          <div className="space-y-2">
            <CardList className="rounded-lg border border-border" inset>
            {headers.map((h, i) => (
              <CardRow key={h} inset className="py-2.5"
                title={<span className="mono text-[12.5px]">{h}</span>}
                subtitle={rows[0]?.[i] ? <>e.g. {rows[0][i]}</> : "empty in the first row"}
                trailing={<Select value={mapping[i]} onValueChange={(v) => setMap({ ...map, [h]: v })}>
                  <SelectTrigger className="h-8 w-[200px] text-[12.5px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {TARGETS.map((t) => <SelectItem key={t} value={t}>{t === "skip" ? "Skip this column" : t[0].toUpperCase() + t.slice(1)}</SelectItem>)}
                    <SelectItem value={`property:${h.trim()}`}>Property “{h.trim()}”</SelectItem>
                  </SelectContent>
                </Select>}
              />
            ))}
            </CardList>
            {emailIdx < 0 && <p className="text-[12.5px] text-rose">Map one column to Email to continue.</p>}
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <Field label="Subscribe to topics" hint="Leave empty for the domain's default opt-in topics.">
              <Chips options={(topicsQ.data ?? []).map((t) => t.id)} value={topics} onChange={setTopics} labelFor={(id) => topicsQ.data?.find((t) => t.id === id)?.name ?? id} />
            </Field>
            <div className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
              <div><div className="text-[13px] font-medium">Update existing contacts</div><div className="text-[12px] text-muted-foreground">Off skips rows whose email already exists.</div></div>
              <Switch checked={update} onCheckedChange={setUpdate} />
            </div>
            <div className="rounded-lg bg-canvas px-4 py-3 text-[13px]"><span className="font-semibold">{num(records.length)}</span> contacts will be imported{rows.length - records.length > 0 && <span className="text-muted-foreground"> · {rows.length - records.length} rows without a valid email are skipped</span>}. Unsubscribes already on record are kept.</div>
          </div>
        )}

        <div className="flex items-center justify-between pt-1">
          <Button variant="ghost" onClick={() => setStep((s) => s - 1)} disabled={step === 0}><ArrowLeft size={14} /> Back</Button>
          {step < 2 ? <Button onClick={() => setStep((s) => s + 1)} disabled={step === 0 ? !rows.length : emailIdx < 0}>Continue <ArrowRight size={14} /></Button>
            : <Button onClick={() => run.mutate()} disabled={run.isPending || !records.length}>{run.isPending ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Import {num(records.length)}</Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
