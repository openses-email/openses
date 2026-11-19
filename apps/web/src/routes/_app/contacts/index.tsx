import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Search, Plus, Upload, Users, Filter } from "lucide-react";
import { toast } from "sonner";
import { api, type ContactFilter } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { relative, num } from "@/lib/format";
import { Page, PageHeader, Loading, Empty } from "@/components/page";
import { Pager, parsePage } from "@/components/pager";
import { Pill } from "@/components/status";
import { Field, Chips, DialogActions, KvEditor } from "@/components/form";
import { SegmentDialog, ruleText } from "@/components/segment-builder";
import { CsvImportDialog } from "@/components/csv-import";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Search = { tab?: "segments"; q?: string; subscribed?: "yes" | "no"; topic?: string; segment?: string; source?: string; page?: number };
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
export const Route = createFileRoute("/_app/contacts/")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    tab: s.tab === "segments" ? "segments" : undefined,
    q: str(s.q), subscribed: s.subscribed === "yes" || s.subscribed === "no" ? s.subscribed : undefined, topic: str(s.topic), segment: str(s.segment), source: str(s.source), page: parsePage(s.page),
  }),
  component: ContactsPage,
});

const SOURCES = ["api", "import", "form", "inbound", "dashboard"];

/** Consent is per topic: chips for each topic, or "Transactional only" when none. */
export function TopicsCell({ topics, unsubscribedAt }: { topics: string[]; unsubscribedAt: string | null }) {
  if (topics.length === 0) return <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground">Transactional only{unsubscribedAt && <Pill tone="rose">Unsubscribed</Pill>}</span>;
  return <span className="flex flex-wrap gap-1">{topics.map((t) => <span key={t} className="rounded bg-muted px-1.5 py-0.5 text-[11.5px]">{t}</span>)}</span>;
}

function ContactsPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/contacts/" });
  const { id: domainId } = useDomain();
  const tab = search.tab ?? "contacts";
  const set = (patch: Partial<Search>) => navigate({ search: (s) => ({ ...s, page: undefined, ...patch }) });
  const [newOpen, setNewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [segOpen, setSegOpen] = useState(false);

  return (
    <Page wide>
      <PageHeader title="Contacts" description="The people this domain emails, with consent per topic. Segments are saved filters over them." actions={tab === "contacts" ? <>
        <Button variant="outline" onClick={() => setImportOpen(true)}><Upload size={14} /> Import CSV</Button>
        <Button onClick={() => setNewOpen(true)}><Plus size={14} /> New contact</Button>
      </> : <Button onClick={() => setSegOpen(true)}><Plus size={14} /> New segment</Button>} />

      <Tabs value={tab} onValueChange={(v) => navigate({ search: { tab: v === "segments" ? "segments" : undefined } })} className="mb-3">
        <TabsList className="h-8">
          <TabsTrigger value="contacts" className="text-[12.5px]"><Users size={12} /> Contacts</TabsTrigger>
          <TabsTrigger value="segments" className="text-[12.5px]"><Filter size={12} /> Segments</TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === "contacts" ? <ContactsTab domainId={domainId} search={search} set={set} /> : <SegmentsTab domainId={domainId} />}

      <NewContactDialog open={newOpen} onOpenChange={setNewOpen} domainId={domainId} />
      <CsvImportDialog open={importOpen} onOpenChange={setImportOpen} domainId={domainId} />
      <SegmentDialog open={segOpen} onOpenChange={setSegOpen} domainId={domainId} onSaved={(s) => navigate({ to: "/segments/$id", params: { id: s.id } })} />
    </Page>
  );
}

function ContactsTab({ domainId, search, set }: { domainId: string; search: Search; set: (p: Partial<Search>) => void }) {
  const navigate = useNavigate({ from: "/contacts/" });
  const filter: ContactFilter = { q: search.q, subscribed: search.subscribed, topic: search.topic, segment: search.segment, source: search.source, page: search.page };
  const q = useQuery({ queryKey: ["contacts", domainId, filter], queryFn: () => api.contacts(domainId, filter), placeholderData: (p) => p, enabled: !!domainId });
  const topics = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId), enabled: !!domainId });
  const segments = useQuery({ queryKey: ["segments", domainId], queryFn: () => api.segments(domainId), enabled: !!domainId });
  const sequences = useQuery({ queryKey: ["sequences", domainId], queryFn: () => api.sequences(domainId), enabled: !!domainId });
  const d = q.data;
  const rows = d?.rows ?? [];
  const topicName = (id: string) => topics.data?.find((t) => t.id === id)?.name ?? id;
  const seqName = (id: string) => sequences.data?.find((s) => s.id === id)?.name ?? id;
  const sel = (v: string | undefined) => v ?? "all";
  const un = (v: string) => (v === "all" ? undefined : v);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-[260px]">
          <Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
          <Input defaultValue={search.q ?? ""} placeholder="Search name, email, company" className="h-9 pl-9" onKeyDown={(e) => { if (e.key === "Enter") set({ q: (e.target as HTMLInputElement).value || undefined }); }} />
        </div>
        <Select value={sel(search.subscribed)} onValueChange={(v) => set({ subscribed: un(v) as Search["subscribed"] })}><SelectTrigger className="h-9 w-[140px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Any</SelectItem><SelectItem value="yes">On a topic</SelectItem><SelectItem value="no">No topics</SelectItem></SelectContent></Select>
        <Select value={sel(search.topic)} onValueChange={(v) => set({ topic: un(v) })}><SelectTrigger className="h-9 w-[150px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All topics</SelectItem>{topics.data?.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent></Select>
        <Select value={sel(search.segment)} onValueChange={(v) => set({ segment: un(v) })}><SelectTrigger className="h-9 w-[160px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All segments</SelectItem>{segments.data?.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent></Select>
        <Select value={sel(search.source)} onValueChange={(v) => set({ source: un(v) })}><SelectTrigger className="h-9 w-[130px]"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All sources</SelectItem>{SOURCES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
        {d && <span className="ml-auto text-[12.5px] text-muted-foreground">{num(d.total)} contacts · {num(d.onTopics)} on topics · {num(d.total - d.onTopics)} none</span>}
      </div>
      <div className="frame overflow-hidden">
        {!q.data ? <Loading /> : rows.length === 0 ? <Empty icon={<Users size={16} />} title="No contacts" description="Create one, import a CSV, or POST /v1/contacts from your app." /> : (
          <table className="w-full text-[13.5px]">
            <thead>
              <tr className="border-b border-border bg-canvas/60 text-left text-[12px] text-muted-foreground">
                <th className="px-5 py-2.5 font-medium">Contact</th>
                <th className="hidden px-3 py-2.5 font-medium md:table-cell">Company</th>
                <th className="hidden px-3 py-2.5 font-medium lg:table-cell">Plan</th>
                <th className="px-3 py-2.5 font-medium">Topics</th>
                <th className="hidden px-3 py-2.5 font-medium lg:table-cell">Sequences</th>
                <th className="hidden px-3 py-2.5 font-medium md:table-cell">Source</th>
                <th className="px-5 py-2.5 text-right font-medium">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((c) => (
                <tr key={c.id} className="cursor-pointer hover:bg-canvas" onClick={() => navigate({ to: "/contacts/$id", params: { id: c.id } })}>
                  <td className="px-5 py-2.5"><div className="font-medium">{c.name}</div><div className="text-[12.5px] text-muted-foreground">{c.email}</div></td>
                  <td className="hidden px-3 py-2.5 text-muted-foreground md:table-cell">{c.company ?? "—"}</td>
                  <td className="hidden px-3 py-2.5 lg:table-cell">{c.plan && <span className="mono rounded bg-muted px-1.5 py-0.5 text-[11.5px]">{c.plan}</span>}</td>
                  <td className="px-3 py-2.5"><TopicsCell topics={c.topics.map(topicName)} unsubscribedAt={c.unsubscribedAt} /></td>
                  <td className="hidden px-3 py-2.5 lg:table-cell">{c.sequences.length ? <Pill tone="violet">{c.sequences.length === 1 ? seqName(c.sequences[0]) : `${c.sequences.length} active`}</Pill> : <span className="text-muted-foreground">—</span>}</td>
                  <td className="hidden px-3 py-2.5 text-muted-foreground md:table-cell">{c.source}</td>
                  <td className="px-5 py-2.5 text-right text-muted-foreground">{relative(c.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {d && <Pager page={d.page} total={d.total} pageSize={d.pageSize} onPage={(page) => navigate({ search: (s) => ({ ...s, page: page > 1 ? page : undefined }) })} />}
      </div>
      <p className="mt-3 text-[12px] text-muted-foreground">Unsubscribes from List-Unsubscribe headers and the hosted preference page land here automatically.</p>
    </>
  );
}

function SegmentsTab({ domainId }: { domainId: string }) {
  const navigate = useNavigate({ from: "/contacts/" });
  const q = useQuery({ queryKey: ["segments", domainId], queryFn: () => api.segments(domainId), enabled: !!domainId });
  const topics = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId), enabled: !!domainId });
  const sequences = useQuery({ queryKey: ["sequences", domainId], queryFn: () => api.sequences(domainId), enabled: !!domainId });
  return (
    <div className="frame overflow-hidden">
      {!q.data ? <Loading rows={3} /> : q.data.length === 0 ? <Empty icon={<Filter size={16} />} title="No segments" description="A segment is a saved filter: plan is pro, country in EU, subscribed to a topic. Broadcasts send to one." /> : (
        <table className="w-full text-[13.5px]">
          <thead>
            <tr className="border-b border-border bg-canvas/60 text-left text-[12px] text-muted-foreground">
              <th className="px-5 py-2.5 font-medium">Segment</th><th className="px-3 py-2.5 font-medium">Rules</th><th className="px-3 py-2.5 text-right font-medium">Contacts</th><th className="hidden px-5 py-2.5 text-right font-medium md:table-cell">Updated</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {q.data.map((s) => (
              <tr key={s.id} className="cursor-pointer hover:bg-canvas" onClick={() => navigate({ to: "/segments/$id", params: { id: s.id } })}>
                <td className="px-5 py-2.5"><div className="font-medium">{s.name}</div>{s.description && <div className="text-[12.5px] text-muted-foreground">{s.description}</div>}</td>
                <td className="px-3 py-2.5"><div className="flex flex-wrap gap-1">{s.rules.map((r) => <span key={r.id} className="rounded bg-muted px-1.5 py-0.5 text-[11.5px]">{ruleText(r, topics.data, sequences.data)}</span>)}</div></td>
                <td className="px-3 py-2.5 text-right">{num(s.count)}</td>
                <td className="hidden px-5 py-2.5 text-right text-muted-foreground md:table-cell">{relative(s.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function NewContactDialog({ open, onOpenChange, domainId }: { open: boolean; onOpenChange: (v: boolean) => void; domainId: string }) {
  const qc = useQueryClient();
  const topics = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId), enabled: open });
  const defaults = (topics.data ?? []).filter((t) => t.defaultOptIn).map((t) => t.id);
  const empty = { email: "", name: "", company: "", properties: {} as Record<string, string>, topics: null as string[] | null };
  const [form, setForm] = useState(empty);
  const chosen = form.topics ?? defaults;
  const create = useMutation({
    mutationFn: () => api.createContact(domainId, { email: form.email, name: form.name || form.email.split("@")[0], company: form.company || undefined, properties: form.properties, topics: chosen }),
    onSuccess: () => { onOpenChange(false); setForm(empty); qc.invalidateQueries({ queryKey: ["contacts"] }); toast.success("Contact created"); },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader><DialogTitle>New contact</DialogTitle><DialogDescription>Same as POST /v1/contacts. Subscribed to the topics you pick.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <Field label="Email"><Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="h-9" placeholder="jane@example.com" autoFocus /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="h-9" /></Field>
            <Field label="Company"><Input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} className="h-9" /></Field>
          </div>
          <Field label="Properties" hint="Any key/value; usable in segments and as {{variables}}."><KvEditor value={form.properties} onChange={(v) => setForm({ ...form, properties: v })} /></Field>
          <Field label="Topics"><Chips options={(topics.data ?? []).map((t) => t.id)} value={chosen} onChange={(v) => setForm({ ...form, topics: v })} labelFor={(id) => topics.data?.find((t) => t.id === id)?.name ?? id} /></Field>
        </div>
        <DialogActions onCancel={() => onOpenChange(false)} onSubmit={() => create.mutate()} label="Create" busy={create.isPending} disabled={!form.email.includes("@")} />
      </DialogContent>
    </Dialog>
  );
}
