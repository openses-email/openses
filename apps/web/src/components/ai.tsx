// AI writing: the settings section (provider, key, model) and the composer button that drafts
// and rewrites. The account brings its own provider key; OpenSES only passes the text along.
import { useState } from "react";
import type { Editor } from "@tiptap/react";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import type { AiProvider } from "@/lib/types";
import { Section, Loading } from "@/components/page";
import { Field, ConfirmDialog } from "@/components/form";
import { textToHtml, stripHtml } from "@/components/attachments";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TriageSettingsSection } from "@/components/triage";

const PROVIDERS: Record<AiProvider, { name: string; keysUrl: string; placeholder: string }> = {
  anthropic: { name: "Anthropic (Claude)", keysUrl: "https://console.anthropic.com/settings/keys", placeholder: "sk-ant-…" },
  openai: { name: "OpenAI", keysUrl: "https://platform.openai.com/api-keys", placeholder: "sk-…" },
  deepseek: { name: "DeepSeek", keysUrl: "https://platform.deepseek.com/api_keys", placeholder: "sk-…" },
};
const providerName = (p: AiProvider | null) => (p ? PROVIDERS[p].name : "your provider");

export function AiSettingsSection() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const saved = useQuery({ queryKey: ["ai"], queryFn: api.aiSettings });
  const [form, setForm] = useState<{ provider: AiProvider; apiKey: string; model: string; enabled: boolean } | null>(null);
  const [models, setModels] = useState<{ provider: AiProvider; list: { id: string; name: string }[] } | null>(null);
  const [removing, setRemoving] = useState(false);
  const f = form ?? { provider: saved.data?.provider ?? "anthropic", apiKey: "", model: saved.data?.model ?? "", enabled: saved.data?.configured ? saved.data.enabled : true };
  const hasSavedKey = !!saved.data?.configured && saved.data.provider === f.provider;
  const list = models?.provider === f.provider ? models.list : null;

  const load = useMutation({
    mutationFn: () => api.aiModels(f.provider, f.apiKey.trim()),
    onSuccess: ({ models: found }) => {
      setModels({ provider: f.provider, list: found });
      if (!found.some((m) => m.id === f.model)) setForm({ ...f, model: found[0]?.id ?? "" });
      if (!found.length) toast.error("That key works, but the provider lists no chat models for it.");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const save = useMutation({
    mutationFn: () => api.saveAiSettings({ provider: f.provider, model: f.model, apiKey: f.apiKey.trim(), enabled: f.enabled }),
    onSuccess: (s) => { qc.setQueryData(["ai"], s); qc.invalidateQueries({ queryKey: ["triage"] }); setForm(null); toast.success(s.enabled ? "AI writing is on" : "Saved"); },
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: api.removeAiSettings,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ai"] }); qc.invalidateQueries({ queryKey: ["triage"] }); setForm(null); setModels(null); setRemoving(false); toast.success("AI writing removed and the key deleted"); },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!saved.data || !me.data) return <Loading />;
  const admin = me.data.role !== "member";
  const canLoad = (hasSavedKey || f.apiKey.trim().length >= 8) && !load.isPending;
  const canSave = !!f.model && (hasSavedKey || f.apiKey.trim().length >= 8) && (!!form || !saved.data.configured) && !save.isPending;

  return (
    <div className="space-y-4">
      <Section title="AI writing" description="Draft and rewrite emails in the inbox with your own AI provider. The text goes from OpenSES straight to the provider you pick, on your key and your bill. OpenSES has no AI of its own and never trains on your mail.">
        {!admin ? (
          <p className="px-5 py-4 text-[13px] text-muted-foreground">
            {saved.data.enabled ? <>On, using {providerName(saved.data.provider)} and <span className="mono text-foreground">{saved.data.model}</span>. Look for the AI button when you write a reply or a new message.</> : "Not set up yet. An admin of this account can add a provider key here."}
          </p>
        ) : (
          <>
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <Field label="Provider">
                <Select value={f.provider} onValueChange={(v) => setForm({ ...f, provider: v as AiProvider, apiKey: "", model: v === saved.data.provider ? saved.data.model ?? "" : "" })}>
                  <SelectTrigger className="h-9 w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(PROVIDERS) as AiProvider[]).map((p) => <SelectItem key={p} value={p}>{PROVIDERS[p].name}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label="API key" hint={<>Stored encrypted and never shown again. <a href={PROVIDERS[f.provider].keysUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground">Create a key <ExternalLink size={11} /></a></>}>
                <Input type="password" autoComplete="off" value={f.apiKey} onChange={(e) => setForm({ ...f, apiKey: e.target.value })} placeholder={hasSavedKey ? `Saved, ends in ${saved.data.keyHint}. Paste a new key to replace it.` : PROVIDERS[f.provider].placeholder} className="mono h-9 text-[12.5px]" />
              </Field>
              <Field label="Model" hint={list ? "Every chat model this key can use, newest first." : "Load the models your key can use, then pick one."} className="sm:col-span-2">
                <div className="flex gap-2">
                  <Select value={f.model} onValueChange={(v) => setForm({ ...f, model: v })} disabled={!list?.length}>
                    <SelectTrigger className="mono h-9 min-w-0 flex-1 text-[12.5px]"><SelectValue placeholder="No model picked" /></SelectTrigger>
                    <SelectContent>{(list ?? (f.model ? [{ id: f.model, name: f.model }] : [])).map((m) => <SelectItem key={m.id} value={m.id}>{m.name === m.id ? m.id : `${m.name} · ${m.id}`}</SelectItem>)}</SelectContent>
                  </Select>
                  <Button variant="outline" size="sm" className="h-9 shrink-0" onClick={() => load.mutate()} disabled={!canLoad}>{load.isPending ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Load models</Button>
                </div>
              </Field>
            </div>
            <div className="flex items-center justify-between gap-4 border-t border-border px-5 py-3.5">
              <div><div className="text-[13.5px] font-medium">Show AI in the inbox</div><div className="text-[12.5px] text-muted-foreground">Adds Draft and Rewrite to replies and new messages, for every member.</div></div>
              <Switch checked={f.enabled} onCheckedChange={(v) => setForm({ ...f, enabled: v })} />
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-3">
              {saved.data.configured ? <Button variant="ghost" size="sm" className="text-rose hover:text-rose" onClick={() => setRemoving(true)}>Remove key</Button> : <span />}
              <Button size="sm" onClick={() => save.mutate()} disabled={!canSave}>{save.isPending && <Loader2 size={13} className="animate-spin" />} Save</Button>
            </div>
          </>
        )}
      </Section>
      <TriageSettingsSection />
      <ConfirmDialog open={removing} onOpenChange={setRemoving} title="Remove AI writing?" description="Deletes the saved provider key and hides AI from the inbox. Nothing else changes." label="Remove" onConfirm={() => remove.mutate()} busy={remove.isPending} />
    </div>
  );
}

/** Model output is plain text; each blank-line block becomes a paragraph in the editor. */
const toHtml = (text: string) => text.split(/\n{2,}/).map((p) => textToHtml(p.trim())).join("");

const QUICK = ["Shorter", "More formal", "Friendlier", "Fix spelling and grammar"];

/**
 * The composer's AI button. With a `threadId` it writes a reply from the conversation; otherwise a
 * new email from `inboxId` and a hint. Whatever is already written opens in the box ready to be
 * rewritten; with text selected in the editor, only the selection is shown and replaced.
 */
export function AiWriter({ html, onHtml, onSubject, threadId, inboxId, to, subject, editor }: { html: string; onHtml: (html: string) => void; onSubject?: (subject: string) => void; threadId?: string; inboxId?: string; to?: string; subject?: string; editor?: Editor | null }) {
  const ai = useQuery({ queryKey: ["ai"], queryFn: api.aiSettings, staleTime: 60_000 });
  const [open, setOpen] = useState(false);
  const [hint, setHint] = useState("");
  // What the rewrite works on: the draft, or the part of it that was selected when the box opened.
  const [source, setSource] = useState("");
  const [range, setRange] = useState<{ from: number; to: number } | null>(null);
  const isReply = !!threadId;

  const show = () => {
    const sel = editor && !editor.state.selection.empty ? { from: editor.state.selection.from, to: editor.state.selection.to } : null;
    const picked = sel && editor ? editor.state.doc.textBetween(sel.from, sel.to, "\n\n").trim() : "";
    setRange(picked ? sel : null);
    setSource(picked || stripHtml(html));
    setHint("");
    setOpen(true);
  };
  const finish = (before: string, done: string) => {
    setOpen(false);
    toast.success(done, { action: before ? { label: "Undo", onClick: () => onHtml(before) } : undefined });
  };
  const draft = useMutation({
    mutationFn: () => api.aiDraft({ threadId, inboxId, to, subject, hint: hint.trim() || undefined }),
    onSuccess: (r) => { const before = html; onHtml(toHtml(r.text)); if (r.subject) onSubject?.(r.subject); finish(before, "Draft ready. Read it before you send."); },
    onError: (e: Error) => toast.error(e.message),
  });
  const rewrite = useMutation({
    mutationFn: (instruction: string) => api.aiRewrite({ text: source.trim(), instruction: instruction.trim() || undefined, threadId, inboxId }),
    onSuccess: (r) => {
      const before = html;
      const size = editor?.state.doc.content.size ?? 0;
      if (range && editor && range.to <= size) {
        // One paragraph goes in as text so it stays inside the sentence it replaces.
        editor.chain().focus().insertContentAt(range, /\n/.test(r.text.trim()) ? toHtml(r.text) : { type: "text", text: r.text.trim() }).run();
      } else onHtml(toHtml(r.text));
      finish(before, range ? "Selection rewritten. Read it before you send." : "Rewritten. Read it before you send.");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const busy = draft.isPending || rewrite.isPending;
  const hasText = !!source.trim();

  if (!ai.data) return null;
  if (!ai.data.enabled) {
    return <Button asChild variant="ghost" size="sm" className="h-8 shrink-0 px-2 text-muted-foreground" title="Set up AI writing with your own provider key"><Link to="/settings" search={{ tab: "ai" }}><Sparkles size={13} /> AI</Link></Button>;
  }
  return (
    <>
      {/* mousedown is held back so the click does not clear the selection in the editor */}
      <Button type="button" variant="ghost" size="sm" className="h-8 shrink-0 px-2 text-muted-foreground" title="Draft or rewrite with AI" onMouseDown={(e) => e.preventDefault()} onClick={show}><Sparkles size={13} /> AI</Button>
      <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
        <DialogContent className="gap-3 sm:max-w-[640px]">
          <DialogHeader>
            <DialogTitle>Write with AI</DialogTitle>
            <DialogDescription>Sent to {providerName(ai.data.provider)} (<span className="mono">{ai.data.model}</span>) on your account's key.{isReply ? " The conversation is included so the reply fits." : ""}</DialogDescription>
          </DialogHeader>
          {(hasText || !!range) && (
            <div className="space-y-1.5">
              <div className="text-[12px] font-medium text-muted-foreground">{range ? "Selected text. Only this part is replaced." : "Your draft"}</div>
              <Textarea value={source} onChange={(e) => setSource(e.target.value)} rows={6} disabled={busy} maxLength={20000} className="max-h-[40vh] text-[13px]" />
            </div>
          )}
          <Textarea value={hint} onChange={(e) => setHint(e.target.value)} rows={hasText ? 2 : 3} autoFocus disabled={busy} maxLength={2000}
            placeholder={hasText ? "How should it change? (optional)" : isReply ? "What should the reply say? Leave empty to answer the last message." : "What is this email about?"} />
          {hasText && (
            <div className="flex flex-wrap gap-1.5">
              {QUICK.map((q) => <button key={q} type="button" disabled={busy} onClick={() => rewrite.mutate(q)} className="rounded-full border border-border px-2.5 py-1 text-[12px] text-muted-foreground hover:border-foreground/30 hover:text-foreground disabled:opacity-50">{q}</button>)}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {busy && <span className="mr-auto inline-flex items-center gap-1.5 text-[12px] text-muted-foreground"><Loader2 size={12} className="animate-spin" /> Writing…</span>}
            {!range && <Button variant={hasText ? "outline" : "default"} size="sm" onClick={() => draft.mutate()} disabled={busy || (!isReply && (!hint.trim() || !inboxId))} title={hasText ? "Writes a new email from your note and replaces the draft" : undefined}><Sparkles size={13} /> {hasText ? "Start over" : isReply ? "Draft reply" : "Draft email"}</Button>}
            {hasText && <Button size="sm" onClick={() => rewrite.mutate(hint)} disabled={busy}><Sparkles size={13} /> {range ? "Rewrite selection" : "Rewrite"}</Button>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
