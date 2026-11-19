import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { trackOnce } from "@/lib/journey";
import { useEffect, useState } from "react";
import { Check, ExternalLink, Loader2, ArrowRight, ArrowLeft, ShieldCheck, KeyRound, Globe, Send, Webhook, Inbox, Mail, Plus, Download, Users, GitBranch, AlertTriangle, Info } from "lucide-react";
import type { Modules } from "@/lib/types";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { HttpError } from "@/lib/http";
import { setDomainId } from "@/lib/domain";
import { ALL_REGIONS } from "@/lib/regions";
import type { RegionProbe } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { CopyValue } from "@/components/copy-value";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field, Choice } from "@/components/form";
import { Dot } from "@/components/status";
import { InvitationPrompt } from "@/components/invitation-prompt";
import { ext } from "@/lib/extensions";

export const Route = createFileRoute("/setup")({ component: SetupPage });

const STEPS = ["Account", "Modules", "Connect AWS", "Regions", "First domain", "Done"];
type Identity = { name: string; region: string; status: "verified" | "pending"; added?: boolean };
type ConnectionInfo = Awaited<ReturnType<typeof api.connection>>;

function SandboxNotice({ regions, requested, onRequest, className }: { regions: string[]; requested: boolean; onRequest: () => void; className?: string }) {
  const first = regions[0] ?? "us-east-1";
  return (
    <div className={cn("rounded-lg border border-amber/30 bg-amber-soft px-4 py-3 text-[13px]", className)}>
      <div className="flex items-center gap-2 font-medium"><AlertTriangle size={14} className="text-amber" /> {regions.join(", ")} {regions.length === 1 ? "is" : "are"} in the SES sandbox</div>
      <p className="mt-1.5 text-muted-foreground">Every new SES region starts there. Until AWS approves production access you can:</p>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-muted-foreground">
        <li>send up to <span className="font-medium text-foreground">200 emails a day</span>, at most 1 a second,</li>
        <li>send only to <span className="font-medium text-foreground">addresses verified in SES</span> (your own inbox, for example), not to the public,</li>
        <li>receive mail, verify domains, create inboxes, templates, webhooks, contacts and sequences with no limits.</li>
      </ul>
      <p className="mt-2 text-muted-foreground">Ask AWS for production access now; approval usually arrives within 24 hours and nothing you set up meanwhile changes. OpenSES files the request with a description of transactional sending from your domains.</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" className="bg-white" onClick={onRequest} disabled={requested}>{requested ? <><Check size={13} /> Requested</> : "Request production access"}</Button>
        <a className="text-[12.5px] underline" href={`https://${first}.console.aws.amazon.com/ses/home?region=${first}#/account`} target="_blank" rel="noreferrer">or do it in the SES console <ExternalLink size={11} className="inline" /></a>
      </div>
      {requested && <p className="mt-2 text-[12.5px] text-muted-foreground">AWS emails the account owner when it decides. Until then, verify a test recipient in the SES console to send to it.</p>}
    </div>
  );
}

const fail = (err: unknown) => toast.error(err instanceof HttpError ? err.message : "Something went wrong");

function SetupPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [modules, setModules] = useState<Modules>({ inbox: true, marketing: false, sequences: false });
  const [prodRequested, setProdRequested] = useState(false);
  const [method, setMethod] = useState<"environment" | "role" | "keys">("environment");
  const [roleArn, setRoleArn] = useState("");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [checking, setChecking] = useState(false);
  const [conn, setConn] = useState<ConnectionInfo | null>(null);
  const connected = !!conn?.connection;
  const [regions, setRegions] = useState<Record<string, boolean>>({});
  const [probe, setProbe] = useState<RegionProbe[] | null>(null);
  // Regions step: look at SES in every region once the connection exists, so the list can say what is there.
  useEffect(() => {
    if (step !== 3 || !conn?.connection || probe) return;
    api.probeRegions().then(setProbe).catch(() => setProbe([]));
  }, [step, conn?.connection, probe]);
  /** Regions with identities first, then production, then sandbox, then the rest; unavailable regions last. */
  const regionRows: { id: string; label: string; p?: RegionProbe }[] = probe
    ? [...probe].sort((a, b) => Number(b.available) - Number(a.available) || b.identities - a.identities || Number(a.sandbox) - Number(b.sandbox) || a.label.localeCompare(b.label)).map((p) => ({ id: p.id, label: p.label, p }))
    : ALL_REGIONS.map(([id, label]) => ({ id, label }));
  const [enabling, setEnabling] = useState<string | null>(null);
  const [identities, setIdentities] = useState<Identity[] | null>(null);
  const [domainMode, setDomainMode] = useState<"import" | "new">("import");
  const [picked, setPicked] = useState<string | null>(null);
  const [newDomain, setNewDomain] = useState("");
  const [newRegion, setNewRegion] = useState("");
  const [created, setCreated] = useState<{ id: string; name: string; records: { type: string; name: string; value: string; status: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadConnection = async () => {
    const c = await api.connection();
    setConn(c);
    setRegions(Object.fromEntries(c.regions.filter((r) => r.enabled).map((r) => [r.id, true])));
    setMethod(c.connection && c.methods.includes(c.connection.method) ? c.connection.method : (c.methods.find((m) => m !== "role" || ext.ConnectRole) ?? "keys"));
    return c;
  };
  // Running setup again: start from what the account already has.
  useEffect(() => {
    api.me().then((me) => { setName(me.account.name); setModules(me.account.modules); trackOnce("onboarding_started", me.user.id); }).catch(() => navigate({ to: "/login", search: { next: "/setup", mode: undefined, error: undefined, invite: undefined } }));
    loadConnection().catch(() => {});
  }, [navigate]);

  // The API says which ways of connecting this account may use.
  const offered = conn?.methods ?? [];
  const options = [
    ...(offered.includes("role") && ext.ConnectRole ? [{ id: "role" as const, title: "IAM role", description: "No keys stored, revoke by deleting a stack.", icon: <ShieldCheck size={16} /> }] : []),
    ...(offered.includes("environment") ? [{ id: "environment" as const, title: "This server's role", description: "OpenSES already runs in your AWS account.", icon: <Globe size={16} /> }] : []),
    ...(offered.includes("keys") ? [{ id: "keys" as const, title: "Access keys", description: "An IAM user of your AWS account. Encrypted at rest.", icon: <KeyRound size={16} /> }] : []),
  ];
  const connect = async () => {
    setChecking(true);
    try {
      const c = await api.connectAws(method === "role" ? { method, roleArn } : method === "keys" ? { method, accessKeyId, secretAccessKey } : { method });
      await loadConnection();
      toast.success(`Connected to AWS account ${c.accountId}`);
    } catch (err) { fail(err); } finally { setChecking(false); }
  };
  /** Provisions every ticked region that is not enabled yet, then moves on to identities. */
  const enableRegions = async () => {
    const wanted = Object.entries(regions).filter(([, on]) => on).map(([id]) => id);
    for (const id of wanted) {
      if (conn?.regions.find((r) => r.id === id)?.enabled) continue;
      setEnabling(id);
      try { await api.enableRegion(id); } catch (err) { fail(err); setEnabling(null); return; }
    }
    setEnabling(null);
    await loadConnection();
    setIdentities(null);
    setStep(4);
    const found = await api.sesIdentities().catch(() => []);
    setIdentities(found.filter((i) => !i.added));
    if (!newRegion || !wanted.includes(newRegion)) setNewRegion(wanted[0] ?? "");
  };
  const addDomain = async () => {
    setBusy(true);
    try {
      const d = await api.addDomain(domainMode === "import" ? picked! : newDomain, domainMode === "import" ? (identities?.find((i) => i.name === picked)?.region ?? newRegion) : newRegion);
      setCreated(d); setDomainId(d.id); setStep(5);
    } catch (err) { fail(err); } finally { setBusy(false); }
  };
  const finish = async () => {
    try { await api.updateAccount({ name: name.trim() || undefined, modules, setupCompleted: true }); navigate({ to: "/" }); } catch (err) { fail(err); }
  };
  const enabledRegions = regionRows.filter((r) => regions[r.id]).map((r) => [r.id, r.label] as const);
  const sandboxRegions = enabledRegions.filter(([id]) => (conn?.regions.find((r) => r.id === id && r.enabled)?.sandbox) ?? probe?.find((p) => p.id === id)?.sandbox);
  const requestProduction = async () => {
    try { await api.requestProduction(sandboxRegions[0]?.[0] ?? "us-east-1"); setProdRequested(true); toast.success("Production access requested. AWS usually answers within 24 to 48 hours."); } catch (err) { fail(err); }
  };

  return (
    <div className="min-h-dvh bg-canvas">
      {/* An invited person lands here first, with an empty account of their own: ask before they set it up. */}
      <InvitationPrompt />
      <div className="mx-auto flex max-w-[760px] flex-col px-4 py-10 sm:py-14">
        <div className="mb-8 flex items-center gap-2.5">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-foreground"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg></span>
          <span className="text-[15px] font-semibold tracking-tight">OpenSES</span>
          <span className="ml-auto text-[12.5px] text-muted-foreground">Step {step + 1} of {STEPS.length}</span>
        </div>

        <ol className="mb-8 flex items-center gap-2">
          {STEPS.map((s, i) => (
            <li key={s} className="flex flex-1 items-center gap-2 last:flex-none">
              <span className={cn("inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11.5px] font-semibold", i < step ? "bg-brand text-white" : i === step ? "bg-foreground text-white" : "bg-white text-muted-foreground ring-1 ring-border")}>{i < step ? <Check size={12} /> : i + 1}</span>
              <span className={cn("hidden truncate text-[12.5px] sm:block", i === step ? "font-medium" : "text-muted-foreground")}>{s}</span>
              {i < STEPS.length - 1 && <span className="h-px flex-1 bg-border" />}
            </li>
          ))}
        </ol>

        <div className="frame p-7 sm:p-8">
          {step === 0 && (
            <>
              <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Name your account</h1>
              <p className="mt-1 text-[13.5px] text-muted-foreground">Usually your company. One account connects to one AWS account and holds all your domains, members and keys.</p>
              <div className="mt-6">
                <Field label="Account name" hint="You can change it later in Settings."><Input value={name} onChange={(e) => setName(e.target.value)} className="h-10" autoFocus /></Field>
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <h1 className="text-[20px] font-semibold tracking-[-0.02em]">What do you need?</h1>
              <p className="mt-1 text-[13.5px] text-muted-foreground">Sending through the API is always on. Turn on the rest only if you use it; the menu stays short and you can change this any time in Settings.</p>
              <div className="mt-6 divide-y divide-border rounded-lg border border-border bg-white">
                {([
                  [null, Mail, "Transactional email", "API, templates, webhooks and the event log. Password resets, invoices, notifications."],
                  ["inbox", Inbox, "Inbox", "Receive mail on your domains (support@, hello@) and reply from the dashboard or the API."],
                  ["marketing", Users, "Contacts and broadcasts", "Contacts, segments, topics, one-off sends to a segment and the hosted unsubscribe page."],
                  ["sequences", GitBranch, "Sequences", "Multi-step drip emails, sender rotation across inboxes and aliases, sending speed."],
                ] as const).map(([k, I, t, d]) => (
                  <label key={t} className="flex cursor-pointer items-center gap-3 px-4 py-3">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground/70"><I size={15} /></span>
                    <span className="min-w-0 flex-1"><span className="block text-[13.5px] font-medium">{t}</span><span className="block text-[12px] text-muted-foreground">{d}</span></span>
                    <Switch checked={k === null ? true : modules[k]} disabled={k === null} onCheckedChange={(v) => k && setModules({ ...modules, [k]: v })} />
                  </label>
                ))}
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Connect your AWS account</h1>
              <p className="mt-1 text-[13.5px] text-muted-foreground">OpenSES sends and receives through your own Amazon SES.</p>
              <div className="mt-6">
                <Choice cols={options.length === 3 ? 3 : 2} value={method} onChange={setMethod} options={options} />
              </div>
              {method === "role" && ext.ConnectRole && <ext.ConnectRole conn={conn} roleArn={roleArn} setRoleArn={setRoleArn} connect={connect} checking={checking} connected={connected} />}
              {method === "keys" && (
                <div className="mt-6 space-y-3">
                  <Field label="Access key ID"><Input value={accessKeyId} onChange={(e) => setAccessKeyId(e.target.value)} placeholder="AKIA…" className="mono h-10" /></Field>
                  <Field label="Secret access key" hint={<>Give the IAM user the permissions listed in the README ("Connecting AWS"). Keys are encrypted with AES-256-GCM and never returned by the API.</>}><Input type="password" value={secretAccessKey} onChange={(e) => setSecretAccessKey(e.target.value)} placeholder="••••••••" className="mono h-10" /></Field>
                  <Button onClick={connect} disabled={checking || !accessKeyId.trim() || !secretAccessKey.trim()}>{checking ? <Loader2 size={14} className="animate-spin" /> : null}{connected ? "Reconnect" : "Connect"}</Button>
                </div>
              )}
              {method === "environment" && (
                <div className="mt-6 space-y-3">
                  <p className="text-[13.5px] text-muted-foreground">OpenSES uses the IAM role of the server it runs on (the Lambda execution role of your stack, or your AWS CLI profile in development). No credentials are stored.</p>
                  <Button onClick={connect} disabled={checking}>{checking ? <Loader2 size={14} className="animate-spin" /> : null}{connected ? "Reconnect" : "Connect"}</Button>
                </div>
              )}
              {conn?.connection && (
                <div className="mt-5 rounded-lg border border-brand/30 bg-brand-soft px-4 py-3 text-[13px]">
                  <div className="flex items-center gap-2 font-medium"><Check size={15} className="text-brand" /> Connected to account <span className="mono">{conn.connection.accountId}</span></div>
                  <div className="mt-1 text-muted-foreground">{conn.regions.filter((r) => r.enabled).length ? `${conn.regions.filter((r) => r.enabled).length} region(s) enabled.` : "Pick the regions you send from in the next step."}</div>
                </div>
              )}
            </>
          )}

          {step === 3 && (
            <>
              <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Regions</h1>
              <p className="mt-1 text-[13.5px] text-muted-foreground">Enable the regions you send from. In each one OpenSES creates one configuration set, one SNS topic and one subscription, all named <span className="mono">openses-*</span>. Your existing identities and config sets are not modified.</p>
              {sandboxRegions.length > 0 && <SandboxNotice regions={sandboxRegions.map(([id]) => id)} requested={prodRequested} onRequest={requestProduction} className="mt-5" />}
              {conn?.connection && !probe ? (
                <div className="mt-6 flex flex-col items-center justify-center gap-3 rounded-lg border border-border bg-white px-4 py-12 text-center">
                  <Loader2 size={20} className="animate-spin text-muted-foreground" />
                  <div className="text-[13.5px] font-medium">Checking SES in every region</div>
                  <div className="max-w-[360px] text-[12.5px] text-muted-foreground">Looking at your account's identities, quotas and sandbox state in all 22 regions. About ten seconds.</div>
                </div>
              ) : (<>
              <div className="mt-6 space-y-2">
                {regionRows.map(({ id: rid, label, p }) => {
                  const r = conn?.regions.find((x) => x.id === rid && x.enabled);
                  const unavailable = !!p && !p.available;
                  const status = enabling === rid ? "Creating configuration set and topic…"
                    : r ? (r.sandbox ? `Enabled · SES sandbox · 200 a day` : `Enabled · production access · ${r.quotaPerDay.toLocaleString()} a day`)
                    : !conn?.connection ? "Connect AWS first"
                    : !probe ? "Checking SES in this region…"
                    : unavailable ? "SES is not available to this account here"
                    : `${p!.sandbox ? "SES sandbox · 200 a day" : `Production access · ${p!.quotaPerDay.toLocaleString()} a day`} · ${p!.identities === 0 ? "no identities yet" : `${p!.identities} ${p!.identities === 1 ? "identity" : "identities"}${p!.verifiedIdentities !== p!.identities ? ` (${p!.verifiedIdentities} verified)` : ""}`}`;
                  const sandbox = r ? r.sandbox : p?.available ? p.sandbox : false;
                  return (
                    <label key={rid} className={cn("flex items-center gap-3 rounded-lg border bg-white px-4 py-2.5", unavailable ? "cursor-not-allowed opacity-60" : "cursor-pointer", regions[rid] ? "border-foreground/40" : "border-border")}>
                      <Switch checked={!!regions[rid]} disabled={!!r || unavailable} onCheckedChange={(v) => setRegions({ ...regions, [rid]: v })} />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13.5px] font-medium">{label} <span className="mono ml-1 text-[12px] font-normal text-muted-foreground">{rid}</span></div>
                        <div className="text-[12px] text-muted-foreground">{status}</div>
                      </div>
                      {(r || p?.available) && (sandbox ? <span className="rounded-full bg-amber-soft px-2 py-0.5 text-[11.5px] font-medium text-amber">Sandbox</span> : <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[11.5px] font-medium text-brand">Production</span>)}
                      {!r && p && p.identities > 0 && <span className="rounded-full bg-muted px-2 py-0.5 text-[11.5px] font-medium">{p.identities} in SES</span>}
                    </label>
                  );
                })}
              </div>
              <p className="mt-2 text-[12px] text-muted-foreground">Sandbox and production are your AWS account's SES state in that region, as AWS reports it. "Enabled" means OpenSES has set the region up for this account.</p>
              <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-border bg-white px-4 py-3 text-[12.5px]">
                <Info size={14} className="mt-0.5 shrink-0 text-muted-foreground" />
                <span><span className="font-medium">Check your SES pricing plan.</span> AWS accounts created recently start on the <span className="font-medium">Essentials</span> plan at $0.16 per 1,000 emails, which bundles tools OpenSES already gives you. The <span className="font-medium">à la carte</span> plan is $0.10 per 1,000 with the same sending. Switch under SES › Account dashboard › Pricing plan in the <a className="underline" href={`https://${enabledRegions[0]?.[0] ?? "us-east-1"}.console.aws.amazon.com/ses/home?region=${enabledRegions[0]?.[0] ?? "us-east-1"}#/account`} target="_blank" rel="noreferrer">AWS console</a>; it applies to the whole account. <a className="underline" href="https://aws.amazon.com/ses/pricing/" target="_blank" rel="noreferrer">Compare plans</a>.</span>
              </div>
              </>)}
            </>
          )}

          {step === 4 && (
            <>
              <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Add your first domain</h1>
              <p className="mt-1 text-[13.5px] text-muted-foreground">Import an identity that already exists in SES, or add a new one. More domains later under Domains.</p>
              <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-border bg-white px-4 py-3 text-[12.5px]">
                <Info size={14} className="mt-0.5 shrink-0 text-muted-foreground" />
                <span><span className="font-medium">One main domain per audience.</span> Contacts, inboxes and templates belong to a domain. If another domain reaches the same people (a second brand domain, a .io next to a .com), add it later as an <span className="font-medium">alias</span> of this one, not as a separate domain. Separate domains are for separate audiences, like <span className="mono">notify.acme.io</span> for app notifications next to <span className="mono">acme.com</span> for customers.</span>
              </div>
              <div className="mt-6">
                <Choice cols={2} value={domainMode} onChange={setDomainMode} options={[
                  { id: "import", title: "Import from SES", description: `${identities?.length ?? "…"} identities found in ${enabledRegions.length} regions`, icon: <Download size={16} /> },
                  { id: "new", title: "New domain", description: "We create the identity and show the DNS records.", icon: <Plus size={16} /> },
                ]} />
              </div>
              {domainMode === "import" && (
                <div className="mt-5 divide-y divide-border rounded-lg border border-border bg-white">
                  {!identities ? <div className="flex items-center gap-2 px-4 py-6 text-[13px] text-muted-foreground"><Loader2 size={14} className="animate-spin" /> Listing identities…</div> : identities.length === 0 ? <div className="px-4 py-6 text-[13px] text-muted-foreground">No domain identities in the enabled regions that are not already added. Add a new domain instead.</div> : identities.map((d) => (
                    <label key={d.name} className={cn("flex cursor-pointer items-center gap-3 px-4 py-2.5 text-[13.5px]", picked === d.name && "bg-canvas")}>
                      <input type="radio" name="identity" checked={picked === d.name} onChange={() => setPicked(d.name)} className="accent-foreground" />
                      <Dot ok={d.status === "verified" ? true : "pending"} />
                      <span className="font-medium">{d.name}</span>
                      <span className="mono text-[12px] text-muted-foreground">{d.region}</span>
                      <span className="ml-auto text-[12px] text-muted-foreground">{d.status === "verified" ? "DKIM verified" : "Pending"}</span>
                    </label>
                  ))}
                </div>
              )}
              {domainMode === "new" && (
                <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_220px]">
                  <Field label="Domain" hint="Use a subdomain like mail.acme.com if your root domain already sends elsewhere."><Input value={newDomain} onChange={(e) => setNewDomain(e.target.value)} placeholder="mail.acme.com" className="h-10" /></Field>
                  <Field label="Region"><Select value={newRegion} onValueChange={setNewRegion}><SelectTrigger className="h-10"><SelectValue /></SelectTrigger><SelectContent>{enabledRegions.map(([id, l]) => <SelectItem key={id} value={id}>{l}</SelectItem>)}</SelectContent></Select></Field>
                </div>
              )}
            </>
          )}

          {step === 5 && created && (
            <>
              <h1 className="text-[20px] font-semibold tracking-[-0.02em]">{created.name} is ready</h1>
              <p className="mt-1 text-[13.5px] text-muted-foreground">{created.records.some((r) => r.status !== "ok") ? "Add these DNS records to send from it, then press Check DNS on the domain page." : "DNS is in place; SES verifies it within minutes."} Then pick up any of the next steps from the dashboard.</p>
              {created.records.length > 0 && (
                <div className="mt-5 overflow-hidden rounded-lg border border-border bg-white">
                  <table className="w-full table-fixed text-[12.5px]">
                    <colgroup><col className="w-[64px]" /><col /><col /></colgroup>
                    <tbody className="divide-y divide-border">
                      {created.records.map((r, i) => (
                        <tr key={i}><td className="mono px-3 py-2 text-muted-foreground">{r.type}</td><td className="px-3 py-2"><CopyValue text={r.name} /></td><td className="px-3 py-2 text-muted-foreground"><CopyValue text={r.value} /></td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {sandboxRegions.length > 0 && <SandboxNotice regions={sandboxRegions.map(([id]) => id)} requested={prodRequested} onRequest={requestProduction} className="mt-5" />}
              <div className="mt-6 grid gap-2 sm:grid-cols-2">
                {[[Mail, "Send a test email", "From the Emails page or with cURL."], [KeyRound, "Create an API key", "For your app, CI or an agent."], [Webhook, "Add a webhook", "Delivery, bounce, complaint and received events to your API."], ...(modules.inbox ? [[Inbox, "Create an inbox", "support@ or hello@ with replies in the dashboard."]] : [])].map(([I, t, d]) => {
                  const Icon = I as typeof Mail;
                  return <div key={t as string} className="flex items-start gap-3 rounded-lg border border-border bg-white p-3.5"><span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted text-foreground/70"><Icon size={14} /></span><div><div className="text-[13px] font-medium">{t as string}</div><div className="text-[12px] text-muted-foreground">{d as string}</div></div></div>;
                })}
              </div>
            </>
          )}

          <div className="mt-8 flex items-center justify-between">
            <Button variant="ghost" onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0 || step === 5}><ArrowLeft size={14} /> Back</Button>
            {step === 0 && <Button onClick={() => setStep(1)} disabled={!name.trim()}>Continue <ArrowRight size={14} /></Button>}
            {step === 1 && <Button onClick={() => setStep(2)}>Continue <ArrowRight size={14} /></Button>}
            {step === 2 && <Button onClick={() => setStep(3)} disabled={!connected}>Continue <ArrowRight size={14} /></Button>}
            {step === 3 && <Button onClick={enableRegions} disabled={!enabledRegions.length || !!enabling}>{enabling ? <Loader2 size={14} className="animate-spin" /> : null} Continue <ArrowRight size={14} /></Button>}
            {step === 4 && <Button onClick={addDomain} disabled={busy || (domainMode === "import" ? !picked : !newDomain.includes("."))}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Globe size={14} />} Add domain</Button>}
            {step === 5 && <Button onClick={finish}>Open dashboard <ArrowRight size={14} /></Button>}
          </div>
        </div>
        <p className="mt-5 text-center text-[12px] text-muted-foreground">
          {step <= 3 ? "You can change all of this later under Settings." : <button className="underline" onClick={finish}>Skip for now</button>}
          {step === 5 && <> · <Send size={11} className="inline" /> test sends work as soon as DNS is verified</>}
        </p>
      </div>
    </div>
  );
}
