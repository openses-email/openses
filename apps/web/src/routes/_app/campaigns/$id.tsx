import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowLeft, Pencil, Copy, XCircle, FlaskConical, Loader2, Check, Clock, Send, Search } from "lucide-react";
import { toast } from "sonner";
import { api, SPEEDS, speedPerHour, sendDuration, myEmail } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { num, dateTime, relative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FeatureNotice } from "@/lib/extensions";
import { Page, PageTabs, Section, Loading, Kv, CardList, CardRow } from "@/components/page";
import { DefaultAvatar } from "@/components/avatar";
import { Pager } from "@/components/pager";
import type { RecipientFilter } from "@/lib/types";
import { Pill, StatusBadge } from "@/components/status";
import { ConfirmDialog, Field, DialogActions } from "@/components/form";
import { BroadcastEditor } from "@/components/broadcast-editor";
import { EmailPreview } from "@/components/email-preview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export const Route = createFileRoute("/_app/campaigns/$id")({
  validateSearch: (s: Record<string, unknown>): { edit?: boolean } => ({ edit: s.edit === true ? true : undefined }),
  component: BroadcastDetail,
});

const TONE = { draft: "neutral", scheduled: "amber", sending: "blue", sent: "brand", canceled: "rose" } as const;
const RECIPIENT_TABS: { id: RecipientFilter; label: string }[] = [
  { id: "scheduled", label: "Scheduled" }, { id: "sent", label: "In flight" }, { id: "delivered", label: "Delivered" },
  { id: "opened", label: "Opened" }, { id: "clicked", label: "Clicked" }, { id: "bounced", label: "Bounced" }, { id: "failed", label: "Failed" },
];
const pctOf = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : "—");
const speedLabel = (speed: string, recipients: number) => { const base = SPEEDS.find((x) => x.id === speed)?.label.split(" ·")[0] ?? speed; const ph = speedPerHour(speed as never, recipients); return ph ? `${base} · ${num(Math.round(ph))}/hour` : `${base} · SES max rate`; };

function BroadcastDetail() {
  const { id } = Route.useParams();
  const { edit } = Route.useSearch();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { id: domainId } = useDomain();
  const q = useQuery({ queryKey: ["broadcast", id], queryFn: () => api.broadcast(id), refetchInterval: (x) => (x.state.data?.status === "sending" ? 2000 : false) });
  const b = q.data;
  const did = b?.domainId ?? domainId;
  const segments = useQuery({ queryKey: ["segments", did], queryFn: () => api.segments(did), enabled: !!b });
  const topics = useQuery({ queryKey: ["topics", did], queryFn: () => api.topics(did), enabled: !!b });
  const [tab, setTab] = useState<"email" | "recipients">("email");
  const [rf, setRf] = useState<{ q?: string; status?: RecipientFilter; sender?: string; page: number }>({ page: 1 });
  const filterBy = (patch: Partial<typeof rf>) => setRf((x) => ({ ...x, page: 1, ...patch }));
  // One page at a time; refreshed every few seconds while sending so the statuses stay current.
  const recipients = useQuery({ queryKey: ["broadcastRecipients", id, rf], queryFn: () => api.broadcastRecipients(id, rf), enabled: !!b && b.status !== "draft", placeholderData: (p) => p, refetchInterval: b?.status === "sending" ? 5000 : b?.status === "sent" && Date.now() - new Date(b.sentAt ?? 0).getTime() < 120_000 ? 5000 : false });
  const [cancel, setCancel] = useState(false);
  const [testOpen, setTestOpen] = useState(false);
  const [testTo, setTestTo] = useState(myEmail);
  const invalidate = () => { qc.invalidateQueries({ queryKey: ["broadcast", id] }); qc.invalidateQueries({ queryKey: ["broadcasts"] }); };
  const cancelM = useMutation({ mutationFn: () => api.cancelBroadcast(id), onSuccess: () => { invalidate(); setCancel(false); toast.success("Campaign canceled"); } });
  const dup = useMutation({ mutationFn: () => api.duplicateBroadcast(id), onSuccess: (n) => { invalidate(); navigate({ to: "/campaigns/$id", params: { id: n.id }, search: { edit: true } }); toast.success("Duplicated as a draft"); } });
  const test = useMutation({ mutationFn: () => api.sendBroadcastTest(id, testTo), onSuccess: () => { setTestOpen(false); toast.success(`Test sent to ${testTo}`); } });
  if (!b) return <Page><Loading /></Page>;

  if (edit && b.status === "draft") {
    return (
      <Page wide>
        <Button asChild variant="ghost" size="sm" className="-ml-2 mb-4 h-8 text-muted-foreground"><Link to="/campaigns/$id" params={{ id }} search={{ edit: undefined }}><ArrowLeft size={14} /> {b.name || "Draft"}</Link></Button>
        <h1 className="mb-6 text-[22px] font-semibold tracking-[-0.02em]">Edit draft</h1>
        <BroadcastEditor key={b.id} domainId={did} initial={b} />
      </Page>
    );
  }

  const seg = segments.data?.find((s) => s.id === b.segmentId);
  const topic = topics.data?.find((t) => t.id === b.topicId);
  const steps = [
    { label: "Created", at: b.createdAt, done: true },
    b.status === "canceled" ? { label: "Canceled", at: undefined, done: true, bad: true }
      : b.status === "draft" ? { label: "Not sent yet", at: undefined, done: false }
      : b.status === "scheduled" ? { label: "Scheduled", at: b.scheduledFor, done: true, pending: true }
      : { label: "Sending started", at: b.sentAt, done: true },
    ...(b.status === "sent" ? [{ label: "Finished", at: b.sentAt ? new Date(new Date(b.sentAt).getTime() + Math.ceil(b.recipients / 14) * 1000).toISOString() : undefined, done: true }] : b.status === "sending" ? [{ label: "Finishing…", at: undefined, done: false }] : []),
  ];

  return (
    <Page wide>
      <FeatureNotice feature="Campaigns" />
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-4 h-8 text-muted-foreground"><Link to="/campaigns" search={{}}><ArrowLeft size={14} /> Campaigns</Link></Button>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5"><h1 className="truncate text-[20px] font-semibold tracking-[-0.02em]">{b.name || "Untitled"}</h1><Pill tone={TONE[b.status]}>{b.status}</Pill></div>
          <p className="mt-1 text-[13.5px]">“{b.subject}”{b.preheader && <span className="text-muted-foreground"> · {b.preheader}</span>}</p>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">From {b.senders.length} address{b.senders.length === 1 ? "" : "es"}{b.replyTo && `, replies to ${b.replyTo}`} · to {seg ? seg.name : "everyone"} subscribed to {topic?.name ?? "—"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {b.status === "draft" && <Button size="sm" asChild><Link to="/campaigns/$id" params={{ id }} search={{ edit: true }}><Pencil size={13} /> Edit</Link></Button>}
          {b.status === "scheduled" && <Button variant="outline" size="sm" className="text-rose hover:text-rose" onClick={() => setCancel(true)}><XCircle size={13} /> Cancel</Button>}
          <Button variant="outline" size="sm" onClick={() => setTestOpen(true)}><FlaskConical size={13} /> Send test</Button>
          <Button variant="outline" size="sm" onClick={() => dup.mutate()} disabled={dup.isPending}>{dup.isPending ? <Loader2 size={13} className="animate-spin" /> : <Copy size={13} />} Duplicate</Button>
        </div>
      </div>

      {b.status === "sending" && <div className="mb-4 flex items-center gap-2 rounded-lg border border-blue/30 bg-blue-soft px-4 py-2.5 text-[13px]"><Loader2 size={14} className="animate-spin text-blue" /> Sending {num(b.recipients)} emails across {b.senders.length} address{b.senders.length === 1 ? "" : "es"} at {speedLabel(b.speed, b.recipients)} · {sendDuration(b.speed, b.recipients)}.</div>}

      <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {/* Rates are of the emails sent so far, so they mean the same thing mid-send and after. */}
        {([["Recipients", num(b.recipients), b.sent < b.recipients ? `${pctOf(b.sent, b.recipients)} sent` : null], ["Delivered", num(b.delivered), pctOf(b.delivered, b.sent)], ["Opened", num(b.opened), pctOf(b.opened, b.sent)], ["Clicked", num(b.clicked), pctOf(b.clicked, b.sent)], ["Unsubscribed", num(b.unsubscribed), pctOf(b.unsubscribed, b.sent)], ["Bounced", num(b.bounced), pctOf(b.bounced, b.sent)]] as const).map(([l, v, p]) => (
          <div key={l} className="frame p-4"><div className="text-[12px] font-medium text-muted-foreground">{l}</div><div className="mt-1.5 flex items-baseline gap-2"><span className="text-[22px] font-semibold tracking-[-0.02em]">{b.status === "sent" || b.status === "sending" || l === "Recipients" ? v : "—"}</span>{p && b.sent > 0 && (b.status === "sent" || b.status === "sending") && <span className="text-[12px] text-muted-foreground">{p}</span>}</div></div>
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          <PageTabs value={tab} onChange={setTab} tabs={[{ id: "email", label: "Email" }, { id: "recipients", label: "Recipients", count: b.status === "draft" ? null : b.recipients }]} />
          {tab === "email" && <Section title="Content">
            {/* Untrusted HTML never goes into the dashboard's own page: a frame that cannot run scripts. */}
            <EmailPreview html={b.html} empty="No content yet." initialDevice="desktop" />
          </Section>}
          {tab === "recipients" && <Section title="Recipients" description={b.status === "draft" ? "Computed when the campaign is sent." : `${num(b.recipients)} contacts, with each one's own email status`}>
            {b.status === "draft" ? <div className="px-5 py-6 text-[13px] text-muted-foreground">The segment and topic are evaluated at send time, so late unsubscribes are honored.</div> : (
              <>
                <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
                  <div className="relative w-full sm:w-[240px]">
                    <Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
                    <Input defaultValue={rf.q ?? ""} placeholder="Search name or address" className="h-8 pl-9 text-[13px]" onKeyDown={(e) => { if (e.key === "Enter") filterBy({ q: (e.target as HTMLInputElement).value.trim() || undefined }); }} />
                  </div>
                  {b.senders.length > 1 && (
                    <select value={rf.sender ?? ""} onChange={(e) => filterBy({ sender: e.target.value || undefined })} className="h-8 max-w-full rounded-md border border-border bg-background px-2 text-[12.5px]" aria-label="Sent from">
                      <option value="">All senders</option>
                      {b.senders.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  )}
                  {(rf.q || rf.sender || rf.status) && <button className="text-[12.5px] text-muted-foreground hover:text-foreground" onClick={() => setRf({ page: 1 })}>Clear</button>}
                </div>
                <div className="flex gap-1 overflow-x-auto border-b border-border px-4 py-2">
                  {([[undefined, "All", recipients.data?.counts.all], ...RECIPIENT_TABS.map((t) => [t.id, t.label, recipients.data?.counts[t.id]] as const)] as const).map(([k, label, n]) => (
                    <button key={label} onClick={() => filterBy({ status: k })} className={cn("shrink-0 rounded-md px-2.5 py-1 text-[12.5px]", rf.status === k ? "bg-foreground text-white" : "text-muted-foreground hover:bg-canvas hover:text-foreground")}>
                      {label}{n !== undefined && <span className="ml-1.5 opacity-70">{num(n)}</span>}
                    </button>
                  ))}
                </div>
                {!recipients.data ? <Loading rows={3} /> : recipients.data.rows.length === 0 ? <div className="px-5 py-6 text-[13px] text-muted-foreground">{rf.q || rf.sender || rf.status ? "No recipients match." : "Per-recipient status appears as SES reports it."}</div> : (
                  <CardList inset className={cn(recipients.isPlaceholderData && "opacity-60")}>
                    {recipients.data.rows.map((r) => {
                      const shown = r.name?.trim() || r.email;
                      const sub = [shown !== r.email ? r.email : null, r.sender ? `from ${r.sender}` : null].filter(Boolean).join(" · ");
                      return (
                        <CardRow
                          key={r.contactId}
                          inset
                          onClick={() => r.emailId ? navigate({ to: "/emails/$id", params: { id: r.emailId } }) : navigate({ to: "/contacts/$id", params: { id: r.contactId } })}
                          leading={<DefaultAvatar seed={r.email.toLowerCase()} className="h-8 w-8 bg-muted" />}
                          title={shown}
                          badges={<StatusBadge status={r.status} />}
                          subtitle={sub || undefined}
                        />
                      );
                    })}
                  </CardList>
                )}
                {recipients.data && <Pager page={recipients.data.page} total={recipients.data.total} pageSize={recipients.data.pageSize} onPage={(page) => setRf((x) => ({ ...x, page }))} />}
              </>
            )}
          </Section>}
        </div>
        <div className="space-y-4">
          <Section title="Timeline">
            <ol className="space-y-3 px-5 py-4">
              {steps.map((s, i) => (
                <li key={i} className="flex items-start gap-3">
                  <span className={cn("mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full", "bad" in s && s.bad ? "bg-rose-soft text-rose" : "pending" in s && s.pending ? "bg-amber-soft text-amber" : s.done ? "bg-brand-soft text-brand" : "bg-muted text-muted-foreground")}>{"bad" in s && s.bad ? <XCircle size={12} /> : "pending" in s && s.pending ? <Clock size={12} /> : s.done ? <Check size={12} /> : <Send size={11} />}</span>
                  <div><div className="text-[13px] font-medium">{s.label}</div>{s.at && <div className="text-[12px] text-muted-foreground">{dateTime(s.at)}{"pending" in s && s.pending && ` · ${relative(s.at)}`}</div>}</div>
                </li>
              ))}
            </ol>
          </Section>
          <Section title="Sending">
            <div className="divide-y divide-border px-5">
              <div className="py-2.5 text-[13.5px]"><div className="mb-1.5 text-muted-foreground">Senders</div><div className="flex flex-wrap gap-1">{b.senders.length ? b.senders.map((a) => <span key={a} className="mono rounded bg-muted px-1.5 py-0.5 text-[11.5px]">{a}</span>) : <span className="text-muted-foreground">—</span>}</div></div>
              <Kv k="Speed" v={speedLabel(b.speed, b.recipients) + (b.senders.length > 1 ? ` across ${b.senders.length} addresses` : "")} />
              <Kv k="Duration" v={sendDuration(b.speed, b.recipients)} />
              <Kv k="Reply-to" v={b.replyTo || "each sender's inbox"} />
            </div>
          </Section>
          <Section title="Details">
            <div className="divide-y divide-border px-5">
              <Kv k="Segment" v={seg ? <Link to="/segments/$id" params={{ id: seg.id }} className="underline">{seg.name}</Link> : "Everyone subscribed"} />
              <Kv k="Topic" v={topic?.name ?? "—"} />
              <Kv k="Template" v={b.templateId ?? "inline HTML"} mono />
              <Kv k="Id" v={b.id} mono />
            </div>
          </Section>
        </div>
      </div>

      <ConfirmDialog open={cancel} onOpenChange={setCancel} title="Cancel this campaign?" description={`It was going out ${b.scheduledFor ? dateTime(b.scheduledFor) : "soon"}. It stays here as canceled; duplicate it to send later.`} label="Cancel campaign" onConfirm={() => cancelM.mutate()} busy={cancelM.isPending} />
      <Dialog open={testOpen} onOpenChange={setTestOpen}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader><DialogTitle>Send a test</DialogTitle><DialogDescription>Rendered with sample contact data, subject prefixed with [TEST].</DialogDescription></DialogHeader>
          <Field label="To"><Input value={testTo} onChange={(e) => setTestTo(e.target.value)} className="h-9" /></Field>
          <DialogActions onCancel={() => setTestOpen(false)} onSubmit={() => test.mutate()} label="Send test" busy={test.isPending} disabled={!testTo.includes("@")} />
        </DialogContent>
      </Dialog>
    </Page>
  );
}
