import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, Bar, BarChart } from "recharts";
import { ArrowUpRight, Send, Inbox, Check, X, Globe, KeyRound, Webhook, Mail } from "lucide-react";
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
  if (!domain) return null;
  const missing = domain.records.filter((r) => r.status !== "ok");
  return (
    <Page>
      <PageHeader title={domain.name} description="This domain is not verified yet, so nothing can be sent from it." />
      <Section title="Finish verification">
        <ol className="divide-y divide-border">
          {[
            ["Add the DNS records", `${missing.length} of ${domain.records.length} records are still missing at your DNS provider.`, true],
            ["Wait for SES to see them", "Usually minutes, up to 72 hours. We check every 10 minutes.", false],
            ["Send a test email", "Then come back here for numbers.", false],
          ].map(([t, d, now], i) => (
            <li key={t as string} className="flex items-start gap-3 px-5 py-3.5">
              <span className={cn("mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold", now ? "bg-foreground text-white" : "bg-muted text-muted-foreground")}>{i + 1}</span>
              <div><div className="text-[13.5px] font-medium">{t}</div><div className="text-[12.5px] text-muted-foreground">{d}</div></div>
            </li>
          ))}
        </ol>
        <div className="flex justify-end border-t border-border px-5 py-3"><Button asChild><Link to="/domains/$id" params={{ id: domain.id }}>Open DNS records <ArrowUpRight size={14} /></Link></Button></div>
      </Section>
    </Page>
  );
}
