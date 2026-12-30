import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, Download, Trash2, ShieldCheck, RefreshCw, AlertTriangle, MoreHorizontal, Lock } from "lucide-react";
import { toast } from "sonner";
import { api, type GivenRole } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { Region } from "@/lib/types";
import { ext } from "@/lib/extensions";
import { num, dateOnly, initials, relative } from "@/lib/format";
import { Page, PageHeader, Section, Kv, Loading, CardList, CardRow } from "@/components/page";
import { Field, ConfirmDialog } from "@/components/form";
import { AiSettingsSection } from "@/components/ai";
import { Pill, Dot } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorMessage } from "@/lib/http";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const TABS: [string, string][] = [["general", "General"], ["aws", "AWS"], ["members", "Members"], ["ai", "AI"], ...(ext.settingsTabs ?? []).map((t): [string, string] => [t.id, t.label]), ["audit", "Audit log"]];
type Search = { tab?: string };
export const Route = createFileRoute("/_app/settings")({
  validateSearch: (s: Record<string, unknown>): Search => ({ tab: typeof s.tab === "string" && s.tab !== "general" && TABS.some(([id]) => id === s.tab) ? s.tab : undefined }),
  component: SettingsPage,
});

const TIMEZONES = ["UTC", "Europe/Berlin", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Tokyo", "Asia/Singapore", "Australia/Sydney"];

function SettingsPage() {
  const { tab = "general" } = Route.useSearch();
  const navigate = useNavigate({ from: "/settings" });
  const account = useQuery({ queryKey: ["me"], queryFn: api.me }).data?.account ?? null;
  // An add-on's tab can be for some accounts only.
  const hidden = new Set((ext.settingsTabs ?? []).filter((t) => t.show && !t.show(account)).map((t) => t.id));
  return (
    <Page>
      <PageHeader title="Settings" description="Account-wide. Everything here applies to every domain." />
      <Tabs value={tab} onValueChange={(v) => navigate({ search: { tab: v === "general" ? undefined : v } })} className="mb-5">
        <TabsList className="h-8 max-w-full justify-start overflow-x-auto [scrollbar-width:none]">{TABS.filter(([v]) => !hidden.has(v)).map(([v, l]) => <TabsTrigger key={v} value={v} className="text-[12.5px]">{l}</TabsTrigger>)}</TabsList>
      </Tabs>
      {tab === "general" && <General />}
      {tab === "aws" && <Aws />}
      {tab === "members" && <Members />}
      {tab === "ai" && <AiSettingsSection />}
      {(ext.settingsTabs ?? []).filter((t) => t.id === tab && !hidden.has(t.id)).map(({ id, Component }) => <Component key={id} />)}
      {tab === "audit" && <AuditLog />}
    </Page>
  );
}

function General() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const acc = me.data?.account;
  const [form, setForm] = useState<{ name: string; timezone: string } | null>(null);
  const f = form ?? { name: acc?.name ?? "", timezone: acc?.timezone ?? "UTC" };
  const save = useMutation({ mutationFn: () => api.updateAccount(f), onSuccess: () => { qc.invalidateQueries({ queryKey: ["me"] }); setForm(null); toast.success("Saved"); } });
  const modules = useMutation({ mutationFn: (p: Partial<NonNullable<typeof acc>["modules"]>) => api.setModules(p), onSuccess: () => { qc.invalidateQueries({ queryKey: ["me"] }); qc.invalidateQueries({ queryKey: ["checklist"] }); } });
  const privacy = useMutation({ mutationFn: (p: Partial<NonNullable<typeof acc>["privacy"]>) => api.updateAccount({ privacy: { ...acc!.privacy, ...p } }), onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }) });
  const [del, setDel] = useState(false);
  const [forgetEmail, setForgetEmail] = useState("");
  const exportData = useMutation({ mutationFn: api.exportAccount, onSuccess: () => toast.success("Export downloaded"), onError: (e: Error) => toast.error(e.message) });
  const forget = useMutation({ mutationFn: (email: string) => api.forgetAddress(email), onSuccess: (r) => { setForgetEmail(""); qc.invalidateQueries({ queryKey: ["contacts"] }); toast.success(`Forgotten: ${r.contacts} contact, ${r.emails} emails, ${r.messages} messages, ${r.threads} threads updated.`); }, onError: (e: Error) => toast.error(e.message) });
  const remove = useMutation({ mutationFn: () => api.deleteAccount(acc!.name), onSuccess: () => { window.location.href = "/login"; }, onError: (e: Error) => toast.error(e.message) });
  if (!acc) return <Loading />;
  return (
    <div className="space-y-4">
      <Section title="Account">
        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <Field label="Account name" hint="Shown to members."><Input value={f.name} onChange={(e) => setForm({ ...f, name: e.target.value })} className="h-9" /></Field>
          <Field label="Timezone" hint="Used for schedules, send windows and reports.">
            <Select value={f.timezone} onValueChange={(v) => setForm({ ...f, timezone: v })}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent>{TIMEZONES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent></Select>
          </Field>
        </div>
        <div className="flex justify-end border-t border-border px-5 py-3"><Button size="sm" onClick={() => save.mutate()} disabled={!form || save.isPending}>{save.isPending && <Loader2 size={13} className="animate-spin" />} Save</Button></div>
      </Section>
      <Section title="Features" description="Everything is on. Turn off what you don't use: off hides the pages, and data is kept.">
        <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-3.5"><div><div className="text-[13.5px] font-medium">Transactional email</div><div className="text-[12.5px] text-muted-foreground">API, templates, webhooks, event log. Always on.</div></div><Switch checked disabled /></div>
        {([
          ["inbox", "Inbox", "Receive mail on your domains and reply from the dashboard or the API."],
          ["marketing", "Contacts and campaigns", "Contacts, segments, topics, one-off sends and the unsubscribe page."],
          ["sequences", "Automations", "Several emails per person over days, with sender rotation and sending speed."],
        ] as const).map(([k, t, d]) => (
          <div key={k} className="flex items-center justify-between gap-4 border-b border-border px-5 py-3.5 last:border-0"><div><div className="text-[13.5px] font-medium">{t}</div><div className="text-[12.5px] text-muted-foreground">{d}</div></div><Switch checked={acc.modules[k]} onCheckedChange={(v) => modules.mutate({ [k]: v })} /></div>
        ))}
      </Section>
      <Section title="Privacy defaults" description="Per-domain settings under Domains override these.">
        {([
          ["storeBodies", "Store email bodies", "Off keeps metadata and events only. Inbound bodies always stay in your own S3."],
          ["trackingDefault", "Open and click tracking on new domains", "Adds a pixel and rewrites links through the domain's tracking CNAME."],
          ["listUnsubscribe", "List-Unsubscribe headers", "RFC 8058 one-click unsubscribe on every email that has a contact."],
        ] as const).map(([k, t, d]) => (
          <div key={k} className="flex items-center justify-between gap-4 border-b border-border px-5 py-3.5 last:border-0"><div><div className="text-[13.5px] font-medium">{t}</div><div className="text-[12.5px] text-muted-foreground">{d}</div></div><Switch checked={acc.privacy[k]} onCheckedChange={(v) => privacy.mutate({ [k]: v })} /></div>
        ))}
      </Section>
      <Section title="Retention" description="Email bodies are the bulk of the database. Metadata and the event timeline are kept either way.">
        <div className="flex items-center justify-between gap-4 px-5 py-3.5">
          <div><div className="text-[13.5px] font-medium">Keep email bodies for</div><div className="text-[12.5px] text-muted-foreground">After this, html and text are cleared by the hourly maintenance job.</div></div>
          <Select value={String(acc.privacy.bodyRetentionDays ?? 0)} onValueChange={(v) => privacy.mutate({ bodyRetentionDays: v === "0" ? null : Number(v) })}>
            <SelectTrigger className="h-9 w-[160px]"><SelectValue /></SelectTrigger>
            <SelectContent>{[["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["365", "1 year"], ["0", "Forever"]].map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </Section>
      <Section title="Your data" description="Export everything, erase one person, or delete the account. Your SES identities, topics and buckets are never touched.">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="text-[13px] text-muted-foreground"><span className="font-medium text-foreground">Export</span> downloads every domain, email, contact, thread, template and setting as one JSON file. Owner only.</div>
          <Button variant="outline" size="sm" onClick={() => exportData.mutate()} disabled={exportData.isPending}>{exportData.isPending ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} Export</Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="max-w-[460px] text-[13px] text-muted-foreground"><span className="font-medium text-foreground">Forget an address.</span> For a right-to-erasure request: deletes the contact and replaces the address in past emails and received messages. The suppression list keeps it, so they are never emailed again.</div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); forget.mutate(forgetEmail.trim()); }}>
            <Input type="email" value={forgetEmail} onChange={(e) => setForgetEmail(e.target.value)} placeholder="person@example.com" className="h-9 w-[240px]" required />
            <Button type="submit" variant="outline" size="sm" className="h-9" disabled={forget.isPending || !forgetEmail.includes("@")}>{forget.isPending && <Loader2 size={13} className="animate-spin" />} Forget</Button>
          </form>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div className="text-[13px] text-muted-foreground"><span className="font-medium text-foreground">Delete the account.</span> Removes every domain, contact, automation and member from OpenSES within seconds. Nothing in AWS is changed.</div>
          <Button variant="outline" size="sm" className="text-rose hover:text-rose" onClick={() => setDel(true)}><Trash2 size={13} /> Delete account</Button>
        </div>
      </Section>
      {ext.SettingsGeneral && <ext.SettingsGeneral />}
      <ConfirmDialog open={del} onOpenChange={setDel} title="Delete this account?" description="Removes every domain, contact, automation and member from OpenSES. Nothing in AWS is changed. This cannot be undone." confirmWord={acc.name} label="Delete account" onConfirm={() => remove.mutate()} busy={remove.isPending} />
    </div>
  );
}

function Aws() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["connection"], queryFn: api.connection });
  const sup = useQuery({ queryKey: ["suppressions", "counts"], queryFn: () => api.suppressions() });
  const [reconnect, setReconnect] = useState(false);
  const [busyRegion, setBusyRegion] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["connection"] });
  const fail = (err: unknown) => toast.error(errorMessage(err));
  const test = useMutation({ mutationFn: api.testConnection, onSuccess: (r) => { toast.success(`Credentials work. AWS account ${r.awsAccountId}.`); refresh(); }, onError: fail });
  const toggle = async (r: Region) => {
    setBusyRegion(r.id);
    try {
      if (r.enabled) { await api.disableRegion(r.id); toast("Region disabled. Configuration set and topic removed."); }
      else { await api.enableRegion(r.id); toast.success(`${r.id} enabled`); }
      refresh();
    } catch (err) { fail(err); } finally { setBusyRegion(null); }
  };
  // Sets the region up again where it is: SES then delivers its events to this instance's current address.
  const reconnectEvents = async (r: Region) => {
    setBusyRegion(r.id);
    try { await api.enableRegion(r.id); toast.success(`${r.id}: events now go to this address`); refresh(); } catch (err) { fail(err); } finally { setBusyRegion(null); }
  };
  const requestProd = async (region: string) => { try { await api.requestProduction(region); toast.success("Request submitted. AWS usually answers within 24 to 48 hours."); } catch (err) { fail(err); } };
  if (!q.data) return <Loading />;
  const c = q.data.connection;
  const enabled = q.data.regions.filter((r) => r.enabled);
  const others = q.data.regions.filter((r) => !r.enabled);
  const methodLabel = { role: "Cross-account IAM role", keys: "IAM access keys", environment: "This server's IAM role" } as const;
  return (
    <div className="space-y-4">
      <Section title="Connection" actions={<div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => test.mutate()} disabled={!c || test.isPending}><RefreshCw size={13} className={test.isPending ? "animate-spin" : ""} /> Test</Button><Button variant="outline" size="sm" onClick={() => setReconnect(true)}>{c ? "Reconnect" : "Connect"}</Button></div>}>
        {!c ? <div className="px-5 py-6 text-[13px] text-muted-foreground">No AWS account connected yet. <Link to="/go-live" className="underline">Run setup</Link> to connect one.</div> : (
          <>
            <div className="grid gap-x-8 px-5 sm:grid-cols-2">
              <div className="divide-y divide-border">
                <Kv k="Method" v={<span className="inline-flex items-center gap-1.5"><ShieldCheck size={13} className="text-brand" /> {methodLabel[c.method]}</span>} />
                <Kv k="AWS account" v={c.accountId} mono />
                {c.method === "role" && <Kv k="Role" v={c.roleArn?.split("/").slice(1).join("/")} mono />}
                {c.method === "keys" && <Kv k="Access key" v={c.accessKeyId} mono />}
              </div>
              <div className="divide-y divide-border">
                {c.method === "role" && <Kv k="External ID" v={q.data.externalId} mono />}
                <Kv k="Connected" v={dateOnly(c.connectedAt)} />
                <Kv k="Last check" v={relative(c.lastCheckedAt)} />
              </div>
            </div>
            <div className="border-t border-border px-5 py-3 text-[12px] text-muted-foreground">
              {c.method === "role" && <>OpenSES holds no keys for this connection; it ends when the role is removed in your AWS account.</>}
              {c.method === "keys" && <>The secret key is encrypted at rest and never returned by the API. Rotate it by reconnecting.</>}
              {c.method === "environment" && <>OpenSES uses the credentials of the server it runs on. Nothing is stored.</>}
            </div>
          </>
        )}
      </Section>

      <Section title="Regions" description="Each enabled region has one configuration set and one SNS topic, created by OpenSES and named openses-*.">
        <div className="divide-y divide-border">
          {enabled.length === 0 && <div className="px-5 py-6 text-[13px] text-muted-foreground">No region enabled yet.</div>}
          {enabled.map((r) => (
            <div key={r.id} className="grid gap-4 px-5 py-4 md:grid-cols-[1fr_200px_auto] md:items-center">
              <div>
                <div className="flex items-center gap-2 text-[14px] font-medium">{r.label} <span className="mono text-[12px] font-normal text-muted-foreground">{r.id}</span> {r.status === "error" ? <Pill tone="rose">Error</Pill> : r.sandbox ? <Pill tone="amber">Sandbox</Pill> : <Pill tone="brand">Production</Pill>}</div>
                <div className="mt-0.5 truncate text-[12.5px] text-muted-foreground">config set <span className="mono">{r.configSet}</span> · topic <span className="mono">{r.topic.split(":").pop()}</span></div>
                {r.error ? <div className="mt-1 text-[12.5px] text-red">{r.error}</div> : (
                  <div className="mt-2 flex items-center gap-4 text-[12.5px]"><span className="inline-flex items-center gap-1.5"><Dot ok={r.bounceRate < 0.02} /> bounce {(r.bounceRate * 100).toFixed(2)}%</span><span className="inline-flex items-center gap-1.5"><Dot ok={r.complaintRate < 0.0008} /> complaint {(r.complaintRate * 100).toFixed(3)}%</span><span className="text-muted-foreground">max {r.maxRate}/s</span></div>
                )}
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[12px] text-muted-foreground"><span>Last 24h</span><span>{num(r.sentToday)} / {num(r.quotaPerDay)}</span></div>
                <Progress value={r.quotaPerDay ? (r.sentToday / r.quotaPerDay) * 100 : 0} className="h-1.5" />
              </div>
              <div className="flex items-center gap-3">
                <button type="button" className="text-[12.5px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50" disabled={busyRegion === r.id} title="Use after this instance moved to another address, or when delivery events stopped arriving" onClick={() => reconnectEvents(r)}>Reconnect events</button>
                <Switch checked disabled={busyRegion === r.id} onCheckedChange={() => toggle(r)} />
              </div>
            </div>
          ))}
        </div>
        {enabled.some((r) => r.sandbox) && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-amber-soft/60 px-5 py-3 text-[13px]">
            <span className="flex items-center gap-2"><AlertTriangle size={14} className="text-amber" /> {enabled.filter((r) => r.sandbox).map((r) => r.id).join(", ")} in the SES sandbox: 200 emails a day, verified recipients only.</span>
            <Button size="sm" variant="outline" className="bg-white" onClick={() => requestProd(enabled.find((r) => r.sandbox)!.id)}>Request production access</Button>
          </div>
        )}
        {c && (
          <details className="border-t border-border px-5 py-3 text-[12.5px]">
            <summary className="fold w-fit cursor-pointer text-muted-foreground">Enable another region</summary>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {others.map((r) => <Button key={r.id} size="sm" variant="outline" className="h-7 text-[12px]" disabled={!!busyRegion} onClick={() => toggle(r)}>{busyRegion === r.id ? <Loader2 size={12} className="animate-spin" /> : null} {r.id}</Button>)}
            </div>
          </details>
        )}
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Suppression list" description="Synced both ways with the SES account-level list. Checked before every send." actions={<Button variant="outline" size="sm" asChild><Link to="/suppressions" search={{}}>Open</Link></Button>}>
          <div className="grid grid-cols-3 divide-x divide-border text-center">
            {[["Bounces", sup.data ? num(sup.data.counts.bounce) : "—"], ["Complaints", sup.data ? num(sup.data.counts.complaint) : "—"], ["Manual", sup.data ? num(sup.data.counts.manual) : "—"]].map(([l, v]) => <div key={l} className="px-5 py-4"><div className="text-[20px] font-semibold tracking-tight">{v}</div><div className="text-[12px] text-muted-foreground">{l}</div></div>)}
          </div>
        </Section>
        <Section title="Permissions in use">
          <ul className="mono grid grid-cols-2 gap-x-4 gap-y-1 px-5 py-3 text-[12px] text-muted-foreground">
            {["ses:SendEmail", "ses:SendRawEmail", "ses:SendBulkEmail", "ses:*EmailIdentity*", "ses:*ConfigurationSet*", "ses:*SuppressedDestination*", "ses:*ReceiptRule*", "ses:GetAccount", "ses:PutAccountDetails", "sns:* on openses-*", "s3:* on openses-inbound-*", "cloudwatch:GetMetricData"].map((p) => <li key={p}>{p}</li>)}
          </ul>
        </Section>
      </div>
      <ConfirmDialog open={reconnect} onOpenChange={setReconnect} title={c ? "Reconnect AWS?" : "Connect AWS"} description="Opens the setup flow. The current connection keeps working until the new one is verified." label="Continue" onConfirm={() => { setReconnect(false); window.location.href = "/go-live"; }} />
    </div>
  );
}

function Members() {
  const qc = useQueryClient();
  const members = useQuery({ queryKey: ["members"], queryFn: api.members });
  const [invite, setInvite] = useState("");
  const [role, setRole] = useState<GivenRole>("member");
  const [inboxIds, setInboxIds] = useState<string[]>([]);
  // Every inbox of the account (owners and admins get private ones too), for mailbox invitations.
  const allInboxes = useQuery({ queryKey: ["inboxes", "all"], queryFn: () => api.inboxes() });
  const addressOf = (id: string) => allInboxes.data?.find((i) => i.id === id)?.address;
  const [remove, setRemove] = useState<string | null>(null);
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const shown = (email: string, url: string | null) => { setLink(url ? { email, url } : null); toast.success(url ? `Invitation link for ${email} is ready below` : `Invitation sent to ${email}`); };
  const inv = useMutation({ mutationFn: () => api.invite(invite, role, inboxIds), onSuccess: (r) => { shown(invite, r.link); setInvite(""); setInboxIds([]); qc.invalidateQueries({ queryKey: ["members"] }); }, onError: (e: Error) => toast.error(e.message) });
  const setRoleM = useMutation({ mutationFn: (v: { id: string; role: GivenRole }) => api.setMemberRole(v.id, v.role), onSuccess: () => qc.invalidateQueries({ queryKey: ["members"] }) });
  const rm = useMutation({ mutationFn: (id: string) => api.removeMember(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ["members"] }); setRemove(null); toast.success(remove?.startsWith("inv_") ? "Invitation withdrawn" : "Member removed"); } });
  const resend = useMutation({ mutationFn: (m: { id: string; email: string }) => api.resendInvite(m.id).then((r) => ({ ...r, email: m.email })), onSuccess: (r) => { shown(r.email, r.link); qc.invalidateQueries({ queryKey: ["members"] }); }, onError: (e: Error) => toast.error(e.message) });
  const active = members.data?.filter((m) => m.status === "active").length ?? 0;
  const pending = (members.data?.length ?? 0) - active;
  return (
    <div className="space-y-4">
      <Section title="Members" description={members.data ? `${active} ${active === 1 ? "member" : "members"}${pending ? `, ${pending} invited` : ""} · members see every domain` : undefined}>
        <ul className="divide-y divide-border">
          {members.data?.map((m) => (
            <li key={m.id} className="flex items-center gap-3 px-5 py-3">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-muted text-[11px] font-semibold">{initials(m.name)}</span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-medium">{m.name}</span><span className="block text-[12px] text-muted-foreground">{m.email}</span>
                {(m.inboxIds?.length ?? 0) > 0 && <span className="mt-1 flex flex-wrap gap-1">{m.inboxIds.map((id) => addressOf(id) && <span key={id} className="mono inline-flex items-center gap-1 rounded bg-muted px-1.5 py-px text-[11px]"><Lock size={9} />{addressOf(id)}</span>)}</span>}
              </span>
              {m.status === "invited" && <Pill tone="amber">invited</Pill>}
              {m.role === "owner" ? <span className="w-24 text-right text-[12.5px] text-muted-foreground">Owner</span> : (
                <Select value={m.role} onValueChange={(v) => setRoleM.mutate({ id: m.id, role: v as GivenRole })}><SelectTrigger className="h-7 w-24 text-[12px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="member">Member</SelectItem><SelectItem value="admin">Admin</SelectItem><SelectItem value="mailbox">Mailbox</SelectItem></SelectContent></Select>
              )}
              <span className="hidden w-24 text-right text-[12px] text-muted-foreground sm:block">{dateOnly(m.joinedAt)}</span>
              <DropdownMenu>
                <DropdownMenuTrigger className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground" disabled={m.role === "owner"}><MoreHorizontal size={14} /></DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {m.status === "invited" && <DropdownMenuItem onClick={() => resend.mutate({ id: m.id, email: m.email })}>New invitation</DropdownMenuItem>}
                  <DropdownMenuItem className="text-rose" onClick={() => setRemove(m.id)}>{m.status === "invited" ? "Withdraw invite" : "Remove"}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Invite" description="Invite someone by their email address. Admins manage domains, keys, webhooks and members; members use the dashboard; mailbox users get only the inboxes you pick, like a personal work address.">
        <div className="flex flex-wrap gap-2 p-5">
          <Input value={invite} onChange={(e) => setInvite(e.target.value)} placeholder="colleague@acme.com" className="h-9 flex-1" />
          <Select value={role} onValueChange={(v) => setRole(v as typeof role)}><SelectTrigger className="h-9 w-[120px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="member">Member</SelectItem><SelectItem value="admin">Admin</SelectItem><SelectItem value="mailbox">Mailbox</SelectItem></SelectContent></Select>
          <Button className="h-9" onClick={() => inv.mutate()} disabled={!invite || inv.isPending || (role === "mailbox" && !inboxIds.length)}>{inv.isPending && <Loader2 size={13} className="animate-spin" />} Invite</Button>
        </div>
        {role === "mailbox" && (
          <div className="border-t border-border px-5 py-4">
            <div className="mb-2 text-[12.5px] text-muted-foreground">Inboxes they get. They see these and nothing else; make an inbox private (in its settings) so only its people read it.</div>
            <div className="flex flex-wrap gap-1.5">
              {allInboxes.data?.map((i) => {
                const on = inboxIds.includes(i.id);
                return <button key={i.id} type="button" onClick={() => setInboxIds(on ? inboxIds.filter((x) => x !== i.id) : [...inboxIds, i.id])} className={cn("mono inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px]", on ? "border-foreground bg-foreground text-white" : "border-border hover:border-foreground/40")}>{i.private && <Lock size={10} />}{i.address}</button>;
              })}
              {allInboxes.data?.length === 0 && <span className="text-[12.5px] text-muted-foreground">Create an inbox first.</span>}
            </div>
          </div>
        )}
        {link && (
          <div className="border-t border-border px-5 py-4">
            <div className="text-[12.5px] text-muted-foreground">Send this link to <span className="font-medium text-foreground">{link.email}</span>. It works once and expires in two weeks; it is not shown again.</div>
            <div className="mt-2 flex gap-2">
              <Input readOnly value={link.url} className="mono h-9 flex-1 text-[12px]" onFocus={(e) => e.currentTarget.select()} />
              <Button variant="outline" className="h-9" onClick={() => { void navigator.clipboard?.writeText(link.url); toast.success("Copied"); }}>Copy</Button>
            </div>
          </div>
        )}
      </Section>
      <ConfirmDialog open={!!remove} onOpenChange={(v) => !v && setRemove(null)} title={remove?.startsWith("inv_") ? "Withdraw this invitation?" : "Remove this member?"} description={remove?.startsWith("inv_") ? "The link in their email stops working." : "They lose access immediately. API keys they created keep working."} label="Remove" onConfirm={() => remove && rm.mutate(remove)} busy={rm.isPending} />
    </div>
  );
}

function AuditLog() {
  const q = useQuery({ queryKey: ["audit"], queryFn: api.auditLog });
  return (
    <Section title="Audit log" description="Who changed what in this account, from the dashboard or the API, kept for 90 days.">
      {!q.data ? <Loading /> : q.data.length === 0 ? <div className="px-5 py-8 text-center text-[13px] text-muted-foreground">Nothing recorded yet.</div> : (
        <CardList inset>
          {q.data.map((e) => {
            const details = [e.target, Object.keys(e.meta).length ? JSON.stringify(e.meta) : "", e.ip ?? ""].filter(Boolean).join(" · ");
            return (
              <CardRow key={e.id} inset
                title={<span className="mono text-[12.5px]">{e.action}</span>}
                subtitle={details ? <span className="mono text-[11.5px]">{details}</span> : undefined}
                stats={[
                  { label: "Who", value: e.who },
                  { label: "When", value: relative(e.at), tone: "muted" },
                ]}
              />
            );
          })}
        </CardList>
      )}
    </Section>
  );
}
