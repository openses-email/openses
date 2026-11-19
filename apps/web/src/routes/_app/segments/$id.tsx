import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowLeft, Pencil, Trash2, Megaphone, Users } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { num, relative, dateOnly } from "@/lib/format";
import { Page, Section, Loading, Empty } from "@/components/page";
import { Pager } from "@/components/pager";
import { Pill } from "@/components/status";
import { TopicsCell } from "@/routes/_app/contacts/index";
import { ConfirmDialog } from "@/components/form";
import { SegmentDialog, ruleText } from "@/components/segment-builder";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_app/segments/$id")({ component: SegmentDetail });

function SegmentDetail() {
  const { id } = Route.useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { id: domainId } = useDomain();
  const q = useQuery({ queryKey: ["segment", id], queryFn: () => api.segment(id) });
  const s = q.data;
  const did = s?.domainId ?? domainId;
  const [page, setPage] = useState(1);
  const members = useQuery({ queryKey: ["contacts", did, { segment: id, page }], queryFn: () => api.contacts(did, { segment: id, page }), enabled: !!s, placeholderData: (p) => p });
  const topics = useQuery({ queryKey: ["topics", did], queryFn: () => api.topics(did), enabled: !!s });
  const sequences = useQuery({ queryKey: ["sequences", did], queryFn: () => api.sequences(did), enabled: !!s });
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const remove = useMutation({ mutationFn: () => api.removeSegment(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ["segments"] }); navigate({ to: "/contacts", search: { tab: "segments" } }); toast.success("Segment deleted"); } });
  if (!s) return <Page><Loading /></Page>;

  return (
    <Page wide>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-4 h-8 text-muted-foreground"><Link to="/contacts" search={{ tab: "segments" }}><ArrowLeft size={14} /> Segments</Link></Button>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5"><h1 className="text-[20px] font-semibold tracking-[-0.02em]">{s.name}</h1><Pill><Users size={11} /> {num(s.count)}</Pill></div>
          <p className="mt-1 text-[13.5px] text-muted-foreground">{s.description || "No description"} · updated {relative(s.updatedAt)}</p>
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {s.rules.map((r, i) => <span key={r.id} className="inline-flex items-center gap-1.5 text-[12.5px]">{i > 0 && <span className="text-[11px] font-semibold uppercase text-muted-foreground">and</span>}<span className="rounded-md bg-muted px-2 py-0.5">{ruleText(r, topics.data, sequences.data)}</span></span>)}
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setEdit(true)}><Pencil size={13} /> Edit</Button>
          <Button size="sm" asChild><Link to="/broadcasts/new" search={{ segment: s.id }}><Megaphone size={13} /> Send a broadcast</Link></Button>
          <Button variant="ghost" size="sm" className="text-rose hover:text-rose" onClick={() => setDel(true)}><Trash2 size={13} /></Button>
        </div>
      </div>

      <div>
        <Section title="Contacts in this segment" description="Evaluated live; the count on the list page is refreshed on save.">
          {!members.data ? <Loading rows={4} /> : members.data.rows.length === 0 ? <Empty icon={<Users size={16} />} title="No matching contacts" description="Loosen a rule, or wait for contacts that match to arrive." /> : (
            <table className="w-full text-[13.5px]">
              <thead><tr className="border-b border-border bg-canvas/60 text-left text-[12px] text-muted-foreground"><th className="px-5 py-2.5 font-medium">Contact</th><th className="hidden px-3 py-2.5 font-medium md:table-cell">Company</th><th className="px-3 py-2.5 font-medium">Topics</th><th className="px-5 py-2.5 text-right font-medium">Created</th></tr></thead>
              <tbody className="divide-y divide-border">
                {members.data.rows.map((c) => (
                  <tr key={c.id} className="cursor-pointer hover:bg-canvas" onClick={() => navigate({ to: "/contacts/$id", params: { id: c.id } })}>
                    <td className="px-5 py-2.5"><div className="font-medium">{c.name}</div><div className="text-[12.5px] text-muted-foreground">{c.email}</div></td>
                    <td className="hidden px-3 py-2.5 text-muted-foreground md:table-cell">{c.company ?? "—"}</td>
                    <td className="px-3 py-2.5"><TopicsCell topics={c.topics.map((t) => topics.data?.find((x) => x.id === t)?.name ?? t)} unsubscribedAt={c.unsubscribedAt} /></td>
                    <td className="px-5 py-2.5 text-right text-muted-foreground">{dateOnly(c.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {members.data && <Pager page={members.data.page} total={members.data.total} pageSize={members.data.pageSize} onPage={setPage} />}
        </Section>
      </div>

      <SegmentDialog open={edit} onOpenChange={setEdit} domainId={did} initial={s} onSaved={() => { qc.invalidateQueries({ queryKey: ["segment", id] }); qc.invalidateQueries({ queryKey: ["segments"] }); qc.invalidateQueries({ queryKey: ["contacts"] }); }} />
      <ConfirmDialog open={del} onOpenChange={setDel} title="Delete this segment?" description="Contacts are not affected. Broadcasts that used it keep their recipient list." onConfirm={() => remove.mutate()} busy={remove.isPending} />
    </Page>
  );
}
