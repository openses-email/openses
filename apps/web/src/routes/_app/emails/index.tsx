import { createFileRoute, useNavigate, useSearch } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Search, Send, Code2, X, Clock } from "lucide-react";
import { toast } from "sonner";
import { api, type EmailFilter, type SendInput } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import type { EmailStatus } from "@/lib/types";
import { relative, num } from "@/lib/format";
import { Page, PageHeader, Loading, Empty, Code, CardList, CardRow } from "@/components/page";
import { DefaultAvatar } from "@/components/avatar";
import { Pager } from "@/components/pager";
import { StatusBadge, STATUS_META, TagChip } from "@/components/status";
import { Field, DialogActions } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RichTextEditor } from "@/components/editor";
import { AttachmentPicker, AttachmentChips, stripHtml, MAX_TOTAL } from "@/components/attachments";
import type { Attachment } from "@/lib/types";
import { API_ORIGIN } from "@/lib/http";
import { cn } from "@/lib/utils";

export type EmailSearch = { q?: string; status?: EmailStatus | "all"; tag?: string; from?: string; days?: number; page?: number; compose?: boolean; type?: string };
export const Route = createFileRoute("/_app/emails/")({
  validateSearch: (s: Record<string, unknown>): EmailSearch => emailSearch(s),
  component: () => <EmailsPage />,
});

export const emailSearch = (s: Record<string, unknown>): EmailSearch => ({
    q: typeof s.q === "string" && s.q ? s.q : undefined,
    status: (s.status as EmailSearch["status"]) || undefined,
    tag: typeof s.tag === "string" && s.tag ? s.tag : undefined,
    from: typeof s.from === "string" && s.from ? s.from : undefined,
    days: s.days === 7 || s.days === 30 || s.days === 90 ? s.days : undefined,
    page: typeof s.page === "number" ? s.page : undefined,
    compose: s.compose === true ? true : undefined,
    type: typeof s.type === "string" && s.type ? s.type : undefined,
  });

const SOURCE_LABEL: Record<string, string> = { api: "API", dashboard: "Dashboard", sequence: "Automation", broadcast: "Campaign", inbox: "Inbox" };

/** Activity lists every email; with `transactional`, only what apps send through the API or SMTP, plus one-off sends. */
export function EmailsPage({ transactional, typeKey }: { transactional?: boolean; typeKey?: string }) {
  const search = useSearch({ strict: false }) as EmailSearch;
  const navigate = useNavigate();
  const { id: domainId, domain } = useDomain();
  // Transactional: what your app sends through the API or SMTP (codes, receipts, resets), plus one-off sends from here.
  const filter: EmailFilter = { q: search.q, status: search.status ?? "all", tag: search.tag, from: search.from, days: search.days, source: transactional ? "api,dashboard" : undefined, type: transactional ? search.type : undefined, page: search.page ?? 1 };
  const q = useQuery({ queryKey: ["emails", domainId, filter], queryFn: () => api.emails(domainId, filter), placeholderData: (p) => p, enabled: !!domainId });
  const tags = useQuery({ queryKey: ["emailTags", domainId], queryFn: () => api.emailTags(domainId), enabled: !!domainId });
  const types = useQuery({ queryKey: ["emailTypes", domainId], queryFn: () => api.emailTypes(domainId), enabled: !!domainId && !!typeKey });
  const typeName = typeKey ? types.data?.find((t) => t.key === typeKey)?.name ?? "Transactional" : null;
  const froms = useQuery({ queryKey: ["fromAddresses", domainId], queryFn: () => api.fromAddresses(domainId), enabled: !!domainId });
  const set = (patch: Partial<EmailSearch>) => navigate({ to: ".", search: (s: EmailSearch) => ({ ...s, page: undefined, ...patch }) });
  const d = q.data;
  const filtered = !!(search.q || search.status || search.tag || search.from || search.days);

  return (
    <Page wide>
      <PageHeader title={typeName ?? (transactional ? "Transactional" : "Activity")} description={transactional ? <>Emails your app sends from <span className="mono text-foreground">{domain?.name}</span> through the API or SMTP: verification codes, receipts, password resets. Each has its full event timeline.</> : <>Every email sent from <span className="mono text-foreground">{domain?.name}</span> through your SES, with its full event timeline.</>} actions={<Button onClick={() => set({ compose: true })}><Send size={14} /> Send an email</Button>} />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-[280px]">
          <Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
          <Input key={search.q ?? ""} defaultValue={search.q ?? ""} placeholder="Search recipient, subject, id…" className="h-9 pl-9" onKeyDown={(e) => { if (e.key === "Enter") set({ q: (e.target as HTMLInputElement).value || undefined }); }} />
        </div>
        <Select value={search.status ?? "all"} onValueChange={(v) => set({ status: v === "all" ? undefined : (v as EmailStatus) })}>
          <SelectTrigger className="h-9 w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {(Object.keys(STATUS_META) as EmailStatus[]).map((s) => <SelectItem key={s} value={s}>{STATUS_META[s].label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={search.from ?? "all"} onValueChange={(v) => set({ from: v === "all" ? undefined : v })}>
          <SelectTrigger className="h-9 w-[190px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All senders</SelectItem>
            {froms.data?.map((f) => <SelectItem key={f} value={f}>{f}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={search.tag ?? "all"} onValueChange={(v) => set({ tag: v === "all" ? undefined : v })}>
          <SelectTrigger className="h-9 w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All tags</SelectItem>
            {tags.data?.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={String(search.days ?? "all")} onValueChange={(v) => set({ days: v === "all" ? undefined : (Number(v) as 7 | 30 | 90) })}>
          <SelectTrigger className="h-9 w-[130px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All time</SelectItem>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
          </SelectContent>
        </Select>
        {filtered && <Button variant="ghost" size="sm" className="h-9 text-muted-foreground" onClick={() => navigate({ to: ".", search: {} })}><X size={13} /> Clear</Button>}
        {d && <span className="ml-auto text-[12.5px] text-muted-foreground">{num(d.total)} emails</span>}
      </div>

      <div className="frame overflow-hidden has-[>ul]:overflow-visible has-[>ul]:rounded-none has-[>ul]:border-0 has-[>ul]:bg-transparent has-[>ul]:shadow-none">
        {!d ? <Loading /> : d.rows.length === 0 ? (
          <Empty icon={<Send size={16} />} mood={filtered ? "curious" : "sleeping"} title={filtered ? "No emails match" : "No emails yet"} description={filtered ? "Try another filter." : "Send your first email from here or with the API."} action={!filtered ? <Button onClick={() => set({ compose: true })}><Send size={14} /> Send an email</Button> : undefined} />
        ) : (
          <CardList>
            {d.rows.map((e) => (
              <CardRow
                key={e.id}
                onClick={() => navigate({ to: "/emails/$id", params: { id: e.id } })}
                leading={<DefaultAvatar seed={e.to.toLowerCase()} className="h-8 w-8 bg-muted" />}
                title={e.subject || <span className="text-muted-foreground">(no subject)</span>}
                badges={<StatusBadge status={e.status} />}
                subtitle={<>To <span className="text-foreground/80">{e.to}</span> · from {e.from}</>}
                stats={[
                  { label: "Tag", value: e.tag ? <TagChip tag={e.tag} className="max-w-[110px]" /> : <span>—</span>, tone: e.tag ? undefined : "muted" },
                  { label: "Source", value: SOURCE_LABEL[e.source] ?? e.source, tone: "muted" as const },
                  { label: e.status === "scheduled" && e.scheduledFor ? "Sends" : "Sent", value: e.status === "scheduled" && e.scheduledFor ? relative(e.scheduledFor) : relative(e.createdAt), tone: "muted" as const },
                ]}
              />
            ))}
          </CardList>
        )}
        {d && <Pager page={d.page} total={d.total} pageSize={d.pageSize} onPage={(page) => navigate({ to: ".", search: (s: EmailSearch) => ({ ...s, page: page > 1 ? page : undefined }) })} />}
      </div>

      <ComposeDialog open={!!search.compose} onClose={() => set({ compose: undefined })} />
    </Page>
  );
}

const CUSTOM = "__custom__";
const NONE = "__none__";
const VARS = ["first_name", "last_name", "email", "company"];

function ComposeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { id: domainId, domain } = useDomain();
  const qc = useQueryClient();
  const navigate = useNavigate({ from: "/emails/" });
  const groups = useQuery({ queryKey: ["senderGroups", domainId], queryFn: () => api.senderGroups(domainId), enabled: open && !!domainId });
  const inboxes = useQuery({ queryKey: ["inboxes", domainId], queryFn: () => api.inboxes(domainId), enabled: open && !!domainId });
  const templates = useQuery({ queryKey: ["templates", domainId], queryFn: () => api.templates(domainId), enabled: open && !!domainId });
  const [from, setFrom] = useState("");
  const [customFrom, setCustomFrom] = useState("");
  const [replyTo, setReplyTo] = useState("");
  const [to, setTo] = useState("");
  const [ccOpen, setCcOpen] = useState(false);
  const [cc, setCc] = useState("");
  const [bcc, setBcc] = useState("");
  const [subject, setSubject] = useState("");
  const [html, setHtml] = useState("");
  const [tplOrig, setTplOrig] = useState<{ subject: string; html: string } | null>(null);
  const [templateId, setTemplateId] = useState<string>("");
  const [vars, setVars] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Attachment[]>([]);
  const [tag, setTag] = useState("");
  const [later, setLater] = useState(false);
  const [sendAt, setSendAt] = useState("");

  // Sender options: every inbox address (main + aliases), other addresses seen on the domain, then custom.
  const options = useMemo(() => {
    const g = groups.data;
    if (!g) return [] as { value: string; label: string; replyTo: string | null }[];
    const out: { value: string; label: string; replyTo: string | null }[] = [];
    for (const i of g.inboxes) {
      const ibx = inboxes.data?.find((x) => x.id === i.id);
      const rt = ibx?.replyTo ?? i.main;
      out.push({ value: i.main, label: `${i.name} <${i.main}>`, replyTo: rt });
      for (const a of i.aliases) out.push({ value: a.address, label: `${i.name} <${a.address}>`, replyTo: rt });
    }
    for (const a of g.other) out.push({ value: a, label: a, replyTo: null });
    return out;
  }, [groups.data, inboxes.data]);
  useEffect(() => { if (open && !from && options.length) { setFrom(options[0].value); setReplyTo(options[0].replyTo ?? ""); } }, [open, options, from]);
  const pickFrom = (v: string) => { setFrom(v); const o = options.find((x) => x.value === v); if (o) setReplyTo(o.replyTo ?? ""); };
  const fromAddress = from === CUSTOM ? customFrom.trim() : from;

  const tpl = templates.data?.find((t) => t.id === templateId);
  const pickTemplate = (id: string) => {
    if (id === NONE) { setTemplateId(""); setVars({}); setTplOrig(null); return; }
    const t = templates.data?.find((x) => x.id === id);
    setTemplateId(id);
    if (t) { setSubject(t.subject); setHtml(t.html); setTplOrig({ subject: t.subject, html: t.html }); setVars(Object.fromEntries(t.variables.map((v) => [v, ""]))); }
  };
  const finalHtml = useMemo(() => Object.entries(vars).reduce((h, [k, v]) => (v ? h.replace(new RegExp(`{{\\s*${k}\\s*}}`, "g"), v) : h), html), [html, vars]);
  const finalSubject = useMemo(() => Object.entries(vars).reduce((h, [k, v]) => (v ? h.replace(new RegExp(`{{\\s*${k}\\s*}}`, "g"), v) : h), subject), [subject, vars]);
  const bodyEmpty = !stripHtml(html).trim();
  const totalSize = files.reduce((a, f) => a + f.size, 0);

  const payload: SendInput = {
    from: domain ? `${domain.fromName} <${fromAddress}>` : fromAddress, to: to.trim(), cc: cc.trim() || undefined, bcc: bcc.trim() || undefined, replyTo: replyTo.trim() || undefined,
    ...(templateId && tplOrig && subject === tplOrig.subject && html === tplOrig.html
      ? { subject: "" } // unedited template: the server renders it, fallbacks included
      : { subject: finalSubject, html: finalHtml, text: stripHtml(finalHtml) }),
    templateId: templateId || null, variables: templateId ? Object.fromEntries(Object.entries(vars).filter(([, v]) => v)) : undefined,
    tag: tag.trim() || undefined, sendAt: later && sendAt ? new Date(sendAt).toISOString() : undefined, attachments: files,
  };
  const valid = !!fromAddress.includes("@") && to.includes("@") && !!subject.trim() && !bodyEmpty && (!later || !!sendAt) && totalSize <= MAX_TOTAL;
  const reset = () => { setTo(""); setSubject(""); setHtml(""); setTag(""); setCc(""); setBcc(""); setCcOpen(false); setLater(false); setSendAt(""); setTemplateId(""); setVars({}); setFiles([]); };
  const send = useMutation({
    mutationFn: () => api.send(domainId, payload),
    onSuccess: (e) => {
      onClose(); reset();
      qc.invalidateQueries({ queryKey: ["emails"] }); qc.invalidateQueries({ queryKey: ["checklist"] }); qc.invalidateQueries({ queryKey: ["emailTags"] });
      toast.success(e.status === "scheduled" ? "Email scheduled" : "Email sent through SES", { description: e.id, action: { label: "Open", onClick: () => navigate({ to: "/emails/$id", params: { id: e.id } }) } });
    },
  });

  const curlBody: Record<string, unknown> = { from: payload.from, to: payload.to || "jane@example.com" };
  if (payload.cc) curlBody.cc = payload.cc;
  if (payload.bcc) curlBody.bcc = payload.bcc;
  if (payload.replyTo) curlBody.reply_to = payload.replyTo;
  curlBody.subject = payload.subject || "Welcome";
  curlBody.html = finalHtml || "<p>Hi Jane</p>";
  if (files.length) curlBody.attachments = files.map((f) => ({ filename: f.filename, content_type: f.contentType, content: "<base64>" }));
  if (payload.tag) curlBody.tags = { tag: payload.tag };
  if (payload.sendAt) curlBody.send_at = payload.sendAt;

  const row = "flex items-center gap-3 border-b border-border py-1.5";
  const lbl = "w-16 shrink-0 text-[12.5px] text-muted-foreground";
  const bare = "h-8 min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-muted-foreground/60";

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="gap-3 sm:max-w-[760px]">
        <DialogHeader>
          <DialogTitle>New email</DialogTitle>
          <DialogDescription>Through your SES from <span className="mono">{domain?.name}</span>{domain && <> and its aliases</>}. The same call as the API.</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="form">
          <TabsList className="h-8">
            <TabsTrigger value="form" className="text-[12.5px]">Compose</TabsTrigger>
            <TabsTrigger value="curl" className="text-[12.5px]"><Code2 size={12} /> cURL</TabsTrigger>
          </TabsList>
          <TabsContent value="form" className="mt-3">
            <div className="rounded-lg border border-border bg-white px-4 pt-1">
              <div className={row}>
                <span className={lbl}>From</span>
                <Select value={from} onValueChange={pickFrom}>
                  <SelectTrigger className="h-8 flex-1 border-0 bg-transparent px-0 shadow-none focus:ring-0"><SelectValue placeholder="Pick an address" /></SelectTrigger>
                  <SelectContent>
                    {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                    <SelectItem value={CUSTOM}>Custom address…</SelectItem>
                  </SelectContent>
                </Select>
                {from === CUSTOM && <input value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} placeholder={`anything@${domain?.name ?? ""}`} className={cn(bare, "mono text-[12.5px]")} autoFocus />}
              </div>
              <div className={row}>
                <span className={lbl}>Reply-To</span>
                <input value={replyTo} onChange={(e) => setReplyTo(e.target.value)} placeholder={fromAddress || "same as from"} className={cn(bare, "mono text-[12.5px]")} />
              </div>
              <div className={row}>
                <span className={lbl}>To</span>
                <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="jane@example.com, devon@example.com" className={bare} autoFocus />
                {!ccOpen && <button type="button" className="shrink-0 text-[12px] text-muted-foreground hover:text-foreground" onClick={() => setCcOpen(true)}>Cc Bcc</button>}
              </div>
              {ccOpen && (
                <>
                  <div className={row}><span className={lbl}>Cc</span><input value={cc} onChange={(e) => setCc(e.target.value)} className={bare} /></div>
                  <div className={row}><span className={lbl}>Bcc</span><input value={bcc} onChange={(e) => setBcc(e.target.value)} className={bare} /></div>
                </>
              )}
              <div className={cn(row, "border-b-0")}>
                <span className={lbl}>Subject</span>
                <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className={cn(bare, "font-medium")} />
                <Select value={templateId || NONE} onValueChange={pickTemplate}>
                  <SelectTrigger className="h-7 w-auto shrink-0 gap-1 border-0 bg-muted/60 px-2 text-[12px] text-muted-foreground shadow-none focus:ring-0"><SelectValue placeholder="Insert template" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>No template</SelectItem>
                    {templates.data?.map((t) => <SelectItem key={t.id} value={t.id}>{t.name} <span className="text-muted-foreground">· {t.subject}</span></SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {tpl && tpl.variables.length > 0 && (
              <div className="mt-2 grid gap-2 rounded-lg border border-border bg-canvas p-3 sm:grid-cols-3">
                {tpl.variables.map((v) => <Field key={v} label={<span className="mono">{`{{${v}}}`}</span>}><Input value={vars[v] ?? ""} onChange={(e) => setVars({ ...vars, [v]: e.target.value })} className="h-8 bg-white" /></Field>)}
              </div>
            )}
            <div className="mt-2">
              <RichTextEditor value={html} onChange={setHtml} minHeight={240} variables={VARS} />
            </div>
            <AttachmentChips value={files} onRemove={(i) => setFiles(files.filter((_, j) => j !== i))} className="mt-2" />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <AttachmentPicker value={files} onChange={setFiles} />
              <input value={tag} onChange={(e) => setTag(e.target.value)} placeholder="tag" className="mono h-8 w-28 rounded-md border border-input bg-white px-2 text-[12px] outline-none focus:ring-2 focus:ring-ring/40" title="Groups emails in the log and in webhooks" />
              <button type="button" onClick={() => setLater(!later)} className={cn("inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px] text-foreground/70 hover:bg-muted hover:text-foreground", later && "bg-muted text-foreground")} title="Send later"><Clock size={14} />{later ? "" : "Send later"}</button>
              {later && <Input type="datetime-local" value={sendAt} onChange={(e) => setSendAt(e.target.value)} className="h-8 w-[200px] text-[12.5px]" />}
              <span className="ml-auto text-[11.5px] text-muted-foreground">Attachments go to your S3 bucket · 10 MB per email</span>
            </div>
            <div className="mt-3 flex justify-end gap-2 border-t border-border pt-3">
              <DialogActions onCancel={onClose} onSubmit={() => send.mutate()} label={later ? "Schedule" : "Send"} busy={send.isPending} disabled={!valid} />
            </div>
          </TabsContent>
          <TabsContent value="curl" className="mt-3">
            <Code>{`curl -X POST ${API_ORIGIN}/v1/emails \\
  -H "Authorization: Bearer os_live_…" \\
  -H "Idempotency-Key: ${(payload.tag || "email") + "-" + (to.split("@")[0] || "u_42")}" \\
  -d '${JSON.stringify(curlBody, null, 2).replace(/\n/g, "\n  ")}'`}</Code>
            <p className="mt-3 text-[12.5px] text-muted-foreground">Create a key under API &amp; MCP. Attachments are base64 in the body (10 MB per email). SDKs for Node, Python and Go use the same shape.</p>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
