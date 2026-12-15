import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, FileText, MoreHorizontal, Copy, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { relative } from "@/lib/format";
import { Page, PageHeader, Loading, Empty, CardList, CardRow } from "@/components/page";
import { Pager, pageOf } from "@/components/pager";
import { ConfirmDialog } from "@/components/form";
import { TemplateThumb } from "@/components/template-thumb";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export const Route = createFileRoute("/_app/templates/")({ component: TemplatesPage });

function TemplatesPage() {
  const { id: domainId, domain } = useDomain();
  const navigate = useNavigate({ from: "/templates/" });
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["templates", domainId], queryFn: () => api.templates(domainId), enabled: !!domainId });
  const [page, setPage] = useState(1);
  const [del, setDel] = useState<string | null>(null);
  const dup = useMutation({ mutationFn: (id: string) => api.duplicateTemplate(id), onSuccess: (t) => { qc.invalidateQueries({ queryKey: ["templates"] }); toast.success(`Duplicated as ${t.name}`); } });
  const remove = useMutation({ mutationFn: (id: string) => api.removeTemplate(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ["templates"] }); setDel(null); toast.success("Template deleted"); } });

  return (
    <Page wide>
      <PageHeader title="Templates" description={<>Reusable subject, HTML and text with <span className="mono">{"{{variables}}"}</span> on <span className="mono text-foreground">{domain?.name}</span>. Used by Send, campaigns, automation steps and the API.</>} actions={<Button onClick={() => navigate({ to: "/templates/$id", params: { id: "new" } })}><Plus size={14} /> New template</Button>} />
      <div className="frame overflow-hidden has-[>ul]:overflow-visible has-[>ul]:rounded-none has-[>ul]:border-0 has-[>ul]:bg-transparent has-[>ul]:shadow-none">
        {!q.data ? <Loading /> : q.data.length === 0 ? <Empty icon={<FileText size={16} />} title="No templates yet" description="Create one here, or POST /v1/templates from your app." action={<Button onClick={() => navigate({ to: "/templates/$id", params: { id: "new" } })}><Plus size={14} /> New template</Button>} /> : (
          <CardList>
            {pageOf(q.data, page).map((t) => (
              <CardRow
                key={t.id}
                grow
                onClick={() => navigate({ to: "/templates/$id", params: { id: t.id } })}
                leading={<TemplateThumb html={t.html} />}
                title={<span className="mono">{t.name}</span>}
                subtitle={t.subject || "No subject"}
                stats={[
                  { label: "Variables", wide: true, value: t.variables.length ? <span className="flex flex-wrap gap-1">{t.variables.map((v) => <span key={v} className="mono rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal">{v}</span>)}</span> : <span>—</span>, tone: t.variables.length ? undefined : "muted" },
                  { label: "Updated", value: relative(t.updatedAt), tone: "muted" },
                ]}
                trailing={
                  <DropdownMenu>
                    <DropdownMenuTrigger className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Template actions"><MoreHorizontal size={14} /></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => dup.mutate(t.id)}><Copy size={13} /> Duplicate</DropdownMenuItem>
                      <DropdownMenuItem className="text-rose" onClick={() => setDel(t.id)}><Trash2 size={13} /> Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                }
              />
            ))}
          </CardList>
        )}
        {q.data && <Pager page={page} total={q.data.length} onPage={setPage} />}
      </div>
      <ConfirmDialog open={!!del} onOpenChange={(v) => !v && setDel(null)} title="Delete this template?" description="Automation steps and campaigns that use it keep a copy of what was already sent, but new sends with it fail." onConfirm={() => del && remove.mutate(del)} busy={remove.isPending} />
    </Page>
  );
}
