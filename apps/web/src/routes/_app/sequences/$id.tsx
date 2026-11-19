import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ArrowLeft, Pause, Play, Plus, Clock, Mail, Pencil, Trash2, ArrowUp, ArrowDown, FileText, UserPlus, Search, Settings2, Check } from "lucide-react";
import { toast } from "sonner";
import { api, SPEEDS } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import type { SequenceStep } from "@/lib/types";
import { num, pct, dateOnly, relative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FeatureNotice } from "@/lib/extensions";
import { Page, Section, Kv, Loading, Stat, Code } from "@/components/page";
import { LinkDomainNotice } from "@/components/link-domain";
import { Pill } from "@/components/status";
import { Field, Choice, DialogActions, ConfirmDialog } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RichTextEditor } from "@/components/editor";
import { SendPlan } from "@/components/sending";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { API_ORIGIN } from "@/lib/http";
import { SequenceDialog, triggerLabel, type SequenceForm } from "@/components/sequence-form";

export const Route = createFileRoute("/_app/sequences/$id")({ component: SequenceDetail });

const delayText = (st: SequenceStep, i: number) => i === 0 && st.delay === 0 ? "Immediately" : st.delay === 0 ? "Right after the previous step" : `${st.delay} ${st.delayUnit === "hours" ? (st.delay === 1 ? "hour" : "hours") : st.delay === 1 ? "day" : "days"} later`;
const stripHtml = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const speedShort = (id: string) => SPEEDS.find((x) => x.id === id)?.label.split(" ·")[0] ?? id;
const dayOf = (steps: SequenceStep[], i: number) => Math.round(steps.slice(0, i + 1).reduce((a, s) => a + (s.delayUnit === "hours" ? s.delay / 24 : s.delay), 0));

function SequenceDetail() {
  const { id } = Route.useParams();
  const { id: domainId } = useDomain();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["sequence", id], queryFn: () => api.sequence(id) });
  const enr = useQuery({ queryKey: ["enrollments", id], queryFn: () => api.enrollments(id) });
  const templates = useQuery({ queryKey: ["templates", domainId], queryFn: () => api.templates(domainId), enabled: !!domainId });
  const segments = useQuery({ queryKey: ["segments", domainId], queryFn: () => api.segments(domainId), enabled: !!domainId });
  const topics = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId), enabled: !!domainId });
  const inv = () => { qc.invalidateQueries({ queryKey: ["sequence", id] }); qc.invalidateQueries({ queryKey: ["sequences"] }); };
  const setStatus = useMutation({ mutationFn: (status: "active" | "paused") => api.updateSequence(id, { status }), onSuccess: (s) => { inv(); toast.success(s.status === "active" ? "Sequence is active" : "Sequence paused"); } });
  const save = useMutation({ mutationFn: (f: SequenceForm) => api.updateSequence(id, f), onSuccess: () => { inv(); setEdit(false); toast.success("Settings saved"); } });
  const remove = useMutation({ mutationFn: () => api.removeSequence(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ["sequences"] }); toast.success("Sequence deleted"); navigate({ to: "/sequences" }); } });
  const move = useMutation({ mutationFn: (v: { stepId: string; dir: -1 | 1 }) => api.moveStep(id, v.stepId, v.dir), onSuccess: inv });
  const delStep = useMutation({ mutationFn: (stepId: string) => api.removeStep(id, stepId), onSuccess: () => { inv(); setDelStepId(null); toast.success("Step removed"); } });
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const [stepDialog, setStepDialog] = useState<{ open: boolean; step?: SequenceStep }>({ open: false });
  const [delStepId, setDelStepId] = useState<string | null>(null);
  const [enroll, setEnroll] = useState(false);
  const s = q.data;
  if (!s) return <Page><Loading /></Page>;
  const tplName = (tid: string | null) => templates.data?.find((t) => t.id === tid);
  const initial: SequenceForm = { name: s.name, senders: s.senders, speed: s.speed, mode: s.mode, triggerType: s.triggerType, triggerRef: s.triggerRef, stopOnReply: s.stopOnReply, stopOnUnsubscribe: s.stopOnUnsubscribe, skipWeekends: s.skipWeekends };

  return (
    <Page wide>
      <FeatureNotice feature="Sequences" />
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-4 h-8 text-muted-foreground"><Link to="/sequences"><ArrowLeft size={14} /> Sequences</Link></Button>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5"><h1 className="text-[20px] font-semibold tracking-[-0.02em]">{s.name}</h1><Pill tone={s.status === "active" ? "brand" : s.status === "paused" ? "amber" : "neutral"}>{s.status}</Pill></div>
          <p className="mt-1 text-[13.5px] text-muted-foreground">Trigger: {triggerLabel(s, segments.data, topics.data)} · {s.senders.length} sender{s.senders.length === 1 ? "" : "s"} · {s.mode === "sales" ? "Sales" : "Marketing"} · {speedShort(s.speed)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {s.status === "draft" ? (
            <Button size="sm" onClick={() => setStatus.mutate("active")} disabled={s.steps.length === 0 || setStatus.isPending} title={s.steps.length === 0 ? "Add a step first" : undefined}><Play size={13} /> Activate</Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setStatus.mutate(s.status === "active" ? "paused" : "active")} disabled={setStatus.isPending}>{s.status === "active" ? <><Pause size={13} /> Pause</> : <><Play size={13} /> Resume</>}</Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setEdit(true)}><Settings2 size={13} /> Edit settings</Button>
          <Button variant="outline" size="sm" onClick={() => setEnroll(true)}><UserPlus size={13} /> Enroll a contact</Button>
          <Button variant="ghost" size="sm" className="text-rose hover:text-rose" onClick={() => setDel(true)}><Trash2 size={13} /></Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Enrolled" value={num(s.enrolled)} />
        <Stat label="Active now" value={num(s.active)} hint="waiting on a delay" />
        <Stat label="Completed" value={num(s.completed)} hint={s.enrolled ? pct(s.completed / s.enrolled, 0) + " of enrolled" : undefined} />
        <Stat label="Replied" value={num(s.replied)} hint={s.enrolled ? pct(s.replied / s.enrolled) + " reply rate" : "stops the sequence"} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          {s.mode === "marketing" && <LinkDomainNotice domainId={s.domainId} />}
          <Section title="Steps" description="Delays count from the previous step. Skipped for unsubscribed, bounced or suppressed contacts." actions={<Button size="sm" onClick={() => setStepDialog({ open: true })}><Plus size={13} /> Add step</Button>}>
            {s.steps.length === 0 ? (
              <div className="px-5 py-10 text-center text-[13px] text-muted-foreground">No steps yet. Add the first email; it goes out when a contact is enrolled.</div>
            ) : (
              <ol className="relative px-5 py-3">
                {s.steps.map((st, i) => {
                  const tpl = tplName(st.templateId);
                  return (
                    <li key={st.id} className="relative flex gap-4 py-3">
                      {i < s.steps.length - 1 && <span className="absolute top-12 left-[15px] h-[calc(100%-16px)] w-px border-l border-dashed border-border" />}
                      <span className="inline-flex h-8 w-8 shrink-0 flex-col items-center justify-center rounded-full bg-muted text-[12px] font-semibold">{i + 1}</span>
                      <div className="min-w-0 flex-1 rounded-lg border border-border bg-white p-4">
                        <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
                          <Clock size={12} /> {delayText(st, i)} <span className="text-muted-foreground/60">· day {dayOf(s.steps, i)}</span>
                          <span className="ml-auto flex items-center gap-0.5">
                            <Button variant="ghost" size="icon" className="h-6 w-6" disabled={i === 0} onClick={() => move.mutate({ stepId: st.id, dir: -1 })}><ArrowUp size={12} /></Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6" disabled={i === s.steps.length - 1} onClick={() => move.mutate({ stepId: st.id, dir: 1 })}><ArrowDown size={12} /></Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6" onClick={() => setStepDialog({ open: true, step: st })}><Pencil size={12} /></Button>
                            <Button variant="ghost" size="icon" className="h-6 w-6 hover:text-rose" onClick={() => setDelStepId(st.id)}><Trash2 size={12} /></Button>
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-center gap-2 text-[14px] font-medium"><Mail size={14} className="shrink-0 text-muted-foreground" /> <span className="truncate">{s.mode === "sales" && i > 0 ? <>Re: {s.steps[0].subject || tplName(s.steps[0].templateId)?.subject} <span className="text-[11.5px] font-normal text-muted-foreground">· same thread, subject inherited</span></> : (st.subject || tpl?.subject || <span className="text-muted-foreground">No subject</span>)}</span></div>
                        <div className="mt-1 truncate text-[12.5px] text-muted-foreground">
                          {st.templateId ? <Link to="/templates/$id" params={{ id: st.templateId }} className="mono inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11.5px] text-foreground hover:underline"><FileText size={11} /> {tpl?.name ?? st.templateId}</Link> : (stripHtml(st.body) || <span className="italic">Empty body</span>)}
                        </div>
                        <div className="mt-3 grid grid-cols-3 gap-3 text-[12.5px]">
                          <div><div className="text-muted-foreground">Sent</div><div className="font-medium">{num(st.sent)}</div></div>
                          <div><div className="text-muted-foreground">Opened</div><div className="font-medium">{st.sent ? pct(st.opened / st.sent, 0) : "—"}</div></div>
                          <div><div className="text-muted-foreground">Replied</div><div className="font-medium">{st.sent ? pct(st.replied / st.sent) : "—"}</div></div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </Section>

          <Section title="Enrolled contacts" description={enr.data ? `${enr.data.length} shown · a contact goes through a sequence once` : undefined}>
            {!enr.data ? <Loading rows={3} /> : enr.data.length === 0 ? <div className="px-5 py-8 text-center text-[13px] text-muted-foreground">Nobody enrolled yet.</div> : (
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-border bg-canvas/60 text-left text-[12px] text-muted-foreground"><th className="px-5 py-2 font-medium">Contact</th><th className="hidden px-3 py-2 font-medium lg:table-cell">Sender</th><th className="px-3 py-2 font-medium">Step</th><th className="px-3 py-2 font-medium">Status</th><th className="hidden px-3 py-2 font-medium md:table-cell">Enrolled</th><th className="px-5 py-2 text-right font-medium">Next send</th></tr></thead>
                <tbody className="divide-y divide-border">
                  {enr.data.map((e) => (
                    <tr key={e.contactId} className="hover:bg-canvas">
                      <td className="px-5 py-2.5"><Link to="/contacts/$id" params={{ id: e.contactId }} className="font-medium hover:underline">{e.name}</Link><div className="text-[12px] text-muted-foreground">{e.email}</div></td>
                      <td className="mono hidden px-3 py-2.5 text-[12px] text-muted-foreground lg:table-cell">{e.sender || "—"}</td>
                      <td className="px-3 py-2.5 text-muted-foreground">{e.step} of {s.steps.length}</td>
                      <td className="px-3 py-2.5"><Pill tone={e.status === "active" ? "brand" : e.status === "replied" ? "blue" : e.status === "exited" ? "amber" : "neutral"}>{e.status}</Pill></td>
                      <td className="hidden px-3 py-2.5 text-muted-foreground md:table-cell">{dateOnly(e.enrolledAt)}</td>
                      <td className="px-5 py-2.5 text-right text-muted-foreground">{e.nextAt ? relative(e.nextAt) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>
        </div>

        <div className="space-y-4">
          <Section title="Settings" actions={<Button variant="ghost" size="sm" className="h-7 text-[12px]" onClick={() => setEdit(true)}>Edit</Button>}>
            <div className="divide-y divide-border px-5">
              <Kv k="Trigger" v={triggerLabel(s, segments.data, topics.data)} />
              <div className="py-2 text-[13.5px]"><div className="mb-1.5 text-muted-foreground">Senders</div><div className="flex flex-wrap gap-1">{s.senders.length ? s.senders.map((a) => <span key={a} className="mono rounded bg-muted px-1.5 py-0.5 text-[11.5px]">{a}</span>) : <span className="text-muted-foreground">—</span>}</div></div>
              <Kv k="Mode" v={s.mode === "sales" ? "Sales · threaded replies" : "Marketing · standalone emails"} />
              <Kv k="Speed" v={SPEEDS.find((x) => x.id === s.speed)?.label ?? s.speed} />
              <Kv k="Stop on reply" v={s.stopOnReply ? "Yes" : "No"} />
              <Kv k="Stop on unsubscribe" v={s.stopOnUnsubscribe ? "Yes" : "No"} />
              <Kv k="Skip weekends" v={s.skipWeekends ? "Yes" : "No"} />
              <Kv k="Created" v={dateOnly(s.createdAt)} />
            </div>
            <div className="px-5 pb-4"><SendPlan speed={s.speed} senders={s.senders.length} recipients={Math.max(s.active, 1)} /></div>
          </Section>
          <Section title="Enroll with the API" description="Creates the contact if it does not exist.">
            <div className="p-4"><Code>{`curl -X POST ${API_ORIGIN}/v1/sequences/${s.id}/enroll \\
  -H "Authorization: Bearer os_live_…" \\
  -d '{ "email": "jane@example.com",
        "first_name": "Jane" }'`}</Code></div>
          </Section>
        </div>
      </div>

      <SequenceDialog open={edit} onOpenChange={setEdit} domainId={domainId} initial={initial} enrolled={s.enrolled} onSubmit={(f) => save.mutate(f)} busy={save.isPending} title="Sequence settings" label="Save" />
      <StepDialog open={stepDialog.open} step={stepDialog.step} onOpenChange={(v) => setStepDialog({ open: v, step: v ? stepDialog.step : undefined })} seqId={id} domainId={domainId} onSaved={inv} inherited={s.mode === "sales" && (stepDialog.step ? s.steps.findIndex((x) => x.id === stepDialog.step!.id) > 0 : s.steps.length > 0)} firstSubject={s.steps[0]?.subject || tplName(s.steps[0]?.templateId ?? null)?.subject || ""} />
      <EnrollDialog open={enroll} onOpenChange={setEnroll} seqId={id} domainId={domainId} onDone={() => { inv(); qc.invalidateQueries({ queryKey: ["enrollments", id] }); }} />
      <ConfirmDialog open={del} onOpenChange={setDel} title="Delete this sequence?" description="Contacts currently in it stop receiving steps. Sent emails stay in the log." onConfirm={() => remove.mutate()} busy={remove.isPending} />
      <ConfirmDialog open={!!delStepId} onOpenChange={(v) => !v && setDelStepId(null)} title="Remove this step?" description="Contacts waiting on it move to the next step." label="Remove" onConfirm={() => delStepId && delStep.mutate(delStepId)} busy={delStep.isPending} />
    </Page>
  );
}

function StepDialog({ open, onOpenChange, step, seqId, domainId, onSaved, inherited, firstSubject }: { open: boolean; onOpenChange: (v: boolean) => void; step?: SequenceStep; seqId: string; domainId: string; onSaved: () => void; inherited: boolean; firstSubject: string }) {
  const [f, setF] = useState({ delay: 1, delayUnit: "days" as "hours" | "days", subject: "", body: "", templateId: null as string | null });
  const [mode, setMode] = useState<"write" | "template">("write");
  useEffect(() => {
    if (!open) return;
    if (step) { setF({ delay: step.delay, delayUnit: step.delayUnit, subject: step.subject, body: step.body, templateId: step.templateId }); setMode(step.templateId ? "template" : "write"); }
    else { setF({ delay: 1, delayUnit: "days", subject: "", body: "", templateId: null }); setMode("write"); }
  }, [open, step]);
  const templates = useQuery({ queryKey: ["templates", domainId], queryFn: () => api.templates(domainId), enabled: open });
  const save = useMutation({
    mutationFn: () => api.saveStep(seqId, { id: step?.id, delay: f.delay, delayUnit: f.delayUnit, subject: inherited ? `Re: ${firstSubject}` : f.subject, body: mode === "write" ? f.body : "", templateId: mode === "template" ? f.templateId : null }),
    onSuccess: () => { onSaved(); onOpenChange(false); toast.success(step ? "Step saved" : "Step added"); },
  });
  const valid = f.delay >= 0 && (inherited || f.subject.trim()) && (mode === "write" ? stripHtml(f.body) : !!f.templateId);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-[640px]">
        <DialogHeader><DialogTitle>{step ? "Edit step" : "Add step"}</DialogTitle><DialogDescription>Delay counts from the previous step. Contact fields are available as {"{{first_name}}"}, {"{{email}}"}, {"{{company}}"} and any property.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[120px_140px_1fr]">
            <Field label="Delay"><Input type="number" min={0} value={f.delay} onChange={(e) => setF({ ...f, delay: Math.max(0, Number(e.target.value)) })} className="h-9" /></Field>
            <Field label="Unit"><Select value={f.delayUnit} onValueChange={(v) => setF({ ...f, delayUnit: v as "hours" | "days" })}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="hours">hours</SelectItem><SelectItem value="days">days</SelectItem></SelectContent></Select></Field>
            {inherited ? <Field label="Subject" hint="Sales mode: sent as a reply in the first email's thread."><Input value={`Re: ${firstSubject}`} readOnly className="h-9 bg-muted/50 text-muted-foreground" /></Field> : <Field label="Subject"><Input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} placeholder="Welcome to Acme, {{first_name}}" className="h-9" /></Field>}
          </div>
          <Field label="Content">
            <Choice cols={2} value={mode} onChange={setMode} options={[{ id: "write", title: "Write it here", description: "Rich text, sent as HTML with a text fallback." }, { id: "template", title: "Use a template", description: "Reuse subject and HTML from Templates." }]} />
          </Field>
          {mode === "write" ? (
            <RichTextEditor value={f.body} onChange={(body) => setF({ ...f, body })} minHeight={220} variables={["first_name", "last_name", "email", "company"]} placeholder="Hi {{first_name}}," />
          ) : (
            <Select value={f.templateId ?? ""} onValueChange={(v) => { const t = templates.data?.find((x) => x.id === v); setF({ ...f, templateId: v, subject: f.subject || t?.subject || "" }); }}>
              <SelectTrigger className="h-9"><SelectValue placeholder="Pick a template" /></SelectTrigger>
              <SelectContent>{templates.data?.map((t) => <SelectItem key={t.id} value={t.id}><span className="mono">{t.name}</span> <span className="text-muted-foreground">· {t.subject}</span></SelectItem>)}</SelectContent>
            </Select>
          )}
        </div>
        <DialogActions onCancel={() => onOpenChange(false)} onSubmit={() => save.mutate()} label={step ? "Save" : "Add step"} busy={save.isPending} disabled={!valid} />
      </DialogContent>
    </Dialog>
  );
}

function EnrollDialog({ open, onOpenChange, seqId, domainId, onDone }: { open: boolean; onOpenChange: (v: boolean) => void; seqId: string; domainId: string; onDone: () => void }) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => { if (open) { setQ(""); setPicked(null); } }, [open]);
  const contacts = useQuery({ queryKey: ["contacts", domainId, { q }], queryFn: () => api.contacts(domainId, { q }), enabled: open, placeholderData: (p) => p });
  const enroll = useMutation({ mutationFn: () => api.enroll(seqId, picked!), onSuccess: () => { onDone(); onOpenChange(false); toast.success("Contact enrolled. First step goes out now."); } });
  const rows = (contacts.data?.rows ?? []).slice(0, 8);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader><DialogTitle>Enroll a contact</DialogTitle><DialogDescription>Same as the API call. Contacts already in the sequence are skipped.</DialogDescription></DialogHeader>
        <div className="relative"><Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, company" className="h-9 pl-9" autoFocus /></div>
        <ul className="max-h-[280px] divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {rows.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => setPicked(c.id)} className={cn("flex w-full items-center gap-3 px-3 py-2 text-left text-[13px] hover:bg-canvas", picked === c.id && "bg-canvas")}>
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{c.name}</span><span className="block truncate text-[12px] text-muted-foreground">{c.email}{c.company ? ` · ${c.company}` : ""}</span></span>
                {c.sequences.includes(seqId) ? <Pill tone="neutral">already in</Pill> : picked === c.id ? <Check size={14} className="text-brand" /> : null}
              </button>
            </li>
          ))}
          {contacts.data && rows.length === 0 && <li className="px-3 py-6 text-center text-[12.5px] text-muted-foreground">No contacts match.</li>}
        </ul>
        <DialogActions onCancel={() => onOpenChange(false)} onSubmit={() => enroll.mutate()} label="Enroll" busy={enroll.isPending} disabled={!picked} />
      </DialogContent>
    </Dialog>
  );
}
