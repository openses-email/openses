import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { trackOnce } from "@/lib/journey";
import { useEffect, useState } from "react";
import { Check, ExternalLink, Loader2, ArrowRight, ArrowLeft, ShieldCheck, KeyRound, Globe, Plus, Download, AlertTriangle } from "lucide-react";
import { Mascot } from "@/components/mascot";
import { Mark } from "@/components/shell";
import { toast } from "sonner";
import { api, auth } from "@/lib/api";
import { errorMessage } from "@/lib/http";
import { setDomainId } from "@/lib/domain";
import { ALL_REGIONS } from "@/lib/regions";
import type { RegionProbe } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/form";
import { Dot } from "@/components/status";
import { InvitationPrompt } from "@/components/invitation-prompt";
import { ext } from "@/lib/extensions";

export const Route = createFileRoute("/go-live")({
  // Connecting AWS is for the account's team, signed in; mailbox users go to their inbox.
  beforeLoad: async () => { const me = await auth.check(); if (!me) throw redirect({ to: "/login", search: { next: "/go-live", mode: undefined, error: undefined, invite: undefined } }); if (me.role === "mailbox") throw redirect({ to: "/mailbox", search: { inbox: undefined, unread: undefined, archived: undefined, spam: undefined, q: undefined, page: undefined } }); },
  component: GoLivePage,
});

const STEPS = ["Connect AWS", "Regions", "Your domain"];
/** Regions shown before "Show all": the ones most accounts send from. */
const POPULAR = ["us-east-1", "us-west-2", "eu-west-1", "eu-central-1"];

/** What going live involves, shown beside the steps. */
const NEW_TO_AWS = [
  ["Create a free AWS account", "aws.amazon.com, about 5 minutes. A card is needed, but SES costs $0.10 per 1,000 emails and nothing while idle."],
  ["Connect it here", "One click launches a small CloudFormation stack that lets OpenSES use SES. No keys to copy."],
  ["Pick a region", "We set it up and ask AWS for production access for you. Approval usually comes within a day."],
  ["Add your domain", `Paste the DNS records we show. When they verify, you're live${ext.goLiveNotes?.step ?? ""}.`],
] as const;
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
        <li>receive mail, verify domains, create inboxes, templates, webhooks, contacts and automations with no limits.</li>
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

const fail = (err: unknown) => toast.error(errorMessage(err));

function GoLivePage() {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [prodRequested, setProdRequested] = useState(false);
  const [allRegions, setAllRegions] = useState(false);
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
    if (step !== 2 || !conn?.connection || probe) return;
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
  const [busy, setBusy] = useState(false);

  /** Local development only: show the next screen without AWS. */
  const previewNext = () => { if (step < 3) setStep((x) => x + 1); };

  const loadConnection = async () => {
    const c = await api.connection();
    setConn(c);
    setRegions(Object.fromEntries(c.regions.filter((r) => r.enabled).map((r) => [r.id, true])));
    setMethod(c.connection && c.methods.includes(c.connection.method) ? c.connection.method : (c.methods.find((m) => m !== "role" || ext.ConnectRole) ?? "keys"));
    return c;
  };
  // Running setup again: start from what the account already has.
  useEffect(() => {
    api.me().then((me) => trackOnce("go_live_started", me.user.id)).catch(() => navigate({ to: "/login", search: { next: "/go-live", mode: undefined, error: undefined, invite: undefined } }));
    loadConnection().catch(() => {});
  }, [navigate]);

  // The API says which ways of connecting this account may use.
  const offered = conn?.methods ?? [];
  const options = [
    ...(offered.includes("role") && ext.ConnectRole ? [{ id: "role" as const, title: "IAM role", description: "No keys stored, revoke by deleting a stack.", icon: <ShieldCheck size={13} />, badge: "Recommended" }] : []),
    ...(offered.includes("environment") ? [{ id: "environment" as const, title: "This server's role", description: "OpenSES already runs in your AWS account.", icon: <Globe size={13} /> }] : []),
    ...(offered.includes("keys") ? [{ id: "keys" as const, title: "Access keys", description: "An IAM user of your AWS account. Encrypted at rest.", icon: <KeyRound size={13} /> }] : []),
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
    setStep(3);
    const found = await api.sesIdentities().catch(() => []);
    setIdentities(found.filter((i) => !i.added));
    if (!newRegion || !wanted.includes(newRegion)) setNewRegion(wanted[0] ?? "");
  };
  const addDomain = async () => {
    setBusy(true);
    try {
      const d = await api.addDomain(domainMode === "import" ? picked! : newDomain, domainMode === "import" ? (identities?.find((i) => i.name === picked)?.region ?? newRegion) : newRegion);
      setDomainId(d.id);
      // A domain ends demo mode: load the dashboard afresh on its page, where the DNS records and Check DNS are.
      window.location.assign(`/domains/${d.id}`);
    } catch (err) { fail(err); } finally { setBusy(false); }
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
      <div className="mx-auto flex min-h-dvh w-full max-w-[600px] flex-col px-5 py-8 sm:py-12">
        <div className="flex items-center gap-2.5">
          <Mark className="h-6 w-6 p-[1px]" />
          <span className="text-[15px] font-semibold tracking-tight">OpenSES</span>
          <div className="ml-auto flex items-center gap-1.5" aria-label={`Go live, step ${step} of ${STEPS.length}`}>
            {STEPS.map((s, i) => <span key={s} title={s} className={cn("h-1.5 rounded-full transition-all duration-300", i + 1 === step ? "w-6 bg-foreground" : i + 1 < step ? "w-1.5 bg-brand" : "w-1.5 bg-border")} />)}
            <span className="ml-1.5 text-[12px] tabular-nums text-muted-foreground">{step}/{STEPS.length}</span>
          </div>
        </div>

        <div className="flex-1 py-10">
          <div className="mb-3 flex items-center gap-2.5">
            <Mascot size={30} state={step === 3 ? "celebrate" : step === 2 ? "curious" : "happy"} />
            <span className="text-[12.5px] font-medium text-brand">Go live · {STEPS[step - 1]}</span>
          </div>
        <div key={step} className="animate-in fade-in slide-in-from-bottom-2 duration-300">
          {step === 1 && (
            <>
              <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em]">Connect your AWS account</h1>
              <p className="mt-2 text-[14.5px] text-muted-foreground">One click in AWS gives OpenSES a role to send through your SES. No keys to copy.</p>
              <details className="group mt-2 text-[13px]">
                <summary className="cursor-pointer list-none text-muted-foreground">New to AWS? <span className="font-medium text-foreground underline underline-offset-2">See the 10-minute path</span></summary>
                <ol className="mt-3 space-y-2 rounded-xl border border-border bg-white p-4">
                  {NEW_TO_AWS.map(([t, d], i) => (
                    <li key={t} className="flex gap-3"><span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-semibold ring-1 ring-border">{i + 1}</span><span><span className="font-medium">{t}.</span> <span className="text-muted-foreground">{d}</span></span></li>
                  ))}
                </ol>
                <a href="https://signin.aws.amazon.com/signup?request_type=register" target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-[12.5px] font-medium underline">Create an AWS account <ExternalLink size={11} /></a>
              </details>
              {options.length > 1 && (
                <Segmented value={method} onChange={setMethod} options={options} />
              )}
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

          {step === 2 && (
            <>
              <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em]">Where do you send from?</h1>
              <p className="mt-2 text-[14.5px] text-muted-foreground">Turn on one region to start; most people pick the one closest to their customers. Nothing you already have in SES is changed.</p>
              {sandboxRegions.length > 0 && <SandboxNotice regions={sandboxRegions.map(([id]) => id)} requested={prodRequested} onRequest={requestProduction} className="mt-5" />}
              {conn?.connection && !probe ? (
                <div className="mt-5 flex items-center gap-3 rounded-xl border border-border bg-white px-4 py-4">
                  <Loader2 size={16} className="animate-spin text-muted-foreground" />
                  <div><div className="text-[13.5px] font-medium">Checking SES in every region</div><div className="text-[12.5px] text-muted-foreground">About ten seconds.</div></div>
                </div>
              ) : (<>
              <div className="mt-5 divide-y divide-border overflow-hidden rounded-xl border border-border bg-white">
                {regionRows.filter(({ id: rid, p }) => allRegions || regions[rid] || conn?.regions.some((x) => x.id === rid && x.enabled) || (p && p.identities > 0) || POPULAR.includes(rid)).map(({ id: rid, label, p }) => {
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
                    <label key={rid} className={cn("flex items-center gap-3 px-4 py-2.5", unavailable ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-canvas")}>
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
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px]">
                {!allRegions && <button type="button" className="font-medium underline underline-offset-2" onClick={() => setAllRegions(true)}>Show all 22 regions</button>}
                <details className="text-muted-foreground"><summary className="fold w-fit cursor-pointer rounded outline-none hover:text-foreground">Sandbox, production and SES pricing</summary>
                  <div className="mt-2 space-y-2 rounded-xl border border-border bg-white p-4 text-[12.5px]">
                    <p>Sandbox and production are your AWS account's SES state in that region, as AWS reports it. In each region you turn on, OpenSES adds one configuration set, one SNS topic and one subscription, all named <span className="mono">openses-*</span>.</p>
                    <p><span className="font-medium">Check your SES pricing plan.</span> AWS accounts created recently start on the <span className="font-medium">Essentials</span> plan at $0.16 per 1,000 emails, which bundles tools OpenSES already gives you. The <span className="font-medium">à la carte</span> plan is $0.10 per 1,000 with the same sending. Switch under SES › Account dashboard › Pricing plan in the <a className="underline" href={`https://${enabledRegions[0]?.[0] ?? "us-east-1"}.console.aws.amazon.com/ses/home?region=${enabledRegions[0]?.[0] ?? "us-east-1"}#/account`} target="_blank" rel="noreferrer">AWS console</a>; it applies to the whole account. <a className="underline" href="https://aws.amazon.com/ses/pricing/" target="_blank" rel="noreferrer">Compare plans</a>.</p>
                  </div>
                </details>
              </div>
              </>)}
            </>
          )}

          {step === 3 && (
            <>
              <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em]">Add your domain</h1>
              <p className="mt-2 text-[14.5px] text-muted-foreground">The domain you send from. Once its DNS records verify, you're live.</p>
              <Segmented value={domainMode} onChange={setDomainMode} options={[
                { id: "new", title: "New domain", description: "We create the identity and show the DNS records.", icon: <Plus size={13} /> },
                { id: "import", title: `Import from SES${identities?.length ? ` · ${identities.length}` : ""}`, description: "Use an identity that already exists in SES.", icon: <Download size={13} /> },
              ]} />
              {domainMode === "import" && (
                <div className="mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border bg-white">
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
                <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_200px]">
                  <Field label="Domain" hint="Use a subdomain like mail.acme.com if your root domain already sends elsewhere."><Input value={newDomain} onChange={(e) => setNewDomain(e.target.value)} placeholder="mail.acme.com" className="h-10" /></Field>
                  <Field label="Region"><Select value={newRegion} onValueChange={setNewRegion}><SelectTrigger className="h-10"><SelectValue /></SelectTrigger><SelectContent>{enabledRegions.map(([id, l]) => <SelectItem key={id} value={id}>{l}</SelectItem>)}</SelectContent></Select></Field>
                </div>
              )}
              <details className="mt-3 text-[12.5px] text-muted-foreground"><summary className="fold w-fit cursor-pointer rounded outline-none hover:text-foreground">Several domains for the same people?</summary>
                <p className="mt-2 rounded-xl border border-border bg-white p-4">Contacts, inboxes and templates belong to a domain. If another domain reaches the same people (a second brand domain, a .io next to a .com), add it later as an <span className="font-medium">alias</span> of this one, not as a separate domain. Separate domains are for separate audiences, like <span className="mono">notify.acme.io</span> for app notifications next to <span className="mono">acme.com</span> for customers.</p>
              </details>
            </>
          )}


          <div className="mt-8 flex items-center gap-3">
            {step > 1 && <Button variant="ghost" onClick={() => setStep((s) => Math.max(1, s - 1))}><ArrowLeft size={14} /> Back</Button>}
            {step === 1 && connected && <Button size="lg" className="h-11 px-5" onClick={() => setStep(2)}>Continue <ArrowRight size={14} /></Button>}
            {step === 2 && <Button size="lg" className="h-11 px-5" onClick={enableRegions} disabled={!enabledRegions.length || !!enabling}>{enabling ? <Loader2 size={14} className="animate-spin" /> : null} Continue <ArrowRight size={14} /></Button>}
            {step === 3 && <Button size="lg" className="h-11 px-5" onClick={addDomain} disabled={busy || (domainMode === "import" ? !picked : !newDomain.includes("."))}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Globe size={14} />} Add domain</Button>}
          </div>
        </div>
        </div>
        <p className="text-[12px] text-muted-foreground">
          {import.meta.env.DEV && (
            <><button className="mr-2 rounded bg-amber-100 px-2 py-0.5 text-amber-800 underline" onClick={previewNext}>Local preview: skip this step</button> </>
          )}
          <button className="underline" onClick={() => navigate({ to: "/" })}>Back to the demo dashboard</button>
        </p>
      </div>
    </div>
  );
}

/** A small two- or three-way switch, used for the connect method and the domain source. */
function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { id: T; title: string; description?: string; icon?: React.ReactNode; badge?: string }[] }) {
  return (
    <div className="mt-5 grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-black/[0.045] p-1 text-[13px] sm:inline-grid" role="radiogroup">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} title={o.description} onClick={() => onChange(o.id)}
          className={cn("inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 font-medium outline-none transition-all duration-150 focus-visible:ring-2 focus-visible:ring-brand/40", value === o.id ? "bg-white text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.04)]" : "text-muted-foreground hover:text-foreground")}>
          {o.icon && <span className={cn(value === o.id && "text-brand")}>{o.icon}</span>}{o.title}
          {o.badge && <span className="rounded-full bg-brand-soft px-1.5 py-px text-[10.5px] font-medium text-brand">{o.badge}</span>}
        </button>
      ))}
    </div>
  );
}
