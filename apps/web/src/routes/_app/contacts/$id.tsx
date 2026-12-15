import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ArrowLeft, Loader2, Trash2, GitBranch, Mail, BellOff } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import type { Contact } from "@/lib/types";
import { relative, dateOnly } from "@/lib/format";
import { Page, PageTabs, Section, Loading, Kv, EmptyNote } from "@/components/page";
import { DefaultAvatar } from "@/components/avatar";
import { Pill, StatusBadge } from "@/components/status";
import { Field, KvEditor, ConfirmDialog } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const Route = createFileRoute("/_app/contacts/$id")({ component: ContactDetail });

function ContactDetail() {
  const { id } = Route.useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { id: domainId } = useDomain();
  const q = useQuery({ queryKey: ["contact", id], queryFn: () => api.contact(id) });
  const c = q.data;
  const topics = useQuery({ queryKey: ["topics", c?.domainId ?? domainId], queryFn: () => api.topics(c?.domainId ?? domainId), enabled: !!c });
  const sequences = useQuery({ queryKey: ["sequences", c?.domainId ?? domainId], queryFn: () => api.sequences(c?.domainId ?? domainId), enabled: !!c });
  const emails = useQuery({ queryKey: ["contactEmails", id], queryFn: () => api.contactEmails(id) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["contact", id] }); qc.invalidateQueries({ queryKey: ["contacts"] }); };
  const update = useMutation({ mutationFn: (patch: Partial<Contact>) => api.updateContact(id, patch), onSuccess: () => { refresh(); toast.success("Saved"); } });
  const remove = useMutation({ mutationFn: () => api.removeContact(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ["contacts"] }); navigate({ to: "/contacts", search: {} }); toast.success("Contact deleted"); } });
  const [form, setForm] = useState<{ name: string; company: string; plan: string; country: string } | null>(null);
  const [props, setProps] = useState<Record<string, string> | null>(null);
  const [del, setDel] = useState(false);
  const [tab, setTab] = useState<"emails" | "profile">("emails");
  const [unsubOpen, setUnsubOpen] = useState(false);
  const unsubAll = useMutation({ mutationFn: () => api.unsubscribeAll(id), onSuccess: () => { refresh(); setUnsubOpen(false); toast.success("Unsubscribed from everything"); } });
  if (!c) return <Page><Loading /></Page>;
  const f = form ?? { name: c.name, company: c.company ?? "", plan: c.plan ?? "none", country: c.country ?? "" };
  const p = props ?? c.properties;

  return (
    <Page wide>
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-4 h-8 text-muted-foreground"><Link to="/contacts" search={{}}><ArrowLeft size={14} /> Contacts</Link></Button>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <DefaultAvatar seed={c.email.toLowerCase()} className="h-14 w-14 shrink-0 bg-muted" />
          <div className="min-w-0">
          <div className="flex items-center gap-2.5"><h1 className="text-[20px] font-semibold tracking-[-0.02em]">{c.name || c.email}</h1>{c.unsubscribedAt ? <Pill tone="rose">unsubscribed</Pill> : c.topics.length ? <Pill tone="brand">{c.topics.length} topic{c.topics.length === 1 ? "" : "s"}</Pill> : <Pill>transactional only</Pill>}<Pill>{c.source}</Pill></div>
          <p className="mt-1 text-[13.5px] text-muted-foreground">{c.email} · created {dateOnly(c.createdAt)}{c.lastEmailAt && ` · last email ${relative(c.lastEmailAt)}`}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" asChild><Link to="/emails" search={{ compose: true }}><Mail size={13} /> Send an email</Link></Button>
          <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-rose" title="Delete contact" aria-label="Delete contact" onClick={() => setDel(true)}><Trash2 size={14} /></Button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <PageTabs value={tab} onChange={setTab} tabs={[{ id: "emails", label: "Emails", count: emails.data?.length ?? null }, { id: "profile", label: "Profile" }]} />
          {tab === "profile" && <>
          <Section title="Details">
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <Field label="Name"><Input value={f.name} onChange={(e) => setForm({ ...f, name: e.target.value })} className="h-9" /></Field>
              <Field label="Company"><Input value={f.company} onChange={(e) => setForm({ ...f, company: e.target.value })} className="h-9" /></Field>
              <Field label="Plan"><Select value={f.plan} onValueChange={(v) => setForm({ ...f, plan: v })}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">—</SelectItem>{["free", "pro", "team"].map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent></Select></Field>
              <Field label="Country" hint="ISO code, e.g. DE"><Input value={f.country} onChange={(e) => setForm({ ...f, country: e.target.value.toUpperCase() })} className="mono h-9" maxLength={2} /></Field>
            </div>
            <div className="flex justify-end border-t border-border px-5 py-3"><Button size="sm" disabled={!form || update.isPending} onClick={() => update.mutate({ name: f.name, company: f.company || undefined, plan: f.plan === "none" ? undefined : (f.plan as Contact["plan"]), country: f.country || undefined }, { onSuccess: () => setForm(null) })}>{update.isPending && <Loader2 size={13} className="animate-spin" />} Save</Button></div>
          </Section>
          <Section title="Properties" description="Free-form key/value pairs. Use them in segment rules and as {{variables}} in templates.">
            <div className="p-5"><KvEditor value={p} onChange={setProps} /></div>
            <div className="flex justify-end border-t border-border px-5 py-3"><Button size="sm" disabled={!props || update.isPending} onClick={() => update.mutate({ properties: p }, { onSuccess: () => setProps(null) })}>Save</Button></div>
          </Section>
          </>}
          {tab === "emails" && <Section title="Recent emails" description="Everything sent to this address on this domain">
            {!emails.data ? <Loading rows={3} /> : emails.data.length === 0 ? <EmptyNote title="No emails yet" hint="Emails sent to this person will show up here." /> : (
              <ul className="divide-y divide-border">
                {emails.data.map((e) => (
                  <li key={e.id}><Link to="/emails/$id" params={{ id: e.id }} className="flex items-center gap-3 px-5 py-2.5 hover:bg-canvas"><span className="min-w-0 flex-1 truncate text-[13.5px]">{e.subject}</span><StatusBadge status={e.status} /><span className="w-16 text-right text-[12px] text-muted-foreground">{relative(e.createdAt)}</span></Link></li>
                ))}
              </ul>
            )}
          </Section>}
        </div>

        <div className="space-y-4">
          <Section title="Subscriptions" description="Consent is per topic. No topics = transactional email only.">
            <div className="divide-y divide-border">
              {topics.data?.map((t) => (
                <div key={t.id} className="flex items-center justify-between gap-3 px-5 py-2.5">
                  <div className="min-w-0"><div className="text-[13px]">{t.name}</div><div className="text-[11.5px] text-muted-foreground">{t.subscribers ? `${t.subscribers.toLocaleString()} subscribers` : t.slug}</div></div>
                  <Switch checked={c.topics.includes(t.id)} onCheckedChange={(v) => update.mutate({ topics: v ? [...c.topics, t.id] : c.topics.filter((x) => x !== t.id) })} />
                </div>
              ))}
              {topics.data?.length === 0 && <div className="px-5 py-4 text-[13px] text-muted-foreground">No topics on this domain yet.</div>}
            </div>
            <div className="border-t border-border px-5 py-3">
              {c.unsubscribedAt ? <div className="text-[12.5px] text-rose">Unsubscribed from everything on {dateOnly(c.unsubscribedAt)}.</div>
                : c.topics.length > 0 ? <Button variant="ghost" size="sm" className="-ml-2 h-7 text-[12px] text-muted-foreground hover:text-rose" onClick={() => setUnsubOpen(true)}><BellOff size={12} /> Unsubscribe from everything</Button>
                : <div className="text-[12.5px] text-muted-foreground">Not on any topic.</div>}
            </div>
          </Section>
          <Section title="Automations">
            {c.sequences.length === 0 ? <div className="px-5 py-4 text-[13px] text-muted-foreground">Not in any automation.</div> : (
              <ul className="divide-y divide-border">
                {c.sequences.map((sid) => <li key={sid}><Link to="/automations/$id" params={{ id: sid }} className="flex items-center gap-2 px-5 py-2.5 text-[13.5px] hover:bg-canvas"><GitBranch size={13} className="text-violet" />{sequences.data?.find((s) => s.id === sid)?.name ?? sid}<Pill tone="violet" className="ml-auto">active</Pill></Link></li>)}
              </ul>
            )}
          </Section>
          <Section title="Ids">
            <div className="divide-y divide-border px-5"><Kv k="Contact" v={c.id} mono /><Kv k="Domain" v={c.domainId} mono /></div>
          </Section>
        </div>
      </div>
      <ConfirmDialog open={unsubOpen} onOpenChange={setUnsubOpen} title="Unsubscribe from everything?" description={`${c.email} is removed from every topic and marked as unsubscribed, the same as clicking the link in an email. Transactional email still goes out.`} label="Unsubscribe" onConfirm={() => unsubAll.mutate()} busy={unsubAll.isPending} />
      <ConfirmDialog open={del} onOpenChange={setDel} title="Delete this contact?" description={`${c.email} is removed from every segment and automation. Email history is kept.`} onConfirm={() => remove.mutate()} busy={remove.isPending} />
    </Page>
  );
}
