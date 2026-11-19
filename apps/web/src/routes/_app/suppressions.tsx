import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, Search, Trash2, Ban, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import type { Suppression } from "@/lib/types";
import { relative, num } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Page, PageHeader, Loading, Empty } from "@/components/page";
import { Pager } from "@/components/pager";
import { Pill } from "@/components/status";
import { Field, DialogActions, ConfirmDialog } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Reason = Suppression["reason"];
type Search = { q?: string; reason?: Reason; page?: number };
export const Route = createFileRoute("/_app/suppressions")({
  validateSearch: (s: Record<string, unknown>): Search => ({ q: typeof s.q === "string" && s.q ? s.q : undefined, reason: s.reason === "bounce" || s.reason === "complaint" || s.reason === "manual" ? s.reason : undefined, page: typeof s.page === "number" && s.page > 1 ? s.page : undefined }),
  component: SuppressionsPage,
});

const REASON: Record<Reason, { label: string; tone: "rose" | "amber" | "neutral"; help: string }> = {
  bounce: { label: "Bounce", tone: "rose", help: "Hard bounces, added by SES automatically." },
  complaint: { label: "Complaint", tone: "amber", help: "Marked as spam by the recipient. Never email again." },
  manual: { label: "Manual", tone: "neutral", help: "Added by you or through the API." },
};

function SuppressionsPage() {
  const { q, reason, page } = Route.useSearch();
  const navigate = Route.useNavigate();
  const qc = useQueryClient();
  const all = useQuery({ queryKey: ["suppressions", "counts"], queryFn: () => api.suppressions() });
  const rows = useQuery({ queryKey: ["suppressions", q, reason, page], queryFn: () => api.suppressions({ q, reason, page }), placeholderData: (p) => p });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ email: "", note: "" });
  const [del, setDel] = useState<Suppression | null>(null);
  const sync = useMutation({ mutationFn: api.syncSuppressions, onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["suppressions"] }); toast.success(r.pulled || r.pushed ? `Synced with SES: ${r.pulled} pulled, ${r.pushed} pushed.` : "Already in sync with SES."); }, onError: (e: Error) => toast.error(e.message) });
  const add = useMutation({ mutationFn: () => api.addSuppression(form.email, form.note), onSuccess: () => { setOpen(false); setForm({ email: "", note: "" }); qc.invalidateQueries({ queryKey: ["suppressions"] }); toast.success("Address suppressed in every region"); } });
  const remove = useMutation({ mutationFn: (id: string) => api.removeSuppression(id), onSuccess: () => { setDel(null); qc.invalidateQueries({ queryKey: ["suppressions"] }); toast.success("Removed. Sends to this address are allowed again."); } });
  const count = (r: Reason) => all.data?.counts[r] ?? 0;
  const set = (patch: Search) => navigate({ search: (s) => ({ ...s, page: undefined, ...patch }) });
  const d = rows.data;

  return (
    <Page wide>
      <PageHeader title="Suppression list" description="Addresses that are never sent to, from any of your domains. One list for the whole account, synced both ways with the SES account-level list in every region and checked before every send: the API answers 400 and the dashboard shows why." actions={<><Button variant="outline" onClick={() => sync.mutate()} disabled={sync.isPending}><RefreshCw size={14} className={sync.isPending ? "animate-spin" : undefined} /> Sync now</Button><Button onClick={() => setOpen(true)}><Plus size={14} /> Add address</Button></>} />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {(Object.keys(REASON) as Reason[]).map((r) => (
          <button key={r} onClick={() => set({ reason: reason === r ? undefined : r })} className={cn("frame p-4 text-left transition-colors hover:border-foreground/30", reason === r && "ring-2 ring-foreground")}>
            <div className="flex items-center justify-between"><span className="text-[12.5px] font-medium text-muted-foreground">{REASON[r].label}s</span><Pill tone={REASON[r].tone}>{REASON[r].label}</Pill></div>
            <div className="mt-1.5 text-[24px] font-semibold tracking-[-0.02em]">{num(count(r))}</div>
            <div className="text-[12px] text-muted-foreground">{REASON[r].help}</div>
          </button>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-[320px]">
          <Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
          <Input defaultValue={q ?? ""} placeholder="Search address" className="h-9 pl-9" onKeyDown={(e) => { if (e.key === "Enter") set({ q: (e.target as HTMLInputElement).value || undefined }); }} />
        </div>
        {(q || reason) && <button className="text-[12.5px] text-muted-foreground hover:text-foreground" onClick={() => navigate({ search: {} })}>Clear</button>}
        {d && <span className="ml-auto text-[12.5px] text-muted-foreground">{num(d.total)} {d.total === 1 ? "address" : "addresses"}</span>}
      </div>

      <div className="frame overflow-hidden">
        {!rows.data?.rows ? <Loading /> : rows.data?.rows.length === 0 ? <Empty icon={<Ban size={16} />} title="Nothing suppressed" description="Bounces and complaints land here automatically." /> : (
          <table className="w-full text-[13.5px]">
            <thead><tr className="border-b border-border bg-canvas/60 text-left text-[12px] text-muted-foreground"><th className="px-5 py-2.5 font-medium">Address</th><th className="px-3 py-2.5 font-medium">Reason</th><th className="hidden px-3 py-2.5 font-medium md:table-cell">Detail</th><th className="hidden px-3 py-2.5 font-medium lg:table-cell">Region</th><th className="px-3 py-2.5 text-right font-medium">Added</th><th className="px-5 py-2.5"></th></tr></thead>
            <tbody className="divide-y divide-border">
              {rows.data?.rows.map((r) => (
                <tr key={r.id} className="hover:bg-canvas">
                  <td className="mono px-5 py-2.5 text-[12.5px]">{r.email}</td>
                  <td className="px-3 py-2.5"><Pill tone={REASON[r.reason].tone}>{REASON[r.reason].label}</Pill></td>
                  <td className="hidden px-3 py-2.5 text-[12.5px] text-muted-foreground md:table-cell">{r.detail}{r.emailId && <> · <Link to="/emails/$id" params={{ id: r.emailId }} className="underline">email</Link></>}</td>
                  <td className="mono hidden px-3 py-2.5 text-[12px] text-muted-foreground lg:table-cell">{r.region}</td>
                  <td className="px-3 py-2.5 text-right text-muted-foreground">{relative(r.at)}</td>
                  <td className="px-5 py-2.5 text-right"><Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-rose" onClick={() => setDel(r)}><Trash2 size={13} /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {d && <Pager page={d.page} total={d.total} pageSize={d.pageSize} onPage={(page) => navigate({ search: (s) => ({ ...s, page: page > 1 ? page : undefined }) })} />}
      </div>
      <p className="mt-3 text-[12px] text-muted-foreground">Complaints should stay here for good. Remove a bounce only when you know the mailbox exists again. The same list is at <span className="mono">GET /v1/suppressions</span>.</p>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader><DialogTitle>Suppress an address</DialogTitle><DialogDescription>Every send to it is rejected, from any domain, in every region.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <Field label="Email"><Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="someone@example.com" className="mono h-9" autoFocus /></Field>
            <Field label="Note" hint="Why, for your teammates."><Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="Asked to never be emailed" className="h-9" /></Field>
          </div>
          <DialogActions onCancel={() => setOpen(false)} onSubmit={() => add.mutate()} label="Suppress" busy={add.isPending} disabled={!form.email.includes("@")} />
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={!!del} onOpenChange={(v) => !v && setDel(null)} title={`Allow ${del?.email} again?`} description={del?.reason === "complaint" ? "This person marked your email as spam. Sending again risks your reputation with their provider." : "Removed from the SES suppression list in every region."} label="Remove" onConfirm={() => del && remove.mutate(del.id)} busy={remove.isPending} />
    </Page>
  );
}
