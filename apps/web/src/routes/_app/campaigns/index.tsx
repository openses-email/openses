import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Plus, Megaphone, Tags, Unlink, MoreHorizontal, Loader2, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { api, SPEEDS } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import type { Broadcast, Topic, UnsubscribeSettings } from "@/lib/types";
import { num, relative, dateOnly, dateTime } from "@/lib/format";
import { Page, PageHeader, Loading, Empty, Section, CardList, CardRow } from "@/components/page";
import { FeatureNotice, useGate } from "@/lib/extensions";
import { Pager, pageOf } from "@/components/pager";
import { Pill } from "@/components/status";
import { Field, DialogActions, ConfirmDialog } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { API_ORIGIN } from "@/lib/http";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type Tab = "topics" | "unsubscribe";
export const Route = createFileRoute("/_app/campaigns/")({
  validateSearch: (s: Record<string, unknown>): { tab?: Tab } => ({ tab: s.tab === "topics" || s.tab === "unsubscribe" ? s.tab : undefined }),
  component: BroadcastsPage,
});

export const BC_TONE: Record<Broadcast["status"], "neutral" | "amber" | "blue" | "brand" | "rose"> = { draft: "neutral", scheduled: "amber", sending: "blue", sent: "brand", canceled: "rose" };
const pctOf = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");
export const speedShort = (id: string) => SPEEDS.find((x) => x.id === id)?.label.split(" ·")[0] ?? id;

function BroadcastsPage() {
  const { tab } = Route.useSearch();
  const navigate = useNavigate({ from: "/campaigns/" });
  const gate = useGate("Campaigns");
  const { id: domainId } = useDomain();
  const [topicOpen, setTopicOpen] = useState(false);
  const t = tab ?? "broadcasts";
  return (
    <Page wide>
      <FeatureNotice feature="Campaigns" />
      <PageHeader title="Campaigns" description="One-off sends to a segment, each tied to a topic so every recipient has a reason to be on the list and a way off it." actions={t === "topics" ? <Button onClick={() => setTopicOpen(true)}><Plus size={14} /> New topic</Button> : t === "broadcasts" ? <Button onClick={gate(() => navigate({ to: "/campaigns/new", search: { segment: undefined } }))}><Plus size={14} /> New campaign</Button> : null} />
      <Tabs value={t} onValueChange={(v) => navigate({ search: { tab: v === "broadcasts" ? undefined : (v as Tab) } })} className="mb-3">
        <TabsList className="h-8">
          <TabsTrigger value="broadcasts" className="text-[12.5px]"><Megaphone size={12} /> Campaigns</TabsTrigger>
          <TabsTrigger value="topics" className="text-[12.5px]"><Tags size={12} /> Topics</TabsTrigger>
          <TabsTrigger value="unsubscribe" className="text-[12.5px]"><Unlink size={12} /> Unsubscribe page</TabsTrigger>
        </TabsList>
      </Tabs>
      {t === "broadcasts" && <BroadcastList domainId={domainId} />}
      {t === "topics" && <TopicsTab domainId={domainId} open={topicOpen} setOpen={setTopicOpen} />}
      {t === "unsubscribe" && <UnsubscribeTab domainId={domainId} />}
    </Page>
  );
}

function BroadcastList({ domainId }: { domainId: string }) {
  const navigate = useNavigate({ from: "/campaigns/" });
  const gate = useGate("Campaigns");
  const q = useQuery({ queryKey: ["broadcasts", domainId], queryFn: () => api.broadcasts(domainId), enabled: !!domainId, refetchInterval: (x) => (x.state.data?.some((b) => b.status === "sending") ? 2000 : false) });
  const segments = useQuery({ queryKey: ["segments", domainId], queryFn: () => api.segments(domainId), enabled: !!domainId });
  const topics = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId), enabled: !!domainId });
  const [page, setPage] = useState(1);
  return (
    <div className="frame overflow-hidden has-[>ul]:overflow-visible has-[>ul]:rounded-none has-[>ul]:border-0 has-[>ul]:bg-transparent has-[>ul]:shadow-none">
      {!q.data ? <Loading rows={3} /> : q.data.length === 0 ? <Empty icon={<Megaphone size={16} />} title="No campaigns" description="Write one, pick a segment and a topic, send now or schedule it." action={<Button onClick={gate(() => navigate({ to: "/campaigns/new", search: { segment: undefined } }))}><Plus size={14} /> New campaign</Button>} /> : (
        <CardList>
          {pageOf(q.data, page).map((b) => {
            const live = (b.status === "sent" || b.status === "sending") && b.sent > 0;
            const audience = b.segmentId ? segments.data?.find((s) => s.id === b.segmentId)?.name ?? "Segment" : "Everyone subscribed";
            const topic = topics.data?.find((t) => t.id === b.topicId)?.name;
            const when = b.status === "scheduled" && b.scheduledFor ? { label: "Scheduled", value: relative(b.scheduledFor) } : b.sentAt ? { label: "Sent", value: dateOnly(b.sentAt) } : { label: "Created", value: relative(b.createdAt) };
            return (
              <CardRow
                key={b.id}
                onClick={() => navigate({ to: "/campaigns/$id", params: { id: b.id }, search: { edit: undefined } })}
                title={b.name}
                badges={<Pill tone={BC_TONE[b.status]}>{b.status}</Pill>}
                subtitle={<>
                  {b.subject && <span className="block truncate text-foreground/80">{b.subject}</span>}
                  <span className="block truncate">
                    {audience}{topic ? ` · ${topic}` : ""}{b.senders[0] ? ` · ${b.senders[0]}` : ""}{b.senders.length > 1 ? ` +${b.senders.length - 1}` : ""} · {speedShort(b.speed)}
                  </span>
                </>}
                stats={[
                  { label: "Recipients", value: num(b.recipients) },
                  { label: "Delivered", value: live ? pctOf(b.delivered, b.sent) : "—", tone: live ? undefined : "muted" },
                  { label: "Opened", value: live ? pctOf(b.opened, b.sent) : "—", tone: live ? undefined : "muted" },
                  { label: "Unsubs", value: b.status === "sent" ? num(b.unsubscribed) : "—", tone: "muted" },
                  { ...when, tone: "muted" },
                ]}
              />
            );
          })}
        </CardList>
      )}
      {q.data && <Pager page={page} total={q.data.length} onPage={setPage} />}
    </div>
  );
}

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

function TopicsTab({ domainId, open, setOpen }: { domainId: string; open: boolean; setOpen: (v: boolean) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId), enabled: !!domainId });
  const [editing, setEditing] = useState<Topic | null>(null);
  const [del, setDel] = useState<Topic | null>(null);
  const invalidate = () => qc.invalidateQueries({ queryKey: ["topics"] });
  const toggle = useMutation({ mutationFn: (p: { id: string } & Partial<Topic>) => api.saveTopic(domainId, p), onSuccess: invalidate });
  const remove = useMutation({ mutationFn: (id: string) => api.removeTopic(id), onSuccess: () => { invalidate(); setDel(null); toast.success("Topic deleted"); } });
  return (
    <>
      <div className="frame overflow-hidden has-[>ul]:overflow-visible has-[>ul]:rounded-none has-[>ul]:border-0 has-[>ul]:bg-transparent has-[>ul]:shadow-none">
        {!q.data ? <Loading rows={3} /> : q.data.length === 0 ? <Empty icon={<Tags size={16} />} title="No topics" description="Topics are what people subscribe to: product updates, newsletter, offers. Every campaign needs one." action={<Button onClick={() => setOpen(true)}><Plus size={14} /> New topic</Button>} /> : (
          <CardList>
            {q.data.map((t) => (
              <CardRow
                key={t.id}
                title={t.name}
                badges={!t.visible ? <Pill>Hidden</Pill> : undefined}
                subtitle={<>{t.slug}{t.description ? ` · ${t.description}` : ""}</>}
                stats={[{ label: "Subscribers", value: num(t.subscribers) }]}
                trailing={<>
                  <label className="flex items-center gap-2 pr-3 text-[12px] text-muted-foreground"><Switch checked={t.visible} onCheckedChange={(v) => toggle.mutate({ id: t.id, visible: v })} /> Preference page</label>
                  <label className="flex items-center gap-2 pr-2 text-[12px] text-muted-foreground"><Switch checked={t.defaultOptIn} onCheckedChange={(v) => toggle.mutate({ id: t.id, defaultOptIn: v })} /> Opt-in by default</label>
                  <DropdownMenu>
                    <DropdownMenuTrigger className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><MoreHorizontal size={14} /></DropdownMenuTrigger>
                    <DropdownMenuContent align="end"><DropdownMenuItem onClick={() => setEditing(t)}>Edit</DropdownMenuItem><DropdownMenuItem className="text-rose" onClick={() => setDel(t)}>Delete</DropdownMenuItem></DropdownMenuContent>
                  </DropdownMenu>
                </>}
              />
            ))}
          </CardList>
        )}
      </div>
      <p className="mt-3 text-[12px] text-muted-foreground">Hidden topics still work for sending; they just do not appear on the hosted preference page. New contacts get every opt-in-by-default topic unless the API says otherwise.</p>
      <TopicDialog open={open || !!editing} onOpenChange={(v) => { if (!v) { setOpen(false); setEditing(null); } }} domainId={domainId} initial={editing} />
      <ConfirmDialog open={!!del} onOpenChange={(v) => !v && setDel(null)} title={`Delete “${del?.name}”?`} description={`${num(del?.subscribers ?? 0)} contacts lose this subscription. Campaigns that used it keep their stats.`} onConfirm={() => del && remove.mutate(del.id)} busy={remove.isPending} />
    </>
  );
}

function TopicDialog({ open, onOpenChange, domainId, initial }: { open: boolean; onOpenChange: (v: boolean) => void; domainId: string; initial: Topic | null }) {
  const qc = useQueryClient();
  const empty = { name: "", slug: "", description: "", visible: true, defaultOptIn: true, slugTouched: false };
  const [f, setF] = useState(empty);
  const [seeded, setSeeded] = useState<string | null>(null);
  const key = initial?.id ?? (open ? "new" : null);
  if (key !== seeded) { setSeeded(key); setF(initial ? { name: initial.name, slug: initial.slug, description: initial.description, visible: initial.visible, defaultOptIn: initial.defaultOptIn, slugTouched: true } : empty); }
  const save = useMutation({
    mutationFn: () => api.saveTopic(domainId, { id: initial?.id, name: f.name, slug: f.slug || slugify(f.name), description: f.description, visible: f.visible, defaultOptIn: f.defaultOptIn }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["topics"] }); onOpenChange(false); toast.success(initial ? "Topic saved" : "Topic created"); },
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[560px]">
        <DialogHeader><DialogTitle>{initial ? "Edit topic" : "New topic"}</DialogTitle><DialogDescription>A consent category. Contacts subscribe per topic; campaigns send to one topic.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, slug: f.slugTouched ? f.slug : slugify(e.target.value) })} placeholder="Product updates" className="h-9" autoFocus /></Field>
            <Field label="Slug" hint="Used in the API and unsubscribe links."><Input value={f.slug} onChange={(e) => setF({ ...f, slug: slugify(e.target.value), slugTouched: true })} className="mono h-9" /></Field>
          </div>
          <Field label="Description" hint="Shown on the preference page."><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} rows={2} /></Field>
          <div className="flex items-center justify-between rounded-lg border border-border px-4 py-2.5"><div className="text-[13px]">Show on the preference page</div><Switch checked={f.visible} onCheckedChange={(v) => setF({ ...f, visible: v })} /></div>
          <div className="flex items-center justify-between rounded-lg border border-border px-4 py-2.5"><div><div className="text-[13px]">Subscribed by default</div><div className="text-[12px] text-muted-foreground">{initial ? "New contacts start subscribed." : "Everyone on the list starts subscribed, except people who unsubscribed from everything. New contacts too."}</div></div><Switch checked={f.defaultOptIn} onCheckedChange={(v) => setF({ ...f, defaultOptIn: v })} /></div>
        </div>
        <DialogActions onCancel={() => onOpenChange(false)} onSubmit={() => save.mutate()} label={initial ? "Save" : "Create"} busy={save.isPending} disabled={!f.name.trim()} />
      </DialogContent>
    </Dialog>
  );
}

function UnsubscribeTab({ domainId }: { domainId: string }) {
  const qc = useQueryClient();
  const { domain } = useDomain();
  const q = useQuery({ queryKey: ["unsubscribe", domainId], queryFn: () => api.unsubscribeSettings(domainId), enabled: !!domainId });
  const topics = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId), enabled: !!domainId });
  const [draft, setDraft] = useState<UnsubscribeSettings | null>(null);
  const save = useMutation({ mutationFn: (p: UnsubscribeSettings) => api.saveUnsubscribeSettings(domainId, p), onSuccess: () => { qc.invalidateQueries({ queryKey: ["unsubscribe", domainId] }); setDraft(null); toast.success("Saved"); } });
  if (!q.data) return <Loading rows={5} />;
  const s = draft && draft.domainId === domainId ? draft : q.data;
  const set = (p: Partial<UnsubscribeSettings>) => setDraft({ ...s, ...p });
  const url = `${API_ORIGIN}/u/c_8f2a…`;
  const visibleTopics = (topics.data ?? []).filter((t) => t.visible);

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_400px]">
      <Section title="Unsubscribe and preferences" description="Every campaign links here. Transactional email never does.">
        <div className="space-y-4 p-5">
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-4 py-3">
            <div><div className="text-[13.5px] font-medium">Add List-Unsubscribe headers</div><div className="text-[12.5px] text-muted-foreground">One-click (RFC 8058). Gmail and Yahoo require it for bulk senders; the click unsubscribes from this campaign's topic.</div></div>
            <Switch checked={s.listUnsubscribeHeader} onCheckedChange={(v) => set({ listUnsubscribeHeader: v })} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Page title"><Input value={s.pageTitle} onChange={(e) => set({ pageTitle: e.target.value })} className="h-9" /></Field>
            <Field label="Logo URL" hint="Optional, shown above the title."><Input value={s.logoUrl} onChange={(e) => set({ logoUrl: e.target.value })} placeholder="https://…/logo.png" className="h-9" /></Field>
          </div>
          <Field label="Page text"><Textarea value={s.pageText} onChange={(e) => set({ pageText: e.target.value })} rows={3} /></Field>
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-4 py-3">
            <div><div className="text-[13.5px] font-medium">Let subscribers pick topics</div><div className="text-[12.5px] text-muted-foreground">Off shows only “unsubscribe from everything”.</div></div>
            <Switch checked={s.allowTopics} onCheckedChange={(v) => set({ allowTopics: v })} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Redirect after unsubscribe" hint="Optional. Otherwise a confirmation is shown."><Input value={s.redirectUrl} onChange={(e) => set({ redirectUrl: e.target.value })} placeholder="https://acme.com/bye" className="h-9" /></Field>
            <Field label="Footer text" hint="Your legal name and address belong here."><Input value={s.footerText} onChange={(e) => set({ footerText: e.target.value })} className="h-9" /></Field>
          </div>
        </div>
        <div className="flex justify-end border-t border-border px-5 py-3"><Button size="sm" disabled={!draft || save.isPending} onClick={() => save.mutate(s)}>{save.isPending && <Loader2 size={13} className="animate-spin" />} Save</Button></div>
      </Section>

      <div>
        <div className="mb-2 flex items-center gap-2 text-[12px] text-muted-foreground"><ExternalLink size={12} /> <span className="mono truncate">{url}</span></div>
        <div className="rounded-xl border border-border bg-[#f3f3f3] p-5">
          <div className="mx-auto max-w-[320px] rounded-lg border border-border bg-white p-5 shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
            {s.logoUrl ? <img src={s.logoUrl} alt="" className="mb-3 h-7 w-auto" /> : <div className="mb-3 text-[13px] font-semibold">{domain?.fromName ?? domain?.name}</div>}
            <div className="text-[15px] font-semibold tracking-tight">{s.pageTitle || "Email preferences"}</div>
            <p className="mt-1 text-[12.5px] text-muted-foreground">{s.pageText}</p>
            <div className="mt-3 text-[12px] text-muted-foreground">for <span className="text-foreground">olivia@example.com</span></div>
            {s.allowTopics && (
              <div className="mt-3 space-y-1.5">
                {visibleTopics.map((t, i) => (
                  <label key={t.id} className="flex items-start gap-2 rounded-md border border-border px-3 py-2 text-[12.5px]">
                    <input type="checkbox" defaultChecked={i < 2} className="mt-0.5 accent-foreground" />
                    <span><span className="font-medium">{t.name}</span>{t.description && <span className="block text-[11.5px] text-muted-foreground">{t.description}</span>}</span>
                  </label>
                ))}
                {visibleTopics.length === 0 && <div className="rounded-md border border-dashed border-border px-3 py-2 text-[12px] text-muted-foreground">No visible topics yet.</div>}
                <button type="button" className="mt-1 h-8 w-full rounded-md bg-foreground text-[12.5px] font-medium text-white">Save preferences</button>
              </div>
            )}
            <button type="button" className={`mt-3 text-[12.5px] underline ${s.allowTopics ? "text-muted-foreground" : "h-8 w-full rounded-md bg-foreground font-medium text-white no-underline"}`}>Unsubscribe from everything</button>
            <div className="mt-4 border-t border-border pt-3 text-[11px] text-muted-foreground">{s.footerText}</div>
          </div>
        </div>
        <p className="mt-2 text-[12px] text-muted-foreground">Preview. Each link is signed per contact; the page is served by OpenSES, not SES. Last change {dateTime(new Date().toISOString())}.</p>
      </div>
    </div>
  );
}
