import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, Trash2, Copy, KeyRound, AlertTriangle, Bot, Check, Globe, ShieldCheck, Send, Eye } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import type { KeyAccess } from "@/lib/types";
import { relative, num, dateOnly, time } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Page, PageHeader, PageTabs, Section, Loading, Code, EmptyNote, CardList, CardRow } from "@/components/page";
import { Field, Choice, DialogActions, ConfirmDialog } from "@/components/form";
import { Pill } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { API_ORIGIN } from "@/lib/http";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const Route = createFileRoute("/_app/api")({ component: ApiPage });

const ACCESS: Record<KeyAccess, { label: string; description: string; icon: React.ReactNode }> = {
  full: { label: "Full access", description: "Send, read, inbox, contacts, automations, templates.", icon: <ShieldCheck size={14} /> },
  send: { label: "Send only", description: "POST /v1/emails and nothing else. For your app servers.", icon: <Send size={14} /> },
  read: { label: "Read only", description: "Logs, events, contacts and domain status. For dashboards and agents that only look.", icon: <Eye size={14} /> },
};
const TOOLS: [string, string, KeyAccess[]][] = [
  ["emails_send", "Send an email from a verified domain", ["full", "send"]], ["emails_search", "Search the log by recipient, status, tag, date", ["full", "read"]], ["emails_get", "Full timeline of one email", ["full", "read"]],
  ["inbox_threads", "List threads, optionally unread only", ["full", "read"]], ["inbox_read", "Read a thread with all messages", ["full", "read"]], ["inbox_draft", "Save a reply as a draft for a person to send", ["full"]], ["inbox_reply", "Reply as the inbox address", ["full"]],
  ["contacts_search", "Find contacts by email, name, property", ["full", "read"]], ["contacts_upsert", "Create or update a contact and properties", ["full"]],
  ["automations_enroll", "Enroll a contact in an automation", ["full"]], ["automations_stop", "Stop a contact's automation", ["full"]],
  ["templates_upsert", "Create or update a template", ["full"]], ["domains_status", "DNS and verification state", ["full", "read"]], ["account_health", "Quota, sandbox, bounce and complaint rates", ["full", "read"]],
];

function ApiPage() {
  const qc = useQueryClient();
  const keys = useQuery({ queryKey: ["apiKeys"], queryFn: api.apiKeys });
  const domains = useQuery({ queryKey: ["domains"], queryFn: api.domains });
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"keys" | "mcp" | "requests">("keys");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", access: "send" as KeyAccess, domainId: "all", expires: "never" });
  const [errorsOnly, setErrorsOnly] = useState(false);
  const requests = useQuery({ queryKey: ["apiRequests", errorsOnly], queryFn: () => api.apiRequests(errorsOnly) });
  const [secret, setSecret] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.createApiKey({ name: form.name, access: form.access, domainId: form.domainId === "all" ? null : form.domainId, expiresAt: form.expires === "never" ? null : new Date(Date.now() + Number(form.expires) * 86_400_000).toISOString() }),
    onSuccess: (r) => { setSecret(r.secret); setForm({ name: "", access: "send", domainId: "all", expires: "never" }); qc.invalidateQueries({ queryKey: ["apiKeys"] }); qc.invalidateQueries({ queryKey: ["checklist"] }); },
  });
  const revoke = useMutation({ mutationFn: (id: string) => api.revokeApiKey(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ["apiKeys"] }); setConfirm(null); toast.success("Key revoked"); } });
  const domainName = (id: string | null) => (id ? domains.data?.find((d) => d.id === id)?.name ?? id : "All domains");
  const [mcpKey, setMcpKey] = useState<string | null>(null);
  const key = keys.data?.find((k) => k.id === mcpKey) ?? keys.data?.find((k) => k.name.includes("MCP")) ?? keys.data?.[0];
  const url = `${API_ORIGIN}/mcp`;
  const oauthCfg = JSON.stringify({ mcpServers: { openses: { url } } }, null, 2);
  const keyCfg = JSON.stringify({ mcpServers: { openses: { url, headers: { Authorization: `Bearer ${key?.prefix ?? "os_live_"}…` } } } }, null, 2);

  return (
    <Page wide>
      <PageHeader title="API & MCP" description="Bearer keys for the REST API, the SDKs and the MCP server. Full, send-only or read-only, optionally limited to one domain, hashed at rest, shown once." actions={<Button onClick={() => { setSecret(null); setOpen(true); }}><Plus size={14} /> Create key</Button>} />

      <PageTabs className="mb-4" value={tab} onChange={setTab} tabs={[{ id: "keys", label: "API keys", count: keys.data?.length ?? null }, { id: "mcp", label: "MCP server" }, { id: "requests", label: "Failed requests", count: requests.data?.length ?? null }]} />
      {tab === "keys" && <Section title="API keys" description={`${keys.data?.length ?? 0} keys · rate limit 50 requests per second per key`}>
        {!keys.data ? <Loading rows={3} /> : (
          <CardList inset>
            {keys.data.map((k) => (
              <CardRow key={k.id} inset
                leading={<div className="flex h-8 w-8 items-center justify-center rounded-lg bg-canvas text-muted-foreground"><KeyRound size={14} /></div>}
                title={k.name}
                badges={<>
                  <Pill tone={k.access === "full" ? "violet" : k.access === "send" ? "brand" : "neutral"}>{ACCESS[k.access].label}</Pill>
                  {k.domainId && <Pill><Globe size={11} /> {domainName(k.domainId)}</Pill>}
                </>}
                subtitle={<><span className="font-code text-[12px]">{k.prefix}…</span>{!k.domainId && " · All domains"}{k.expiresAt && ` · expires ${dateOnly(k.expiresAt)}`}</>}
                stats={[
                  { label: "Requests 30d", value: num(k.requests30d) },
                  { label: "Last used", value: k.lastUsedAt ? relative(k.lastUsedAt) : "never", tone: "muted" },
                  { label: "Created", value: dateOnly(k.createdAt), tone: "muted" },
                ]}
                trailing={<Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-rose" aria-label="Revoke key" onClick={() => setConfirm(k.id)}><Trash2 size={13} /></Button>}
              />
            ))}
          </CardList>
        )}
        <div className="border-t border-border px-5 py-3 text-[12.5px] text-muted-foreground"><KeyRound size={12} className="mr-1.5 inline" />Use it as <span className="font-code">Authorization: Bearer os_live_…</span>. Keys start with <span className="font-code">os_live_</span> in production.</div>
      </Section>}

      {tab === "requests" && <Section title="Failed requests" description="Successful calls are counted per key; the last failed calls are kept here so an integration that gets a 4xx can be debugged." actions={<button onClick={() => setErrorsOnly((v) => !v)} className={cn("rounded-md border px-2.5 py-1 text-[12px]", errorsOnly ? "border-rose bg-rose-soft text-rose" : "border-border text-muted-foreground hover:text-foreground")}>Errors only</button>}>
        {!requests.data ? <Loading rows={3} /> : requests.data.length === 0 ? <EmptyNote mood="happy" title="No failed requests" hint="Every API call has gone through." /> : (
          <CardList inset>
            {requests.data.map((r) => (
              <CardRow key={r.id} inset
                title={<span className="font-code text-[12.5px]"><span className="text-muted-foreground">{r.method}</span> {r.path}</span>}
                badges={<Pill tone={r.status < 300 ? "brand" : r.status === 429 ? "amber" : "rose"}>{r.status}</Pill>}
                subtitle={r.error ? <span className="text-rose">{r.error}</span> : undefined}
                stats={[
                  { label: "Key", value: r.keyName, tone: "muted" },
                  { label: "Duration", value: `${r.durationMs} ms`, tone: "muted" },
                  { label: "Time", value: time(r.at), tone: "muted" },
                ]}
              />
            ))}
          </CardList>
        )}
      </Section>}

      {tab === "mcp" && <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <Section title="MCP server" description="Give Claude, Cursor or your own agent an email service with your domains behind it. Streamable HTTP. Clients sign in with OAuth and get their own key, or you give them one of yours.">
          <div className="p-5">
            <div className="mb-4 flex items-center gap-2 rounded-lg border border-border bg-canvas px-3 py-2"><span className="text-[12px] text-muted-foreground">Endpoint</span><code className="font-code min-w-0 flex-1 truncate text-[12.5px]">{url}</code><Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => { navigator.clipboard?.writeText(url); toast.success("Copied"); }}><Copy size={12} /></Button></div>
            <Tabs defaultValue="claude">
              <TabsList className="h-8 max-w-full justify-start overflow-x-auto [scrollbar-width:none]">{[["claude", "Claude"], ["cursor", "Cursor"], ["code", "Claude Code"], ["key", "With a key"]].map(([v, l]) => <TabsTrigger key={v} value={v} className="text-[12.5px]">{l}</TabsTrigger>)}</TabsList>
              <TabsContent value="claude" className="mt-3"><p className="text-[12.5px] text-muted-foreground">Settings → Connectors → Add custom connector, paste the endpoint and connect. Claude opens a page here where you choose what it may do.</p></TabsContent>
              <TabsContent value="cursor" className="mt-3"><Code>{oauthCfg}</Code><p className="mt-2 text-[12px] text-muted-foreground">Save as <span className="font-code">.cursor/mcp.json</span> in your project. Cursor asks you to sign in the first time.</p></TabsContent>
              <TabsContent value="code" className="mt-3"><Code>{`claude mcp add openses ${url} --transport http`}</Code><p className="mt-2 text-[12px] text-muted-foreground">Then run <span className="font-code">/mcp</span> in Claude Code and sign in.</p></TabsContent>
              <TabsContent value="key" className="mt-3">
                <div className="mb-3 flex items-center gap-2 text-[12.5px]">
                  <span className="text-muted-foreground">Key to use</span>
                  <Select value={key?.id ?? ""} onValueChange={setMcpKey}><SelectTrigger className="h-8 w-[220px]"><SelectValue /></SelectTrigger><SelectContent>{keys.data?.map((k) => <SelectItem key={k.id} value={k.id}>{k.name} <span className="font-code text-muted-foreground">{k.prefix}…</span></SelectItem>)}</SelectContent></Select>
                  {key?.domainId && <span className="text-muted-foreground">limited to {domainName(key.domainId)}</span>}
                </div>
                <Code>{keyCfg}</Code>
                <p className="mt-2 text-[12px] text-muted-foreground">For clients without OAuth: send the key as a bearer header, or, where only a URL can be entered, as <span className="font-code">{url}?token={key?.prefix ?? "os_live_"}…</span> A URL with a key in it is a secret; do not share it.</p>
              </TabsContent>
            </Tabs>
            <div className="mt-4 rounded-lg bg-canvas p-3.5 text-[12.5px] text-muted-foreground">
              <div className="mb-1 flex items-center gap-2 font-medium text-foreground"><Bot size={13} /> Try it</div>
              "Reply to the unread support threads about login problems, and enroll anyone who mentions enterprise in the Trial ending automation."
            </div>
          </div>
        </Section>
        <Section title="Tools" description={key ? `With key ${key.name}` : undefined}>
          <CardList inset>
            {TOOLS.map(([n, d, s]) => (
              <CardRow key={n} inset
                title={<span className="font-code">{n}</span>}
                subtitle={d}
                trailing={key && s.includes(key.access) ? <span className="inline-flex items-center gap-1 text-[12px] text-brand"><Check size={12} /> on</span> : <span className="max-w-[160px] text-right text-[11px] text-muted-foreground">needs {s.map((a) => ACCESS[a].label.toLowerCase()).join(" or ")}</span>}
              />
            ))}
          </CardList>
        </Section>
      </div>}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[620px]">
          {secret ? (
            <>
              <DialogHeader><DialogTitle>Copy your key</DialogTitle><DialogDescription>This is the only time it is shown. Store it in your secrets manager.</DialogDescription></DialogHeader>
              <div className="flex items-center gap-2 rounded-lg border border-border bg-canvas p-3"><code className="font-code min-w-0 flex-1 truncate text-[12px]">{secret}</code><Button size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(secret); toast.success("Copied"); }}><Copy size={12} /> Copy</Button></div>
              <div className="flex items-start gap-2 text-[12px] text-amber"><AlertTriangle size={13} className="mt-0.5 shrink-0" /> Anyone with this key can act within its scopes and domains.</div>
              <div className="flex justify-end"><Button onClick={() => setOpen(false)}>Done</Button></div>
            </>
          ) : (
            <>
              <DialogHeader><DialogTitle>Create API key</DialogTitle><DialogDescription>Pick the smallest access the integration needs.</DialogDescription></DialogHeader>
              <div className="space-y-4">
                <Field label="Name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Production, CI, Claude…" className="h-9" autoFocus /></Field>
                <Field label="Access"><Choice cols={3} value={form.access} onChange={(v) => setForm({ ...form, access: v })} options={(Object.keys(ACCESS) as KeyAccess[]).map((a) => ({ id: a, title: ACCESS[a].label, description: ACCESS[a].description, icon: ACCESS[a].icon }))} /></Field>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Domains">
                    <Select value={form.domainId} onValueChange={(v) => setForm({ ...form, domainId: v })}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All domains</SelectItem>{domains.data?.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent></Select>
                  </Field>
                  <Field label="Expires">
                    <Select value={form.expires} onValueChange={(v) => setForm({ ...form, expires: v })}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="never">Never</SelectItem><SelectItem value="30">In 30 days</SelectItem><SelectItem value="90">In 90 days</SelectItem><SelectItem value="365">In 1 year</SelectItem></SelectContent></Select>
                  </Field>
                </div>
              </div>
              <DialogActions onCancel={() => setOpen(false)} onSubmit={() => create.mutate()} label="Create" busy={create.isPending} disabled={!form.name} />
            </>
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={!!confirm} onOpenChange={(v) => !v && setConfirm(null)} title="Revoke this key?" description="Requests with it fail immediately. Anything using it, including MCP clients, stops working." label="Revoke" onConfirm={() => confirm && revoke.mutate(confirm)} busy={revoke.isPending} />
    </Page>
  );
}
