import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, GitBranch, Zap, Code, UserPlus, Filter, Tags, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { api, SPEEDS } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { num, pct } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Page, PageHeader, Loading, Empty, CardList, CardRow } from "@/components/page";
import { FeatureNotice, useGate } from "@/lib/extensions";
import { Pager, pageOf } from "@/components/pager";
import { Pill } from "@/components/status";
import { Button } from "@/components/ui/button";
import { SequenceDialog, triggerLabel, type SequenceForm } from "@/components/sequence-form";

export const Route = createFileRoute("/_app/automations/")({ component: SequencesPage });

function SequencesPage() {
  const { id: domainId, domain } = useDomain();
  const navigate = useNavigate({ from: "/automations/" });
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sequences", domainId], queryFn: () => api.sequences(domainId), enabled: !!domainId });
  const [page, setPage] = useState(1);
  const segments = useQuery({ queryKey: ["segments", domainId], queryFn: () => api.segments(domainId), enabled: !!domainId });
  const topics = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId), enabled: !!domainId });
  const [open, setOpen] = useState(false);
  const gate = useGate("Automations");
  const create = useMutation({
    mutationFn: (f: SequenceForm) => api.createSequence(domainId, f),
    onSuccess: (s) => { setOpen(false); qc.invalidateQueries({ queryKey: ["sequences"] }); toast.success("Automation created. Add the first step."); navigate({ to: "/automations/$id", params: { id: s.id } }); },
  });

  return (
    <Page wide>
      <FeatureNotice feature="Automations" />
      <PageHeader title="Automations" description={<>Drip emails on <span className="mono text-foreground">{domain?.name}</span>: enroll a contact, send steps with delays, stop when they reply.</>} actions={<Button onClick={gate(() => setOpen(true))}><Plus size={14} /> New automation</Button>} />
      <div className="frame overflow-hidden has-[>ul]:overflow-visible has-[>ul]:rounded-none has-[>ul]:border-0 has-[>ul]:bg-transparent has-[>ul]:shadow-none">
        {!q.data ? <Loading /> : q.data.length === 0 ? <Empty icon={<GitBranch size={16} />} title="No automations yet" description="Onboarding, trial reminders, re-engagement. Create one and add steps." action={<Button onClick={gate(() => setOpen(true))}><Plus size={14} /> New automation</Button>} /> : (
          <CardList>
            {pageOf(q.data, page).map((s) => (
              <CardRow
                key={s.id}
                grow
                onClick={() => navigate({ to: "/automations/$id", params: { id: s.id } })}
                leading={(() => { const Icon = TRIGGER_ICON[s.triggerType] ?? Zap; return (
                  <span className={cn("inline-flex h-9 w-9 items-center justify-center rounded-lg", s.status === "active" ? "bg-brand-soft text-brand" : "bg-muted text-foreground/50")}><Icon size={16} /></span>
                ); })()}
                title={<span className="flex min-w-0 items-center gap-2"><span className="truncate text-[14px] font-semibold">{s.name}</span><Pill tone={s.status === "active" ? "brand" : s.status === "paused" ? "amber" : "neutral"}>{s.status}</Pill></span>}
                subtitle={<span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span title="Trigger">{triggerLabel(s, segments.data, topics.data)}</span>
                  <Dot /><span title="Sender">{s.senders[0] ?? "No sender"}{s.senders.length > 1 ? ` +${s.senders.length - 1}` : ""}</span>
                  <Dot /><span className="shrink-0 capitalize" title="Mode">{s.mode}</span>
                  <Dot /><span className="shrink-0" title="Sending speed">{SPEEDS.find((x) => x.id === s.speed)?.label.split(" ·")[0]}</span>
                </span>}
                stats={[
                  { label: "Steps", value: num(s.steps.length) },
                  { label: "Enrolled", value: num(s.enrolled) },
                  { label: "Active", value: num(s.active), tone: "muted" },
                  { label: "Completed", value: num(s.completed), tone: "muted" },
                  { label: "Replied", value: s.enrolled ? pct(s.replied / s.enrolled) : "—" },
                ]}
              />
            ))}
          </CardList>
        )}
        {q.data && <Pager page={page} total={q.data.length} onPage={setPage} />}
      </div>
      <SequenceDialog open={open} onOpenChange={setOpen} domainId={domainId} onSubmit={(f) => create.mutate(f)} busy={create.isPending} />
    </Page>
  );
}

/** What starts an automation, as an icon beside its label. */
const TRIGGER_ICON: Record<string, LucideIcon> = { api: Code, contact_created: UserPlus, segment_joined: Filter, topic_subscribed: Tags };

/** The separator between details on an automation card. */
function Dot() {
  return <span aria-hidden className="h-[3px] w-[3px] shrink-0 rounded-full bg-foreground/25" />;
}
