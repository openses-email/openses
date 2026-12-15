import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowLeft, Pencil, Trash2, Megaphone, Users } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { num, relative, dateOnly } from "@/lib/format";
import { Page, Section, Loading, Empty, CardList, CardRow } from "@/components/page";
import { DefaultAvatar } from "@/components/avatar";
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
          <Button size="sm" asChild><Link to="/campaigns/new" search={{ segment: s.id }}><Megaphone size={13} /> Send a campaign</Link></Button>
          <Button variant="ghost" size="sm" className="text-rose hover:text-rose" onClick={() => setDel(true)}><Trash2 size={13} /></Button>
        </div>
      </div>

      <div>
        <Section title="Contacts in this segment" description="Evaluated live; the count on the list page is refreshed on save.">
          {!members.data ? <Loading rows={4} /> : members.data.rows.length === 0 ? <Empty icon={<Users size={16} />} title="No matching contacts" description="Loosen a rule, or wait for contacts that match to arrive." /> : (
            <CardList inset>
              {members.data.rows.map((c) => {
                const shown = c.name?.trim() || c.email;
                const sub = [shown !== c.email ? c.email : null, c.company].filter(Boolean).join(" · ");
                return (
                  <CardRow
                    key={c.id}
                    inset
                    onClick={() => navigate({ to: "/contacts/$id", params: { id: c.id } })}
                    leading={<DefaultAvatar seed={c.email.toLowerCase()} className="h-8 w-8 bg-muted" />}
                    title={shown}
                    subtitle={sub || undefined}
                    stats={[
                      { label: "Topics", value: <TopicsCell topics={c.topics.map((t) => topics.data?.find((x) => x.id === t)?.name ?? t)} unsubscribedAt={c.unsubscribedAt} /> },
                      { label: "Created", value: dateOnly(c.createdAt), tone: "muted" },
                    ]}
                  />
                );
              })}
            </CardList>
          )}
          {members.data && <Pager page={members.data.page} total={members.data.total} pageSize={members.data.pageSize} onPage={setPage} />}
        </Section>
      </div>

      <SegmentDialog open={edit} onOpenChange={setEdit} domainId={did} initial={s} onSaved={() => { qc.invalidateQueries({ queryKey: ["segment", id] }); qc.invalidateQueries({ queryKey: ["segments"] }); qc.invalidateQueries({ queryKey: ["contacts"] }); }} />
      <ConfirmDialog open={del} onOpenChange={setDel} title="Delete this segment?" description="Contacts are not affected. Campaigns that used it keep their recipient list." onConfirm={() => remove.mutate()} busy={remove.isPending} />
    </Page>
  );
}
