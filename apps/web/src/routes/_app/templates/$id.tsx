import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Loader2, Send, Trash2, Braces, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { api, myEmail } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { relative } from "@/lib/format";
import { Page, Section, Loading, Code } from "@/components/page";
import { Field, ConfirmDialog, DialogActions } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RichTextEditor } from "@/components/editor";
import { EmailPreview } from "@/components/email-preview";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
const HtmlEditor = lazy(() => import("@/components/html-editor"));
import { stripHtml } from "@/components/attachments";

export const Route = createFileRoute("/_app/templates/$id")({ component: TemplateEditor });

/** `{{name}}` or `{{name|fallback}}`; the fallback is used when the value is empty. */
const VAR_RE = /{{\s*([a-zA-Z0-9_.]+)\s*(?:\|([^{}]*))?}}/g;
const sampleFor = (v: string) => v === "first_name" ? "Jane" : v === "name" ? "Jane Cooper" : v === "email" ? "jane@example.com" : v === "company" ? "Northwind" : /url|link/.test(v) ? "https://acme.com/…" : v === "amount" ? "$19.00" : v === "month" ? "October" : v === "days" ? "3" : "…";
const substitute = (s: string, vars: Record<string, string>) => s.replace(VAR_RE, (m, k: string, fallback?: string) => vars[k] || (fallback !== undefined ? fallback.trim() : vars[k] ?? m));
const isFullDocument = (html: string) => /^\s*<!doctype|^\s*<html/i.test(html);
const SUGGESTED = ["first_name", "last_name", "email", "company_name", "unsubscribe_link"];

function TemplateEditor() {
  const { id } = Route.useParams();
  const isNew = id === "new";
  const { id: domainId } = useDomain();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["template", id], queryFn: () => api.template(id), enabled: !isNew });
  const [f, setF] = useState({ name: "", subject: "", html: "" });
  const [mode, setMode] = useState<"visual" | "preview" | "html">("visual");
  const [loaded, setLoaded] = useState(isNew);
  useEffect(() => { if (q.data && !loaded) { setF({ name: q.data.name, subject: q.data.subject, html: q.data.html }); setMode(isFullDocument(q.data.html) ? "preview" : "visual"); setLoaded(true); } }, [q.data, loaded]);
  useEffect(() => { setLoaded(isNew); if (isNew) { setF({ name: "", subject: "", html: "" }); setMode("visual"); } }, [id, isNew]);
  const fullDoc = isFullDocument(f.html);
  const text = useMemo(() => stripHtml(f.html), [f.html]);
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [test, setTest] = useState(false);
  const [to, setTo] = useState(myEmail);
  const [from, setFrom] = useState("");
  const froms = useQuery({ queryKey: ["from-addresses", domainId], queryFn: () => api.fromAddresses(domainId), enabled: test });
  useEffect(() => { if (!from && froms.data?.length) setFrom(froms.data[0]!); }, [froms.data, from]);
  const [del, setDel] = useState(false);
  const variables = useMemo(() => Array.from(new Set([...`${f.subject} ${f.html}`.matchAll(VAR_RE)].map((m) => m[1]))), [f]);
  const editorVars = useMemo(() => Array.from(new Set([...variables, ...SUGGESTED])), [variables]);
  const vars = useMemo(() => Object.fromEntries(variables.map((v) => [v, samples[v] ?? sampleFor(v)])), [variables, samples]);
  const save = useMutation({
    mutationFn: () => api.saveTemplate(domainId, { id: isNew ? undefined : id, ...f, text }),
    onSuccess: (t) => { qc.invalidateQueries({ queryKey: ["templates"] }); qc.invalidateQueries({ queryKey: ["template", t.id] }); toast.success(isNew ? "Template created" : "Template saved"); if (isNew) navigate({ to: "/templates/$id", params: { id: t.id } }); },
  });
  const sendTest = useMutation({
    mutationFn: () => api.testTemplate(domainId, { from: from || undefined, to: to.trim(), subject: f.subject, html: f.html, text, variables: vars }),
    onSuccess: () => { setTest(false); toast.success(`Test sent to ${to.trim()}`); },
  });
  const remove = useMutation({ mutationFn: () => api.removeTemplate(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ["templates"] }); toast.success("Template deleted"); navigate({ to: "/templates" }); } });
  if (!isNew && !q.data) return <Page><Loading /></Page>;
  const valid = /^[a-z0-9][a-z0-9-_.]*$/i.test(f.name) && f.subject.trim() && text.trim();

  return (
    <Page wide>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-4 h-8 text-muted-foreground"><Link to="/templates"><ArrowLeft size={14} /> Templates</Link></Button>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.02em]">{isNew ? "New template" : q.data?.name}</h1>
          <p className="mt-1 text-[13.5px] text-muted-foreground">{isNew ? "Subject and body. Anything in double braces becomes a variable; the text part is generated." : `Updated ${relative(q.data!.updatedAt)} · ${q.data!.variables.length} variables`}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setTest(true)} disabled={!valid}><Send size={13} /> Send test</Button>
          {!isNew && <Button variant="ghost" size="sm" className="text-rose hover:text-rose" onClick={() => setDel(true)}><Trash2 size={13} /></Button>}
          <Button size="sm" onClick={() => save.mutate()} disabled={!valid || save.isPending}>{save.isPending && <Loader2 size={13} className="animate-spin" />} {isNew ? "Create" : "Save"}</Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Section title="Content">
          <div className="space-y-4 p-5">
            <div className="grid gap-3 sm:grid-cols-[220px_1fr]">
              <Field label="Name" hint="Used in the API as the template id."><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value.toLowerCase().replace(/\s+/g, "-") })} placeholder="welcome" className="mono h-9" autoFocus={isNew} /></Field>
              <Field label="Subject"><Input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} placeholder="Welcome to Acme, {{first_name}}" className="h-9" /></Field>
            </div>
            {/* What the email looks like comes first; the code is one tab over for those who want it. */}
            <Tabs value={mode} onValueChange={(v) => setMode(v as typeof mode)}>
              <TabsList className="h-8">
                {!fullDoc && <TabsTrigger value="visual" className="text-[12.5px]">Edit</TabsTrigger>}
                <TabsTrigger value="preview" className="text-[12.5px]">Preview</TabsTrigger>
                <TabsTrigger value="html" className="text-[12.5px]">Code</TabsTrigger>
              </TabsList>
              {!fullDoc && <TabsContent value="visual" className="mt-3"><RichTextEditor value={f.html} onChange={(html) => setF({ ...f, html })} minHeight={320} variables={editorVars} placeholder="Hi {{first_name}}, …" /></TabsContent>}
              <TabsContent value="preview" className="mt-3">
                <div className="overflow-hidden rounded-lg border border-border">
                  <div className="border-b border-border bg-canvas/60 px-4 py-2.5 text-[13px]"><span className="text-muted-foreground">Subject: </span><span className="font-medium">{substitute(f.subject, vars) || "—"}</span></div>
                  <EmailPreview html={f.html ? substitute(f.html, vars) : ""} />
                </div>
                {fullDoc && <p className="mt-2 text-[12px] text-muted-foreground">This template is a full HTML design, so it is changed in Code. The preview fills in the sample values on the right.</p>}
              </TabsContent>
              <TabsContent value="html" className="mt-3"><Suspense fallback={<div className="h-[480px] rounded-md border border-input" />}><HtmlEditor value={f.html} onChange={(html) => setF((cur) => ({ ...cur, html }))} /></Suspense><p className="mt-2 text-[12px] text-muted-foreground">Paste a full HTML document here for designed emails; the Visual tab stays off for those.</p></TabsContent>
            </Tabs>
            <details className="group rounded-lg border border-border">
              <summary className="cursor-pointer list-none px-3 py-2 text-[12.5px] text-muted-foreground hover:text-foreground"><ChevronDown size={12} className="mr-1.5 inline transition-transform group-open:rotate-180" />Plain text version <span className="text-muted-foreground/70">· generated from the body, sent as the text part</span></summary>
              <pre className="mono max-h-[200px] overflow-auto border-t border-border px-3 py-2 text-[12px] leading-relaxed whitespace-pre-wrap text-muted-foreground">{text || "Nothing yet."}</pre>
            </details>
          </div>
        </Section>

        <div className="space-y-4">
          <Section title="Variables" description={variables.length ? "Sample values for the preview and test send." : "None detected yet."}>
            {variables.length > 0 && (
              <div className="space-y-2 p-4">
                {variables.map((v) => (
                  <div key={v} className="flex items-center gap-2">
                    <span className="mono w-[40%] shrink-0 truncate rounded bg-muted px-1.5 py-1 text-[11.5px]"><Braces size={10} className="mr-1 inline" />{v}</span>
                    <Input value={vars[v]} onChange={(e) => setSamples({ ...samples, [v]: e.target.value })} className="h-8 text-[12.5px]" />
                  </div>
                ))}
              </div>
            )}
          </Section>
          <Section title="Use it">
            <div className="p-4"><Code>{`POST /v1/emails
{
  "from": "hi@acme.com",
  "to": "jane@example.com",
  "template": "${f.name || "welcome"}",
  "variables": ${JSON.stringify(vars, null, 4).replace(/\n/g, "\n  ")}
}`}</Code></div>
          </Section>
        </div>
      </div>

      <Dialog open={test} onOpenChange={setTest}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader><DialogTitle>Send a test</DialogTitle><DialogDescription>Rendered with the sample values, sent through your SES.</DialogDescription></DialogHeader>
          <Field label="From">
            <Select value={from} onValueChange={setFrom}>
              <SelectTrigger className="h-9 w-full"><SelectValue placeholder={froms.isLoading ? "Loading…" : "Pick a sender"} /></SelectTrigger>
              <SelectContent>{(froms.data ?? []).map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="To"><Input value={to} onChange={(e) => setTo(e.target.value)} className="h-9" /></Field>
          <DialogActions onCancel={() => setTest(false)} onSubmit={() => sendTest.mutate()} label="Send" busy={sendTest.isPending} disabled={!to.includes("@") || !from} />
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={del} onOpenChange={setDel} title="Delete this template?" description="New sends that reference it will fail. Already sent emails are unaffected." onConfirm={() => remove.mutate()} busy={remove.isPending} />
    </Page>
  );
}
