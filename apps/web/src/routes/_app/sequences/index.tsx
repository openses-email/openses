import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, GitBranch } from "lucide-react";
import { toast } from "sonner";
import { api, SPEEDS } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { num, pct, dateOnly } from "@/lib/format";
import { Page, PageHeader, Loading, Empty } from "@/components/page";
import { FeatureNotice, useGate } from "@/lib/extensions";
import { Pager, pageOf } from "@/components/pager";
import { Pill } from "@/components/status";
import { Button } from "@/components/ui/button";
import { SequenceDialog, triggerLabel, type SequenceForm } from "@/components/sequence-form";

export const Route = createFileRoute("/_app/sequences/")({ component: SequencesPage });

function SequencesPage() {
  const { id: domainId, domain } = useDomain();
  const navigate = useNavigate({ from: "/sequences/" });
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sequences", domainId], queryFn: () => api.sequences(domainId), enabled: !!domainId });
  const [page, setPage] = useState(1);
  const segments = useQuery({ queryKey: ["segments", domainId], queryFn: () => api.segments(domainId), enabled: !!domainId });
  const topics = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId), enabled: !!domainId });
  const [open, setOpen] = useState(false);
  const gate = useGate("Sequences");
  const create = useMutation({
    mutationFn: (f: SequenceForm) => api.createSequence(domainId, f),
    onSuccess: (s) => { setOpen(false); qc.invalidateQueries({ queryKey: ["sequences"] }); toast.success("Sequence created. Add the first step."); navigate({ to: "/sequences/$id", params: { id: s.id } }); },
  });

  return (
    <Page wide>
      <FeatureNotice feature="Sequences" />
      <PageHeader title="Sequences" description={<>Drip emails on <span className="mono text-foreground">{domain?.name}</span>: enroll a contact, send steps with delays, stop when they reply.</>} actions={<Button onClick={gate(() => setOpen(true))}><Plus size={14} /> New sequence</Button>} />
      <div className="frame overflow-hidden">
        {!q.data ? <Loading /> : q.data.length === 0 ? <Empty icon={<GitBranch size={16} />} title="No sequences yet" description="Onboarding, trial reminders, re-engagement. Create one and add steps." action={<Button onClick={gate(() => setOpen(true))}><Plus size={14} /> New sequence</Button>} /> : (
          <table className="w-full text-[13.5px]">
            <thead>
              <tr className="border-b border-border bg-canvas/60 text-left text-[12px] text-muted-foreground">
                <th className="px-5 py-2.5 font-medium">Sequence</th><th className="hidden px-3 py-2.5 font-medium lg:table-cell">Trigger</th><th className="hidden px-3 py-2.5 font-medium xl:table-cell">Mode</th><th className="hidden px-3 py-2.5 font-medium xl:table-cell">Speed</th><th className="px-3 py-2.5 font-medium">Status</th><th className="hidden px-3 py-2.5 font-medium md:table-cell">Steps</th><th className="px-3 py-2.5 text-right font-medium">Enrolled</th><th className="hidden px-3 py-2.5 text-right font-medium md:table-cell">Active</th><th className="hidden px-3 py-2.5 text-right font-medium md:table-cell">Completed</th><th className="px-3 py-2.5 text-right font-medium">Replied</th><th className="hidden px-5 py-2.5 text-right font-medium xl:table-cell">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pageOf(q.data, page).map((s) => (
                <tr key={s.id} className="cursor-pointer hover:bg-canvas" onClick={() => navigate({ to: "/sequences/$id", params: { id: s.id } })}>
                  <td className="px-5 py-3"><div className="font-medium">{s.name}</div><div className="mono text-[12px] text-muted-foreground">{s.senders[0] ?? "no sender"}{s.senders.length > 1 && <span className="ml-1 rounded bg-muted px-1 text-[11px]">+{s.senders.length - 1}</span>}</div></td>
                  <td className="hidden px-3 py-3 text-muted-foreground lg:table-cell">{triggerLabel(s, segments.data, topics.data)}</td>
                  <td className="hidden px-3 py-3 text-muted-foreground capitalize xl:table-cell">{s.mode}</td>
                  <td className="hidden px-3 py-3 text-muted-foreground xl:table-cell">{SPEEDS.find((x) => x.id === s.speed)?.label.split(" ·")[0]}</td>
                  <td className="px-3 py-3"><Pill tone={s.status === "active" ? "brand" : s.status === "paused" ? "amber" : "neutral"}>{s.status}</Pill></td>
                  <td className="hidden px-3 py-3 text-muted-foreground md:table-cell">{s.steps.length}</td>
                  <td className="px-3 py-3 text-right">{num(s.enrolled)}</td>
                  <td className="hidden px-3 py-3 text-right text-muted-foreground md:table-cell">{num(s.active)}</td>
                  <td className="hidden px-3 py-3 text-right text-muted-foreground md:table-cell">{num(s.completed)}</td>
                  <td className="px-3 py-3 text-right">{s.enrolled ? pct(s.replied / s.enrolled) : "—"}</td>
                  <td className="hidden px-5 py-3 text-right text-muted-foreground xl:table-cell">{dateOnly(s.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {q.data && <Pager page={page} total={q.data.length} onPage={setPage} />}
      </div>
      <SequenceDialog open={open} onOpenChange={setOpen} domainId={domainId} onSubmit={(f) => create.mutate(f)} busy={create.isPending} />
    </Page>
  );
}
