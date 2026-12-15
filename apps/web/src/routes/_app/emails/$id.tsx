import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowLeft, Copy, RotateCcw, Ban, Loader2, Paperclip } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { dateTime, time } from "@/lib/format";
import { Page, Section, Kv, Loading, EmptyNote } from "@/components/page";
import { StatusBadge, EventIcon, EVENT_META, Pill, TagChip } from "@/components/status";
import { ConfirmDialog } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { formatSize } from "@/components/attachments";
import { EmailPreview } from "@/components/email-preview";

export const Route = createFileRoute("/_app/emails/$id")({ component: EmailDetail });

const SOURCE_LABEL: Record<string, string> = { api: "API", dashboard: "Dashboard", sequence: "Automation", broadcast: "Campaign", inbox: "Inbox reply" };

function EmailDetail() {
  const { id } = Route.useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { domain } = useDomain();
  const q = useQuery({ queryKey: ["email", id], queryFn: () => api.email(id) });
  const deliveries = useQuery({ queryKey: ["emailDeliveries", id], queryFn: () => api.webhookDeliveriesFor(id) });
  const [view, setView] = useState<"html" | "text">("html");
  const [cancel, setCancel] = useState(false);
  const resend = useMutation({ mutationFn: () => api.resendEmail(id), onSuccess: (e) => { qc.invalidateQueries({ queryKey: ["emails"] }); toast.success("Resent as a new email", { description: e.id }); navigate({ to: "/emails/$id", params: { id: e.id } }); } });
  const doCancel = useMutation({ mutationFn: () => api.cancelEmail(id), onSuccess: () => { setCancel(false); qc.invalidateQueries({ queryKey: ["email", id] }); qc.invalidateQueries({ queryKey: ["emails"] }); toast.success("Scheduled send canceled"); } });
  const e = q.data;
  if (q.isLoading) return <Page><Loading /></Page>;
  if (!e) return <Page><div className="text-muted-foreground">Email not found.</div></Page>;
  const dname = domain?.name ?? e.from.split("@")[1];
  const copy = (v: string) => { navigator.clipboard?.writeText(v); toast.success("Copied"); };

  return (
    <Page wide>
      <div className="mb-5 flex items-center gap-3">
        <Button asChild variant="ghost" size="sm" className="-ml-2 h-8 text-muted-foreground"><Link to="/emails" search={{}}><ArrowLeft size={14} /> Emails</Link></Button>
      </div>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="truncate text-[20px] font-semibold tracking-[-0.02em]">{e.subject}</h1>
            <StatusBadge status={e.status} />
          </div>
          <p className="mt-1 text-[13.5px] text-muted-foreground">{e.from} → <span className="text-foreground">{e.to}</span>{e.cc && <> · cc <span className="text-foreground">{e.cc}</span></>}{e.bcc && <> · bcc <span className="text-foreground">{e.bcc}</span></>} · {e.status === "scheduled" && e.scheduledFor ? `scheduled for ${dateTime(e.scheduledFor)}` : dateTime(e.createdAt)}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => copy(e.id)}><Copy size={13} /> Copy id</Button>
          {e.status === "scheduled" ? (
            <Button variant="outline" size="sm" className="text-rose hover:text-rose" onClick={() => setCancel(true)}><Ban size={13} /> Cancel send</Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => resend.mutate()} disabled={resend.isPending}>{resend.isPending ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} />} Resend</Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Section title="Content" actions={
            <Tabs value={view} onValueChange={(v) => setView(v as typeof view)}>
              <TabsList className="h-7">{(["html", "text"] as const).map((v) => <TabsTrigger key={v} value={v} className="h-6 px-2.5 text-[12px] uppercase">{v}</TabsTrigger>)}</TabsList>
            </Tabs>
          }>
            <Tabs value={view}>
              {/* The body is untrusted (an API key or a contact field wrote it): shown in a frame that cannot run scripts. */}
              <TabsContent value="html">{e.html ? <EmailPreview html={e.html} initialDevice="desktop" /> : <p className="p-6 text-[13px] text-muted-foreground">No HTML part.</p>}</TabsContent>
              <TabsContent value="text" className="p-6">{e.text ? <pre className="mono text-[12.5px] leading-relaxed whitespace-pre-wrap">{e.text}</pre> : <p className="text-[13px] text-muted-foreground">No text part.</p>}</TabsContent>
            </Tabs>
          </Section>

          {e.attachments.length > 0 && (
            <Section title="Attachments" description="Sent with this email. OpenSES keeps the name, type and size, not the file.">
              <ul className="divide-y divide-border">
                {e.attachments.map((a, i) => (
                  <li key={i} className="flex items-center gap-3 px-5 py-2.5 text-[13px]">
                    <Paperclip size={13} className="text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{a.filename}</span>
                    <span className="mono text-[11.5px] text-muted-foreground">{a.contentType}</span>
                    <span className="w-16 text-right text-[12px] text-muted-foreground">{formatSize(a.size)}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

        </div>

        <div className="space-y-4">
          <Section title="Timeline" description="What happened to this email, from SES">
            {e.events.length === 0 ? <div className="px-5 py-6 text-[13px] text-muted-foreground">{e.status === "scheduled" && e.scheduledFor ? `Scheduled for ${dateTime(e.scheduledFor)}. Nothing has happened yet.` : e.status === "canceled" ? "Canceled before sending." : "No events yet."}</div> : (
              <ol className="relative px-5 py-2">
                {e.events.map((ev, i) => (
                  <li key={ev.id} className="relative flex gap-3 py-2.5">
                    {i < e.events.length - 1 && <span className="absolute top-9 left-[13px] h-[calc(100%-14px)] w-px bg-border" />}
                    <EventIcon type={ev.type} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-[13.5px] font-medium">{ev.automatic ? "Automatic open" : EVENT_META[ev.type].label}</span>
                        <span className="shrink-0 text-[12px] text-muted-foreground tabular-nums">{time(ev.at)}</span>
                      </div>
                      {ev.automatic && <div className="mt-0.5 text-[12px] text-muted-foreground">The receiving mail server checked the images on arrival. Not counted as opened.</div>}
                      {ev.detail && <div className={cn("mono mt-0.5 break-all text-[11px] text-muted-foreground", (ev.type === "bounce" || ev.type === "complaint" || ev.type === "reject") && "text-rose")}>{ev.detail}</div>}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Section>
          <Section title="Details">
            <div className="divide-y divide-border px-5">
              <Kv k="ID" v={<span className="inline-flex items-center gap-1">{e.id}<button onClick={() => copy(e.id)} className="text-muted-foreground hover:text-foreground"><Copy size={12} /></button></span>} mono />
              <Kv k="Message-ID" v={<span className="inline-flex items-center gap-1">{e.messageId.slice(0, 24) + "…"}<button onClick={() => copy(e.messageId)} className="text-muted-foreground hover:text-foreground"><Copy size={12} /></button></span>} mono />
              <Kv k="Region" v={e.region} mono />
              <Kv k="Domain" v={dname} mono />
              <Kv k="API key" v={e.apiKey} />
              <Kv k="Tag" v={e.tag ? <TagChip tag={e.tag} /> : "—"} />
              <Kv k="Source" v={
                e.source === "sequence" && e.sourceRef ? <Link to="/automations/$id" params={{ id: e.sourceRef }} className="underline">Automation</Link>
                : e.source === "broadcast" && e.sourceRef ? <Link to="/campaigns/$id" params={{ id: e.sourceRef }} className="underline">Campaign</Link>
                : SOURCE_LABEL[e.source]
              } />
              {e.replyTo && <Kv k="Reply-to" v={e.replyTo} mono />}
              {e.attachments.length > 0 && <Kv k="Attachments" v={`${e.attachments.length} · ${formatSize(e.attachments.reduce((a, x) => a + x.size, 0))}`} />}
              {e.scheduledFor && <Kv k="Scheduled for" v={dateTime(e.scheduledFor)} />}
            </div>
          </Section>
          <Section title="Webhook deliveries" description="Endpoints that received events for this email">
            {!deliveries.data ? <Loading rows={2} /> : deliveries.data.length === 0 ? <EmptyNote size={44} className="py-5" mood="listening" title="No webhook deliveries" /> : (
              <ul className="divide-y divide-border">
                {deliveries.data.map((d) => (
                  <li key={d.id} className="px-5 py-2.5 text-[12.5px]">
                    <div className="flex items-center justify-between gap-2"><span className="mono truncate">email.{d.event}</span><Pill tone={d.status < 300 ? "brand" : "rose"}>{d.status}</Pill></div>
                    <div className="mt-0.5 flex items-center justify-between gap-2 text-[11.5px] text-muted-foreground"><span className="mono truncate">{d.url.replace(/^https?:\/\//, "")}</span><span>attempt {d.attempt} · {time(d.at)}</span></div>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </div>
      </div>
      <ConfirmDialog open={cancel} onOpenChange={setCancel} title="Cancel this scheduled email?" description={`It will not be sent to ${e.to}. This cannot be undone.`} label="Cancel send" onConfirm={() => doCancel.mutate()} busy={doCancel.isPending} />
    </Page>
  );
}
