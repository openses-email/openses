import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, Bar, BarChart } from "recharts";
import { ArrowUpRight, Send, Inbox, Check, X, Globe, KeyRound, Webhook, Mail, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Mascot } from "@/components/mascot";
import { api } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { compact, num, pct, relative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Page, PageHeader, Section, Stat, Loading, EmptyNote } from "@/components/page";
import { EventIcon, Dot, Pill } from "@/components/status";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_app/")({ component: Overview });

function Overview() {
  const { id: domainId, domain } = useDomain();
  const stats = useQuery({ queryKey: ["stats", domainId], queryFn: () => api.stats(domainId), enabled: !!domainId });
  const ov = useQuery({ queryKey: ["overview", domainId], queryFn: () => api.overview(domainId), enabled: !!domainId });
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const s = stats.data, o = ov.data;
  const days = o?.days.map((d) => ({ ...d, label: new Date(d.day).toLocaleDateString("en-US", { month: "short", day: "numeric" }) })) ?? [];
  const r = o?.region;

  if (domain && domain.status !== "verified") return <PendingDomain />;

  return (
    <Page wide>
      <PageHeader
        title={`Good afternoon, ${me.data?.user.name.split(" ")[0] ?? ""}`}
        description={<>Last 7 days on <span className="mono text-foreground">{domain?.name}</span>, compared to the 7 before.</>}
        actions={<>
          <Button variant="outline" asChild><Link to="/mailbox"><Inbox size={14} /> Mailbox{s?.unread ? ` · ${s.unread}` : ""}</Link></Button>
          <Button asChild><Link to="/emails" search={{ compose: true }}><Send size={14} /> Send an email</Link></Button>
        </>}
      />

      <Checklist domainId={domainId} />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Emails sent" value={s ? compact(s.sent) : "…"} delta={s?.sentDelta} />
        <Stat label="Delivered" value={s ? pct(s.deliveredRate) : "…"} delta={s?.deliveredDelta} hint="of sent" />
        <Stat label="Opened" value={s ? pct(s.openRate) : "…"} delta={s?.openDelta} hint={domain?.tracking ? "of delivered" : "tracking is off for this domain"} />
        <Stat label="Bounce rate" value={s ? pct(s.bounceRate, 2) : "…"} delta={s?.bounceDelta} invert hint={s ? `${s.complaints} complaints` : undefined} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Section title="Volume" description="Sent and delivered per day">
          {o ? (
            <div className="h-[260px] p-4 pt-5">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={days} margin={{ left: -14, right: 6, top: 4, bottom: 0 }}>
                  <defs>
                    <linearGradient id="g1" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--brand)" stopOpacity={0.18} /><stop offset="100%" stopColor="var(--brand)" stopOpacity={0} /></linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="0" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} interval={1} />
                  <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickFormatter={(v) => compact(v)} />
                  <Tooltip cursor={{ stroke: "var(--border)" }} contentStyle={{ borderRadius: 10, border: "1px solid var(--border)", fontSize: 12, boxShadow: "0 4px 16px rgba(0,0,0,0.06)" }} formatter={(v) => num(Number(v))} />
                  <Area type="monotone" dataKey="sent" stroke="var(--foreground)" strokeWidth={1.5} fill="transparent" />
                  <Area type="monotone" dataKey="delivered" stroke="var(--brand)" strokeWidth={1.5} fill="url(#g1)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : <Loading rows={4} />}
        </Section>

        <Section title="Reputation" description={r ? `SES ${r.id}, refreshed ${relative(new Date(Date.now() - 4 * 60_000).toISOString())}` : undefined} actions={<Link to="/settings" search={{ tab: "aws" }} className="text-[12.5px] text-muted-foreground hover:text-foreground">Details</Link>}>
          {r && (
            <div className="divide-y divide-border">
              <div className="flex items-center gap-3 px-5 py-3">
                <Dot ok={r.sandbox ? "pending" : r.bounceRate < 2 && r.complaintRate < 0.08} />
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-medium">{r.label} <span className="ml-1 text-[12px] font-normal text-muted-foreground">{r.sandbox ? "Sandbox" : "Production"}</span></div>
                  <div className="text-[12px] text-muted-foreground">{num(r.sentToday)} / {num(r.quotaPerDay)} sent today · {r.maxRate}/s</div>
                </div>
              </div>
              <div className="grid grid-cols-3 divide-x divide-border text-center">
                {[["Bounce rate", `${r.bounceRate.toFixed(2)}%`, r.bounceRate < 2], ["Complaint rate", `${r.complaintRate.toFixed(2)}%`, r.complaintRate < 0.08], ["Suppressed", num(r.suppressed), true]].map(([l, v, ok]) => (
                  <div key={l as string} className="px-3 py-3"><div className={cn("text-[16px] font-semibold", !ok && "text-rose")}>{v}</div><div className="text-[11.5px] text-muted-foreground">{l}</div></div>
                ))}
              </div>
              <div className="px-5 py-3 text-[12.5px] text-muted-foreground">
                DKIM <Pill tone="brand" className="mx-1">{domain?.dkim}</Pill> MAIL FROM <Pill tone={domain?.mailFrom === "verified" ? "brand" : "amber"} className="mx-1">{domain?.mailFrom?.replace("_", " ")}</Pill> DMARC <Pill tone={domain?.dmarc === "ok" ? "brand" : "amber"} className="mx-1">{domain?.dmarc}</Pill>
              </div>
              {r.sandbox && (
                <div className="flex items-center justify-between gap-3 bg-amber-soft/60 px-5 py-3 text-[12.5px]">
                  <span>{r.id} is still in the SES sandbox: 200 emails a day, verified recipients only.</span>
                  <Link to="/settings" search={{ tab: "aws" }} className="shrink-0 font-medium text-amber hover:underline">Request production <ArrowUpRight size={12} className="inline" /></Link>
                </div>
              )}
            </div>
          )}
        </Section>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_1fr]">
        <Section title="Recent activity" actions={<Link to="/emails" className="text-[12.5px] text-muted-foreground hover:text-foreground">All emails</Link>}>
          <ul className="divide-y divide-border">
            {o?.activity.map((a) => (
              <li key={a.id} className="flex items-center gap-3 px-5 py-2.5">
                <EventIcon type={a.type === "broadcast" ? "delivery" : a.type} size="sm" />
                <span className="min-w-0 flex-1 truncate text-[13px]">{a.text}</span>
                <span className="shrink-0 text-[12px] text-muted-foreground">{relative(a.at)}</span>
              </li>
            ))}
            {o && o.activity.length === 0 && <li><EmptyNote title="Nothing yet on this domain" hint="Sent emails and their events will show up here." /></li>}
          </ul>
        </Section>

        <Section title="Bounces and complaints" description="Per day, last 14 days">
          {o ? (
            <div className="h-[220px] p-4 pt-5">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={days} margin={{ left: -22, right: 6, top: 4, bottom: 0 }} barGap={2}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} interval={1} />
                  <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} />
                  <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={{ borderRadius: 10, border: "1px solid var(--border)", fontSize: 12 }} />
                  <Bar dataKey="bounced" fill="var(--rose)" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="complained" fill="var(--amber)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : <Loading rows={3} />}
        </Section>
      </div>
    </Page>
  );
}

function Checklist({ domainId }: { domainId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["checklist", domainId], queryFn: () => api.checklist(domainId), enabled: !!domainId });
  const dismiss = useMutation({ mutationFn: api.dismissChecklist, onSuccess: () => qc.invalidateQueries({ queryKey: ["checklist"] }) });
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const c = q.data;
  if (!c || c.dismissed) return null;
  const items = [
    { ok: c.domainVerified, label: "Verify the domain", to: "/domains", icon: Globe },
    { ok: c.apiKey, label: "Create an API key", to: "/api", icon: KeyRound },
    { ok: c.firstEmail, label: "Send the first email", to: "/emails", icon: Mail },
    { ok: c.webhook, label: "Add a webhook", to: "/webhooks", icon: Webhook },
    ...(me.data?.account.modules.inbox === false ? [] : [{ ok: c.inbox, label: "Create an inbox", to: "/mailbox", icon: Inbox }]),
  ];
  const done = items.filter((i) => i.ok).length;
  if (done === items.length) return null;
  return (
    <div className="frame mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 px-5 py-3">
      <div className="text-[13px] font-medium">Getting started <span className="ml-1 text-muted-foreground">{done}/{items.length}</span></div>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5">
        {items.map((i) => (
          <Link key={i.label} to={i.to} className={cn("flex items-center gap-1.5 text-[12.5px]", i.ok ? "text-muted-foreground line-through" : "text-foreground hover:underline")}>
            <span className={cn("inline-flex h-4 w-4 items-center justify-center rounded-full", i.ok ? "bg-brand text-white" : "border border-border")}>{i.ok && <Check size={10} />}</span>{i.label}
          </Link>
        ))}
      </div>
      <button className="ml-auto text-muted-foreground hover:text-foreground" onClick={() => dismiss.mutate()}><X size={14} /></button>
    </div>
  );
}

function PendingDomain() {
  const { domain } = useDomain();
  const qc = useQueryClient();
  const check = useMutation({
    mutationFn: () => api.verifyDomain(domain!.id),
    onSuccess: (d) => { qc.invalidateQueries({ queryKey: ["domains"] }); toast(d.status === "verified" ? "Verified. You can send now." : "Not yet. We keep checking every 10 minutes."); },
    onError: () => toast.error("Couldn't reach AWS to check. Try again in a moment."),
  });
  if (!domain) return null;
  const total = domain.records.length;
  const found = domain.records.filter((r) => r.status === "ok").length;
  const allFound = found === total;
  // Where the person is: adding records, then waiting for Amazon, then sending.
  const now = allFound ? 1 : 0;
  const steps = [
    { title: "Add the DNS records", body: allFound ? `All ${total} records are in place.` : `${found} of ${total} found. Copy the rest to your DNS provider.` },
    { title: "Amazon confirms them", body: "Usually a few minutes, sometimes up to 72 hours. We check every 10 minutes, so you can leave this page." },
    { title: "Send your first email", body: "From the API, SMTP or a campaign. Your numbers show up here." },
  ];
  const checked = domain.lastCheckedAt ? relative(domain.lastCheckedAt) : null;
  return (
    <Page>
      <div className="mx-auto max-w-[680px] py-6">
        <div className="flex flex-col items-center text-center">
          <Mascot size={72} state={allFound ? "working" : "curious"} dot="none" />
          <span className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-amber-soft px-2.5 py-1 text-[12px] font-medium text-amber">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber" />{allFound ? "Waiting for Amazon" : "Waiting for DNS"}
          </span>
          <h1 className="mt-3 text-[26px] font-semibold tracking-[-0.02em]">Almost ready to send from {domain.name}</h1>
          <p className="mt-2 max-w-[460px] text-[14.5px] leading-[1.6] text-muted-foreground">
            {allFound ? "Your records are in. Amazon is confirming them, and this page turns into your dashboard as soon as it does." : "Add a few DNS records so Amazon knows the domain is yours. It takes about five minutes."}
          </p>
        </div>

        <ol className="relative mt-9">
          {steps.map((s, i) => {
            const done = i < now;
            const current = i === now;
            return (
              <li key={s.title} className="relative flex gap-4 pb-7 last:pb-0">
                {i < steps.length - 1 && <span aria-hidden className={cn("absolute left-[13px] top-8 h-[calc(100%-28px)] w-px", done ? "bg-brand" : "bg-border")} />}
                <span className={cn("relative z-10 mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold",
                  done ? "bg-brand text-white" : current ? "bg-brand-soft text-brand ring-2 ring-brand" : "bg-muted text-muted-foreground")}>
                  {done ? <Check size={14} strokeWidth={2.5} /> : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div className={cn("text-[15px] font-medium", !done && !current && "text-muted-foreground")}>{s.title}</div>
                  <div className="mt-0.5 text-[13.5px] leading-[1.55] text-muted-foreground">{s.body}</div>
                  {i === 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {domain.records.map((r, k) => (
                        <span key={k} className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[12px]",
                          r.status === "ok" ? "border-brand/25 bg-brand-soft text-brand" : r.status === "wrong" ? "border-rose/30 bg-rose-soft text-rose" : "border-border bg-background text-muted-foreground")}>
                          {r.status === "ok" ? <Check size={11} strokeWidth={2.5} /> : <span className="h-1.5 w-1.5 rounded-full bg-current opacity-60" />}
                          {r.purpose} <span className="opacity-60">{r.type}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>

        <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
          <Button size="lg" asChild><Link to="/domains/$id" params={{ id: domain.id }}>{allFound ? "View DNS records" : "Open DNS records"} <ArrowUpRight size={15} /></Link></Button>
          <Button size="lg" variant="outline" onClick={() => check.mutate()} disabled={check.isPending}>
            {check.isPending ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Check now
          </Button>
        </div>
        {checked && <p className="mt-3 text-center text-[12px] text-muted-foreground">Last checked {checked}</p>}
      </div>
    </Page>
  );
}
