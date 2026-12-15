import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Person, DefaultAvatar } from "@/components/avatar";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ArrowLeft, Pause, Play, Plus, Clock, Pencil, Trash2, ArrowUp, ArrowDown, FileText, Eye, Ellipsis, UserPlus, Search, Settings2, Check, Users } from "lucide-react";
import { toast } from "sonner";
import { api, SPEEDS } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import type { AudienceGroup, Sequence, SequenceAudience, SequenceStep } from "@/lib/types";
import { num, pct, dateOnly, relative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { FeatureNotice } from "@/lib/extensions";
import { Page, PageTabs, Section, Kv, Loading, Code, EmptyNote, CardList, CardRow } from "@/components/page";
import { LinkDomainNotice } from "@/components/link-domain";
import { Pill } from "@/components/status";
import { Field, Choice, DialogActions, ConfirmDialog } from "@/components/form";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { RichTextEditor } from "@/components/editor";
import { SendPlan } from "@/components/sending";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { API_ORIGIN } from "@/lib/http";
import { SequenceDialog, triggerLabel, type SequenceForm } from "@/components/sequence-form";

export const Route = createFileRoute("/_app/automations/$id")({ component: SequenceDetail });

const delayText = (st: SequenceStep, i: number) => i === 0 && st.delay === 0 ? "Immediately" : st.delay === 0 ? "Right after the previous step" : `${st.delay} ${st.delay === 1 ? st.delayUnit.slice(0, -1) : st.delayUnit} later`;
const stripHtml = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const speedShort = (id: string) => SPEEDS.find((x) => x.id === id)?.label.split(" ·")[0] ?? id;
const PER_DAY: Record<SequenceStep["delayUnit"], number> = { minutes: 1440, hours: 24, days: 1 };
const span = (min: number) => min < 1 ? "under a minute" : min < 90 ? `about ${min} min` : min < 2880 ? `about ${Math.round(min / 60)} hours` : `about ${Math.round(min / 1440)} days`;
const dayOf = (steps: SequenceStep[], i: number) => Math.round(steps.slice(0, i + 1).reduce((a, s) => a + s.delay / PER_DAY[s.delayUnit], 0));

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
  const hasAudience = q.data?.triggerType === "segment_joined" && !!q.data.triggerRef;
  const aud = useQuery({ queryKey: ["audience", id, q.data?.triggerRef], queryFn: () => api.sequenceAudience(id), enabled: hasAudience });
  const inv = () => { qc.invalidateQueries({ queryKey: ["sequence", id] }); qc.invalidateQueries({ queryKey: ["sequences"] }); qc.invalidateQueries({ queryKey: ["audience", id] }); };
  const invAll = () => { inv(); qc.invalidateQueries({ queryKey: ["enrollments", id] }); };
  const enrollAll = useMutation({ mutationFn: () => api.enrollAudience(id), onSuccess: (r) => { invAll(); setConfirmEnroll(false); toast.success(r.enrolled ? `${num(r.enrolled)} contacts enrolled${r.finishesAt ? `. The first step finishes going out ${relative(r.finishesAt)}.` : ""}` : "Nobody new to enroll"); } });
  const activateAndEnroll = useMutation({ mutationFn: async () => { await api.updateSequence(id, { status: "active" }); return api.enrollAudience(id); }, onSuccess: (r) => { invAll(); setActivate(false); toast.success(`Automation is active. ${num(r.enrolled)} contacts enrolled.`); }, onError: invAll });
  const resume = useMutation({ mutationFn: () => api.continueSequence(id), onSuccess: (r) => { invAll(); toast.success(`${num(r.continued)} contacts continue with the new step`); } });
  const setStatus = useMutation({ mutationFn: (status: "active" | "paused") => api.updateSequence(id, { status }), onSuccess: (s) => { inv(); toast.success(s.status === "active" ? "Automation is active" : "Automation paused"); } });
  const save = useMutation({ mutationFn: (f: SequenceForm) => api.updateSequence(id, f), onSuccess: () => { inv(); setEdit(false); toast.success("Settings saved"); } });
  const remove = useMutation({ mutationFn: () => api.removeSequence(id), onSuccess: () => { qc.invalidateQueries({ queryKey: ["sequences"] }); toast.success("Automation deleted"); navigate({ to: "/automations" }); } });
  const move = useMutation({ mutationFn: (v: { stepId: string; dir: -1 | 1 }) => api.moveStep(id, v.stepId, v.dir), onSuccess: inv });
  const delStep = useMutation({ mutationFn: (stepId: string) => api.removeStep(id, stepId), onSuccess: () => { inv(); setDelStepId(null); toast.success("Step removed"); } });
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const [stepDialog, setStepDialog] = useState<{ open: boolean; step?: SequenceStep }>({ open: false });
  const [delStepId, setDelStepId] = useState<string | null>(null);
  const [enroll, setEnroll] = useState(false);
  const [preview, setPreview] = useState<SequenceStep | null>(null);
  const [tab, setTab] = useState<"steps" | "contacts" | "audience">("steps");
  const [activate, setActivate] = useState(false);
  const [confirmEnroll, setConfirmEnroll] = useState(false);
  const s = q.data;
  if (!s) return <Page><Loading /></Page>;
  const tplName = (tid: string | null) => templates.data?.find((t) => t.id === tid);
  const initial: SequenceForm = { name: s.name, senders: s.senders, speed: s.speed, mode: s.mode, triggerType: s.triggerType, triggerRef: s.triggerRef, stopOnReply: s.stopOnReply, stopOnUnsubscribe: s.stopOnUnsubscribe, skipWeekends: s.skipWeekends, exitOnLeave: s.exitOnLeave };

  return (
    <Page wide>
      <FeatureNotice feature="Automations" />
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-4 h-8 text-muted-foreground"><Link to="/automations"><ArrowLeft size={14} /> Automations</Link></Button>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5"><h1 className="text-[20px] font-semibold tracking-[-0.02em]">{s.name}</h1><Pill tone={s.status === "active" ? "brand" : s.status === "paused" ? "amber" : "neutral"}>{s.status}</Pill></div>
          <p className="mt-1 text-[13.5px] text-muted-foreground">Trigger: {triggerLabel(s, segments.data, topics.data)} · {s.senders.length} sender{s.senders.length === 1 ? "" : "s"} · {s.mode === "sales" ? "Sales" : "Marketing"} · {speedShort(s.speed)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {s.status === "draft" ? (
            <Button size="sm" onClick={() => (hasAudience && aud.data?.willReceive ? setActivate(true) : setStatus.mutate("active"))} disabled={s.steps.length === 0 || setStatus.isPending} title={s.steps.length === 0 ? "Add a step first" : undefined}><Play size={13} /> Activate</Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setStatus.mutate(s.status === "active" ? "paused" : "active")} disabled={setStatus.isPending}>{s.status === "active" ? <><Pause size={13} /> Pause</> : <><Play size={13} /> Resume</>}</Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setEdit(true)}><Settings2 size={13} /> Edit settings</Button>
          <Button variant="outline" size="sm" onClick={() => setEnroll(true)}><UserPlus size={13} /> Enroll a contact</Button>
          <Button variant="ghost" size="sm" className="text-rose hover:text-rose" onClick={() => setDel(true)}><Trash2 size={13} /></Button>
        </div>
      </div>

      {/* One compact strip of numbers; the steps below are the focus of the page. */}
      <div className="frame grid grid-cols-2 divide-border sm:grid-cols-4 sm:divide-x">
        {[["Enrolled", num(s.enrolled), null], ["Active now", num(s.active), "waiting on a delay"], ["Completed", num(s.completed), s.enrolled ? pct(s.completed / s.enrolled, 0) + " of enrolled" : null], ["Replied", num(s.replied), s.enrolled ? pct(s.replied / s.enrolled) + " reply rate" : null]].map(([k, v, h]) => (
          <div key={k as string} className="px-5 py-3.5">
            <div className="text-[12px] text-muted-foreground">{k}</div>
            <div className="mt-0.5 flex items-baseline gap-2"><span className="text-[20px] font-semibold tracking-[-0.02em] tabular-nums">{v}</span>{h && <span className="truncate text-[11.5px] text-muted-foreground">{h}</span>}</div>
          </div>
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          {s.mode === "marketing" && <LinkDomainNotice domainId={s.domainId} />}
          {s.waiting > 0 && s.status !== "draft" && (
            <div className="frame flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-[13px]">
              <div><span className="font-medium">{num(s.waiting)} {s.waiting === 1 ? "contact" : "contacts"} finished before the latest step was added.</span> <span className="text-muted-foreground">Continue them to send it; its delay counts from when they finished.</span></div>
              <Button size="sm" onClick={() => resume.mutate()} disabled={resume.isPending}>Continue them</Button>
            </div>
          )}
          <PageTabs value={tab} onChange={setTab} tabs={[{ id: "steps", label: "Steps", count: s.steps.length }, { id: "contacts", label: "Contacts", count: s.enrolled }, ...(hasAudience ? [{ id: "audience" as const, label: "Audience" }] : [])]} />
          {tab === "audience" && hasAudience && <Audience seq={s} data={aud.data} onEnroll={() => setConfirmEnroll(true)} />}
          {tab === "steps" && <Section title="Steps" description="Each wait counts from the step before. Unsubscribed, bounced and suppressed contacts are skipped." actions={<Button size="sm" variant="outline" onClick={() => setStepDialog({ open: true })}><Plus size={13} /> Add step</Button>}>
            {s.steps.length === 0 ? (
              <EmptyNote mood="curious" title="No steps yet" hint="Add the first email; it goes out when a contact is enrolled." />
            ) : (
              <>
              <ol className="px-3 py-2">
                {s.steps.map((st, i) => {
                  const tpl = tplName(st.templateId);
                  const subject = s.mode === "sales" && i > 0 ? `Re: ${s.steps[0].subject || tplName(s.steps[0].templateId)?.subject || ""}` : (st.subject || tpl?.subject || "(no subject)");
                  return (
                    <li key={st.id}>
                      {/* The wait before this step, on the line that joins the steps. */}
                      <div className="flex items-center gap-3 pl-[13px]">
                        <span className={cn("w-px self-stretch bg-border", i === 0 && "bg-transparent")} />
                        <span className="inline-flex items-center gap-1 py-1.5 text-[11.5px] text-muted-foreground"><Clock size={11} /> {delayText(st, i)} <span className="text-muted-foreground/60">· day {dayOf(s.steps, i)}</span></span>
                      </div>
                      <div className="group flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-canvas">
                        <span className="inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-brand/10 text-[12px] font-semibold text-brand tabular-nums">{i + 1}</span>
                        <button type="button" onClick={() => setPreview(st)} className="min-w-0 flex-1 text-left">
                          <div className="truncate text-[13.5px] font-medium">{subject}</div>
                          <div className="flex min-w-0 items-center gap-1.5 truncate text-[12px] text-muted-foreground">
                            {st.templateId ? <><FileText size={11} className="shrink-0" /> <span className="truncate">{tpl?.name ?? "Template"}</span></> : <span className="truncate">{stripHtml(st.body) || "Empty email"}</span>}
                          </div>
                        </button>
                        <div className="hidden shrink-0 items-center gap-5 text-right text-[12px] tabular-nums xl:flex">
                          <div className="w-12"><div className="font-medium">{num(st.sent)}</div><div className="text-[11px] text-muted-foreground">sent</div></div>
                          <div className="w-12"><div className="font-medium">{st.sent ? pct(st.opened / st.sent, 0) : "—"}</div><div className="text-[11px] text-muted-foreground">opened</div></div>
                          <div className="w-12"><div className="font-medium">{st.sent ? pct(st.replied / st.sent) : "—"}</div><div className="text-[11px] text-muted-foreground">replied</div></div>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" title="Preview the email" aria-label="Preview the email" onClick={() => setPreview(st)}><Eye size={14} /></Button>
                          <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" title="Edit step" aria-label="Edit step" onClick={() => setStepDialog({ open: true, step: st })}><Pencil size={13} /></Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" aria-label="More"><Ellipsis size={14} /></Button></DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-40">
                              <DropdownMenuItem disabled={i === 0} onClick={() => move.mutate({ stepId: st.id, dir: -1 })}><ArrowUp size={13} /> Move up</DropdownMenuItem>
                              <DropdownMenuItem disabled={i === s.steps.length - 1} onClick={() => move.mutate({ stepId: st.id, dir: 1 })}><ArrowDown size={13} /> Move down</DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem className="text-rose focus:text-rose" onClick={() => setDelStepId(st.id)}><Trash2 size={13} /> Delete step</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <StepPreview step={preview} template={preview?.templateId ? tplName(preview.templateId) : undefined} onClose={() => setPreview(null)} />
              </>
            )}
          </Section>}

          {tab === "contacts" && <Section title="Enrolled contacts" description={enr.data ? `${enr.data.length} shown · a contact goes through an automation once` : undefined}>
            {!enr.data ? <Loading rows={3} /> : enr.data.length === 0 ? <div className="px-5 py-8 text-center text-[13px] text-muted-foreground">Nobody enrolled yet.</div> : (
              <CardList inset>
                {enr.data.map((e) => {
                  const shown = e.name?.trim() || e.email;
                  const sub = [shown !== e.email ? e.email : null, e.sender ? `from ${e.sender}` : null].filter(Boolean).join(" · ");
                  return (
                    <CardRow
                      key={e.contactId}
                      inset
                      onClick={() => navigate({ to: "/contacts/$id", params: { id: e.contactId } })}
                      leading={<DefaultAvatar seed={e.email.toLowerCase()} className="h-8 w-8 bg-muted" />}
                      title={<Link to="/contacts/$id" params={{ id: e.contactId }} className="hover:underline" onClick={(ev) => ev.stopPropagation()}>{shown}</Link>}
                      badges={<Pill tone={e.status === "active" ? "brand" : e.status === "replied" ? "blue" : e.status === "exited" ? "amber" : "neutral"}>{e.status}</Pill>}
                      subtitle={sub || undefined}
                      stats={[
                        { label: "Step", value: `${e.step} of ${s.steps.length}` },
                        { label: "Enrolled", value: dateOnly(e.enrolledAt), tone: "muted" },
                        { label: "Next send", value: e.nextAt ? relative(e.nextAt) : "—", tone: "muted" },
                      ]}
                    />
                  );
                })}
              </CardList>
            )}
          </Section>}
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
              {s.triggerType === "segment_joined" && <Kv k="Exit on leaving the segment" v={s.exitOnLeave ? "Yes" : "No"} />}
              <Kv k="Created" v={dateOnly(s.createdAt)} />
            </div>
            <div className="px-5 pb-4"><SendPlan speed={s.speed} senders={s.senders.length} recipients={Math.max(s.active, 1)} /></div>
          </Section>
          <Section title="Enroll with the API" description="Creates the contact if it does not exist.">
            <div className="p-4"><Code>{`curl -X POST ${API_ORIGIN}/v1/automations/${s.id}/enroll \\
  -H "Authorization: Bearer os_live_…" \\
  -d '{ "email": "jane@example.com",
        "first_name": "Jane" }'`}</Code></div>
          </Section>
        </div>
      </div>

      <SequenceDialog open={edit} onOpenChange={setEdit} domainId={domainId} initial={initial} enrolled={s.enrolled} onSubmit={(f) => save.mutate(f)} busy={save.isPending} title="Automation settings" label="Save" />
      <StepDialog open={stepDialog.open} step={stepDialog.step} onOpenChange={(v) => setStepDialog({ open: v, step: v ? stepDialog.step : undefined })} seqId={id} domainId={domainId} onSaved={inv} inherited={s.mode === "sales" && (stepDialog.step ? s.steps.findIndex((x) => x.id === stepDialog.step!.id) > 0 : s.steps.length > 0)} firstSubject={s.steps[0]?.subject || tplName(s.steps[0]?.templateId ?? null)?.subject || ""} />
      <EnrollDialog open={enroll} onOpenChange={setEnroll} seqId={id} domainId={domainId} onDone={() => { inv(); qc.invalidateQueries({ queryKey: ["enrollments", id] }); }} />
      <ConfirmDialog open={confirmEnroll} onOpenChange={setConfirmEnroll} title={`Enroll ${num(aud.data?.willReceive ?? 0)} contacts?`} description={`Everyone in ${aud.data?.segment.name ?? "the segment"} who can receive it and is not in the automation yet. The first step goes out over ${span(aud.data?.minutes ?? 0)}.`} label="Enroll" onConfirm={() => enrollAll.mutate()} busy={enrollAll.isPending} />
      <Dialog open={activate} onOpenChange={setActivate}>
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader><DialogTitle>Activate this automation</DialogTitle><DialogDescription>{num(aud.data?.willReceive ?? 0)} contacts in {aud.data?.segment.name} can receive it now. Enrolling them sends the first step over {span(aud.data?.minutes ?? 0)}. Contacts who join the segment later are enrolled either way.</DialogDescription></DialogHeader>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setActivate(false)}>Cancel</Button>
            <Button variant="outline" size="sm" disabled={setStatus.isPending || activateAndEnroll.isPending} onClick={() => setStatus.mutate("active", { onSuccess: () => setActivate(false) })}>Activate only</Button>
            <Button size="sm" disabled={setStatus.isPending || activateAndEnroll.isPending} onClick={() => activateAndEnroll.mutate()}>Activate and enroll {num(aud.data?.willReceive ?? 0)}</Button>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={del} onOpenChange={setDel} title="Delete this automation?" description="Contacts currently in it stop receiving steps. Sent emails stay in the log." onConfirm={() => remove.mutate()} busy={remove.isPending} />
      <ConfirmDialog open={!!delStepId} onOpenChange={(v) => !v && setDelStepId(null)} title="Remove this step?" description="Contacts waiting on it move to the next step." label="Remove" onConfirm={() => delStepId && delStep.mutate(delStepId)} busy={delStep.isPending} />
    </Page>
  );
}

const GROUPS: { id: AudienceGroup; label: string; empty: string }[] = [
  { id: "eligible", label: "Will receive", empty: "Nobody left to enroll." },
  { id: "unsubscribed", label: "Unsubscribed", empty: "Nobody in the segment has unsubscribed." },
  { id: "suppressed", label: "Suppressed", empty: "Nobody in the segment is on the suppression list." },
  { id: "enrolled", label: "Already enrolled", empty: "Nobody in the segment is in the automation yet." },
];

/** Who the segment reaches right now: matching, minus unsubscribed, suppressed and already enrolled. */
function Audience({ seq, data, onEnroll }: { seq: Sequence; data?: SequenceAudience; onEnroll: () => void }) {
  const [group, setGroup] = useState<AudienceGroup>("eligible");
  const [pages, setPages] = useState(1);
  useEffect(() => setPages(1), [group]);
  const SIZE = 50;
  const list = useQuery({ queryKey: ["audience", seq.id, seq.triggerRef, group, pages], queryFn: () => api.sequenceAudienceContacts(seq.id, group, 0, pages * SIZE), enabled: !!data, placeholderData: (p) => p });
  if (!data) return <Section title="Audience"><Loading rows={2} /></Section>;
  const count: Record<AudienceGroup, number> = { eligible: data.willReceive, unsubscribed: data.unsubscribed, suppressed: data.suppressed, enrolled: data.enrolled };
  const sum: [string, number, string][] = [["Match the segment", data.matching, ""], ["Unsubscribed", data.unsubscribed, "−"], ["Suppressed", data.suppressed, "−"], ["Already enrolled", data.enrolled, "−"], ["Will receive", data.willReceive, "="]];
  return (
    <Section
      title={<span className="inline-flex items-center gap-2"><Users size={14} className="text-muted-foreground" /> Audience</span>}
      description={<>Segment <Link to="/segments/$id" params={{ id: data.segment.id }} className="font-medium text-foreground hover:underline">{data.segment.name}</Link>, counted now. {seq.exitOnLeave ? "A contact who stops matching is taken out before the next step." : "Contacts stay in after they stop matching."}</>}
      actions={<Button size="sm" onClick={onEnroll} disabled={seq.status === "draft" || data.willReceive === 0} title={seq.status === "draft" ? "Activate the automation first" : undefined}><UserPlus size={13} /> Enroll {num(data.willReceive)}</Button>}
    >
      <div className="grid grid-cols-2 gap-px border-b border-border bg-border sm:grid-cols-5">
        {sum.map(([label, n, sign]) => (
          <div key={label} className="bg-white px-4 py-3">
            <div className="text-[12px] text-muted-foreground">{label}</div>
            <div className={cn("mt-0.5 text-[18px] font-semibold tracking-[-0.01em]", sign === "=" && "text-brand")}>{sign && <span className="mr-1 font-normal text-muted-foreground">{sign}</span>}{num(n)}</div>
          </div>
        ))}
      </div>
      {data.willReceive > 0 && <div className="border-b border-border px-5 py-2 text-[12.5px] text-muted-foreground">Enrolling them all sends the first step over {span(data.minutes)} at this automation's speed.</div>}
      <div className="flex flex-wrap gap-1 px-4 pt-3">
        {GROUPS.map((g) => <button key={g.id} type="button" onClick={() => setGroup(g.id)} className={cn("rounded-md px-2.5 py-1 text-[12.5px] font-medium text-muted-foreground hover:bg-canvas", group === g.id && "bg-muted text-foreground")}>{g.label} <span className="font-normal text-muted-foreground">{num(count[g.id])}</span></button>)}
      </div>
      {!list.data ? <Loading rows={3} /> : list.data.length === 0 ? <div className="px-5 py-6 text-center text-[13px] text-muted-foreground">{GROUPS.find((g) => g.id === group)!.empty}</div> : (
        <ul className="mt-2 max-h-[320px] divide-y divide-border overflow-y-auto border-t border-border">
          {list.data.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 px-5 py-2 text-[13px]"><Link to="/contacts/$id" params={{ id: c.id }} className="truncate font-medium hover:underline">{c.name || c.email}</Link><span className="truncate text-[12px] text-muted-foreground">{c.email}</span></li>
          ))}
          {list.data.length < count[group] && <li className="px-5 py-2 text-center"><Button variant="ghost" size="sm" className="h-7 text-[12px]" onClick={() => setPages(pages + 1)} disabled={list.isFetching}>Show more ({num(list.data.length)} of {num(count[group])})</Button></li>}
        </ul>
      )}
    </Section>
  );
}

function StepDialog({ open, onOpenChange, step, seqId, domainId, onSaved, inherited, firstSubject }: { open: boolean; onOpenChange: (v: boolean) => void; step?: SequenceStep; seqId: string; domainId: string; onSaved: () => void; inherited: boolean; firstSubject: string }) {
  const [f, setF] = useState({ delay: 1, delayUnit: "days" as SequenceStep["delayUnit"], subject: "", body: "", templateId: null as string | null });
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
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-[760px]">
        <DialogHeader><DialogTitle>{step ? "Edit step" : "Add step"}</DialogTitle><DialogDescription>Delay counts from the previous step. Contact fields are available as {"{{first_name}}"}, {"{{email}}"}, {"{{company}}"} and any property.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[120px_140px_1fr]">
            <Field label="Delay"><Input type="number" min={0} value={f.delay} onChange={(e) => setF({ ...f, delay: Math.max(0, Number(e.target.value)) })} className="h-9" /></Field>
            <Field label="Unit"><Select value={f.delayUnit} onValueChange={(v) => setF({ ...f, delayUnit: v as SequenceStep["delayUnit"] })}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="minutes">minutes</SelectItem><SelectItem value="hours">hours</SelectItem><SelectItem value="days">days</SelectItem></SelectContent></Select></Field>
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
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader><DialogTitle>Enroll a contact</DialogTitle><DialogDescription>Same as the API call. Contacts already in the automation are skipped.</DialogDescription></DialogHeader>
        <div className="relative"><Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, company" className="h-9 pl-9" autoFocus /></div>
        <ul className="max-h-[280px] divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {rows.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => setPicked(c.id)} className={cn("flex w-full items-center gap-3 px-3 py-2 text-left text-[13px] hover:bg-canvas", picked === c.id && "bg-canvas")}>
                <Person name={c.name} email={c.email} sub={c.company} className="flex-1" />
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

/** The email a step sends, shown as it renders: the template's HTML or the text written on the step. */
function StepPreview({ step, template, onClose }: { step: SequenceStep | null; template?: { name: string; subject: string; html: string }; onClose: () => void }) {
  const html = template?.html || step?.body || "";
  const subject = step?.subject || template?.subject || "(no subject)";
  return (
    <Dialog open={!!step} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-[760px]">
        <DialogHeader className="border-b border-border px-6 py-4 text-left">
          <DialogTitle className="truncate pr-8">{subject}</DialogTitle>
          <DialogDescription>{template ? <>Template: {template.name}</> : "Written on this step"} · contact fields are filled in when it sends</DialogDescription>
        </DialogHeader>
        <iframe title="Email preview" sandbox="" className="h-[min(65vh,640px)] w-full bg-white" srcDoc={`<!doctype html><html><head><meta charset="utf-8"><style>body{font:14px/1.6 -apple-system,BlinkMacSystemFont,Inter,sans-serif;color:#111;margin:24px;}img{max-width:100%}</style></head><body>${html || "<p style='color:#888'>This step has no content yet.</p>"}</body></html>`} />
      </DialogContent>
    </Dialog>
  );
}
