import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { DefaultAvatar } from "@/components/avatar";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Search, Plus, Upload, Users, Filter } from "lucide-react";
import { toast } from "sonner";
import { api, type ContactFilter } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { relative, num } from "@/lib/format";
import { Page, PageHeader, Loading, Empty, CardList, CardRow } from "@/components/page";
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
      <div className="frame overflow-hidden has-[>ul]:overflow-visible has-[>ul]:rounded-none has-[>ul]:border-0 has-[>ul]:bg-transparent has-[>ul]:shadow-none">
        {!q.data ? <Loading /> : rows.length === 0 ? <Empty icon={<Users size={16} />} title="No contacts" description="Create one, import a CSV, or POST /v1/contacts from your app." /> : (
          <CardList>
            {rows.map((c) => {
              const shown = c.name?.trim() || c.email;
              const sub = [shown !== c.email ? c.email : null, c.company].filter(Boolean).join(" · ");
              return (
                <CardRow
                  key={c.id}
                  onClick={() => navigate({ to: "/contacts/$id", params: { id: c.id } })}
                  leading={<DefaultAvatar seed={c.email.toLowerCase()} className="h-8 w-8 bg-muted" />}
                  title={shown}
                  badges={<>
                    {c.plan && <span className="rounded bg-muted px-1.5 py-0.5 text-[11.5px]">{c.plan}</span>}
                    {c.sequences.length > 0 && <Pill tone="violet">{c.sequences.length === 1 ? seqName(c.sequences[0]) : `${c.sequences.length} automations`}</Pill>}
                  </>}
                  subtitle={sub || undefined}
                  stats={[
                    { label: "Topics", value: <TopicsCell topics={c.topics.map(topicName)} unsubscribedAt={c.unsubscribedAt} /> },
                    { label: "Source", value: c.source, tone: "muted" },
                    { label: "Created", value: relative(c.createdAt), tone: "muted" },
                  ]}
                />
              );
            })}
          </CardList>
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
    <div className="frame overflow-hidden has-[>ul]:overflow-visible has-[>ul]:rounded-none has-[>ul]:border-0 has-[>ul]:bg-transparent has-[>ul]:shadow-none">
      {!q.data ? <Loading rows={3} /> : q.data.length === 0 ? <Empty icon={<Filter size={16} />} title="No segments" description="A segment is a saved filter: plan is pro, country in EU, subscribed to a topic. Campaigns send to one." /> : (
        <CardList>
          {q.data.map((s) => (
            <CardRow
              key={s.id}
              onClick={() => navigate({ to: "/segments/$id", params: { id: s.id } })}
              leading={<span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-muted-foreground"><Filter size={14} /></span>}
              title={s.name}
              subtitle={<>
                {s.description && <span className="block">{s.description}</span>}
                {s.rules.length > 0 && <span className="block">{s.rules.map((r) => ruleText(r, topics.data, sequences.data)).join(" and ")}</span>}
              </>}
              stats={[
                { label: "Contacts", value: num(s.count) },
                { label: "Updated", value: relative(s.updatedAt), tone: "muted" },
              ]}
            />
          ))}
        </CardList>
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
      <DialogContent className="sm:max-w-[600px]">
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
