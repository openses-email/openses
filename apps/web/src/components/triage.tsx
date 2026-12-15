// Inbox triage settings: the instructions a model sorts new mail by, what it is allowed to do,
// a dry run on recent mail, and the senders that are blocked or always let through.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, FlaskConical, Loader2, RefreshCw, ShieldCheck, Trash2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import type { TriageAction, TriagePreview, TriageSettings } from "@/lib/types";
import { relative } from "@/lib/format";
import { Section, Loading, EmptyNote } from "@/components/page";
import { Field } from "@/components/form";
import { Pill } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ACTIONS: { id: TriageAction; name: string; hint: string }[] = [
  { id: "archive", name: "Archive", hint: "Out of the inbox, still searchable under Archived." },
  { id: "spam", name: "Move to spam", hint: "Into the Spam folder. Nothing is deleted." },
  { id: "block", name: "Block the sender", hint: "Spam, and later mail from that address is refused. Never a whole domain." },
];
export const ACTION_LABEL = { keep: "Keep in inbox", archive: "Archive", spam: "Spam", block: "Spam + block" } as const;
export const ACTION_TONE = { keep: "neutral", archive: "blue", spam: "amber", block: "rose" } as const;
const SAME = "__same__";

type Form = Pick<TriageSettings, "enabled" | "instructions" | "model" | "actions"> & { labels: string };
const splitLabels = (s: string) => [...new Set(s.split(",").map((l) => l.trim().toLowerCase()).filter(Boolean))];

export function TriageSettingsSection() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const saved = useQuery({ queryKey: ["triage"], queryFn: api.triageSettings });
  const [form, setForm] = useState<Form | null>(null);
  const [models, setModels] = useState<{ id: string; name: string }[] | null>(null);
  const [results, setResults] = useState<TriagePreview[] | null>(null);
  const s = saved.data;
  const f: Form = form ?? { enabled: s?.enabled ?? false, instructions: s?.instructions ?? "", model: s?.model ?? null, actions: s?.actions ?? [], labels: (s?.labels ?? []).join(", ") };
  const config = () => ({ instructions: f.instructions, model: f.model, actions: f.actions, labels: splitLabels(f.labels) });

  const save = useMutation({
    mutationFn: () => api.saveTriageSettings({ enabled: f.enabled, ...config() }),
    onSuccess: (next) => { qc.setQueryData(["triage"], next); setForm(null); toast.success(next.enabled ? "Inbox triage is on. New mail is sorted as it arrives." : "Saved. Triage is off."); },
    onError: (e: Error) => toast.error(e.message),
  });
  const load = useMutation({
    mutationFn: () => api.aiModels(s!.provider!),
    onSuccess: ({ models: found }) => setModels(found),
    onError: (e: Error) => toast.error(e.message),
  });
  const test = useMutation({
    mutationFn: () => api.triageTest(config()),
    onSuccess: (r) => { setResults(r); if (!r.length) toast("No received mail to test on yet."); },
    onError: (e: Error) => toast.error(e.message),
  });
  // The backlog is sorted a batch at a time so no single request runs long.
  const [progress, setProgress] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: async () => {
      let sorted = 0, moved = 0;
      for (let i = 0; i < 40; i++) {
        const r = await api.triageRun();
        sorted += r.sorted; moved += r.moved;
        setProgress(`${sorted} sorted, ${r.remaining} to go`);
        if (r.failed && !r.sorted) throw new Error(r.error ?? "The model could not be reached.");
        if (!r.remaining || !(r.sorted + r.failed)) break;
      }
      return { sorted, moved };
    },
    onSuccess: ({ sorted, moved }) => { toast.success(sorted ? `Sorted ${sorted} conversations. ${moved} left the inbox.` : "Nothing left to sort."); ["threads", "inboxes", "sender-rules"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); },
    onError: (e: Error) => toast.error(e.message),
    onSettled: () => setProgress(null),
  });

  if (!s || !me.data) return <Loading />;
  const admin = me.data.role !== "member";
  const ready = !!s.provider;
  const toggle = (id: TriageAction, on: boolean) => setForm({ ...f, actions: ACTIONS.map((a) => a.id).filter((a) => (a === id ? on : f.actions.includes(a))) });
  const list = models ?? (f.model ? [{ id: f.model, name: f.model }] : []);

  return (
    <>
      <Section title="Inbox triage" description="A model reads each new email against your instructions and labels it, archives it, moves it to spam or blocks the sender. It runs on the provider key above, so the email goes from OpenSES to that provider and nowhere else. Nothing is ever deleted, and every decision shows its reason on the conversation.">
        {!admin ? (
          <p className="px-5 py-4 text-[13px] text-muted-foreground">{s.enabled ? "On. New mail is sorted as it arrives; open a conversation to see why it was moved." : "Off. An admin of this account can turn it on here."}</p>
        ) : !ready ? (
          <p className="px-5 py-4 text-[13px] text-muted-foreground">Save a provider key under AI writing first. Triage uses the same key.</p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-4 px-5 py-3.5">
              <div><div className="text-[13.5px] font-medium">Sort new mail as it arrives</div><div className="text-[12.5px] text-muted-foreground">Conversations you have already replied to are never touched.</div></div>
              <Switch checked={f.enabled} onCheckedChange={(v) => setForm({ ...f, enabled: v })} />
            </div>
            <div className="space-y-4 border-t border-border p-5">
              <Field label={<span className="flex items-center justify-between gap-3">Instructions <button type="button" className="inline-flex items-center gap-1 text-[12px] font-normal text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setForm({ ...f, instructions: s.exampleInstructions })}><Wand2 size={11} /> Load an example</button></span>} hint="Plain words, as you would brief an assistant. Say what is spam for you, what can be archived, and what must always stay.">
                <Textarea value={f.instructions} onChange={(e) => setForm({ ...f, instructions: e.target.value })} rows={9} placeholder={"Spam: cold sales pitches, SEO and link building offers…\nArchive: newsletters and notifications…\nKeep: anything from a customer…"} className="text-[13px] leading-relaxed" />
              </Field>
              <Field label="What it may do" hint="Anything switched off is never done, whatever the instructions say. When unsure, the model leaves the email in the inbox.">
                <div className="divide-y divide-border rounded-lg border border-border">
                  {ACTIONS.map((a) => (
                    <label key={a.id} className="flex cursor-pointer items-center justify-between gap-4 px-3.5 py-2.5">
                      <span><span className="block text-[13px] font-medium">{a.name}</span><span className="block text-[12px] text-muted-foreground">{a.hint}</span></span>
                      <Switch checked={f.actions.includes(a.id)} onCheckedChange={(v) => toggle(a.id, v)} />
                    </label>
                  ))}
                </div>
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Labels" hint="Separated by commas. The model picks one, or none.">
                  <Input value={f.labels} onChange={(e) => setForm({ ...f, labels: e.target.value })} placeholder="support, sales, billing" className="h-9 text-[13px]" />
                </Field>
                <Field label="Model" hint="A small, fast model is enough for sorting and costs less per email.">
                  <div className="flex gap-2">
                    <Select value={f.model ?? SAME} onValueChange={(v) => setForm({ ...f, model: v === SAME ? null : v })}>
                      <SelectTrigger className="mono h-9 min-w-0 flex-1 text-[12.5px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SAME}>Same as AI writing · {s.defaultModel}</SelectItem>
                        {list.map((m) => <SelectItem key={m.id} value={m.id}>{m.name === m.id ? m.id : `${m.name} · ${m.id}`}</SelectItem>)}
                      </SelectContent>
                    </Select>
                    <Button variant="outline" size="sm" className="h-9 shrink-0" title="Load the models your key can use" onClick={() => load.mutate()} disabled={load.isPending}>{load.isPending ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}</Button>
                  </div>
                </Field>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
              <Button variant="outline" size="sm" onClick={() => test.mutate()} disabled={test.isPending || !f.instructions.trim()} title="Shows what would happen to your latest emails. Nothing moves.">{test.isPending ? <Loader2 size={13} className="animate-spin" /> : <FlaskConical size={13} />} Test on recent mail</Button>
              <Button variant="outline" size="sm" onClick={() => run.mutate()} disabled={run.isPending || !s.enabled || !!form} title={s.enabled && !form ? "Sorts the unanswered mail already in the inbox" : "Turn triage on and save first"}>{run.isPending && <Loader2 size={13} className="animate-spin" />} {progress ?? "Sort the current inbox"}</Button>
              <Button size="sm" className="ml-auto" onClick={() => save.mutate()} disabled={!form || save.isPending}>{save.isPending && <Loader2 size={13} className="animate-spin" />} Save</Button>
            </div>
            {results && results.length > 0 && (
              <div className="border-t border-border">
                <div className="px-5 pt-3 text-[12px] text-muted-foreground">A dry run with the instructions as written above. Nothing was moved.</div>
                <ul className="divide-y divide-border">
                  {results.map((r) => (
                    <li key={r.threadId} className="flex items-start gap-3 px-5 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px]"><span className="font-medium">{r.fromName || r.from}</span> <span className="text-muted-foreground">· {r.subject}</span></div>
                        <div className={r.error ? "text-[12px] text-rose" : "text-[12px] text-muted-foreground"}>{r.error ?? r.reason}</div>
                      </div>
                      {r.label && <Pill className="shrink-0">{r.label}</Pill>}
                      {r.action && <Pill tone={ACTION_TONE[r.action]} className="shrink-0">{ACTION_LABEL[r.action]}</Pill>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </Section>
      <SenderRules admin={admin} />
    </>
  );
}

function SenderRules({ admin }: { admin: boolean }) {
  const qc = useQueryClient();
  const rules = useQuery({ queryKey: ["sender-rules"], queryFn: api.senderRules });
  const [pattern, setPattern] = useState("");
  const [kind, setKind] = useState<"block" | "allow">("block");
  const done = () => qc.invalidateQueries({ queryKey: ["sender-rules"] });
  const add = useMutation({ mutationFn: () => api.addSenderRule(pattern, kind), onSuccess: () => { setPattern(""); done(); }, onError: (e: Error) => toast.error(e.message) });
  const remove = useMutation({ mutationFn: api.removeSenderRule, onSuccess: done, onError: (e: Error) => toast.error(e.message) });
  return (
    <Section title="Blocked and allowed senders" description="Mail from a blocked sender is refused before it reaches an inbox. An allowed sender always stays in the inbox, whatever triage thinks; marking a conversation Not spam adds one.">
      {admin && (
        <form className="flex flex-wrap gap-2 px-5 py-3.5" onSubmit={(e) => { e.preventDefault(); if (pattern.trim()) add.mutate(); }}>
          <Input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="someone@example.com, or example.com for the whole domain" className="mono h-9 min-w-[220px] flex-1 text-[12.5px]" />
          <Select value={kind} onValueChange={(v) => setKind(v as "block" | "allow")}>
            <SelectTrigger className="h-9 w-[110px] text-[12.5px]"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="block">Block</SelectItem><SelectItem value="allow">Allow</SelectItem></SelectContent>
          </Select>
          <Button type="submit" size="sm" className="h-9" disabled={!pattern.trim() || add.isPending}>Add</Button>
        </form>
      )}
      <ul className="divide-y divide-border border-t border-border">
        {rules.data?.map((r) => (
          <li key={r.id} className="flex items-center gap-3 px-5 py-2.5">
            {r.kind === "block" ? <Ban size={14} className="shrink-0 text-rose" /> : <ShieldCheck size={14} className="shrink-0 text-brand" />}
            <div className="min-w-0 flex-1">
              <div className="mono truncate text-[12.5px]">{r.pattern.startsWith("@") ? `everyone ${r.pattern}` : r.pattern}</div>
              <div className="truncate text-[12px] text-muted-foreground">{r.source === "ai" ? "Blocked by triage" : r.kind === "block" ? "Blocked by you" : "Allowed by you"}{r.reason ? ` · ${r.reason}` : ""}{r.hits ? ` · ${r.kind === "block" ? "refused" : "let through"} ${r.hits} time${r.hits === 1 ? "" : "s"}, last ${relative(r.lastHitAt!)}` : ""}</div>
            </div>
            <Pill tone={r.kind === "block" ? "rose" : "brand"} className="shrink-0">{r.kind === "block" ? "blocked" : "allowed"}</Pill>
            {admin && <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground" title="Remove" aria-label={`Remove ${r.pattern}`} onClick={() => remove.mutate(r.id)}><Trash2 size={14} /></Button>}
          </li>
        ))}
        {rules.data?.length === 0 && <li><EmptyNote title="No senders yet" /></li>}
      </ul>
    </Section>
  );
}
