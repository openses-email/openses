// Full-page broadcast editor, used by /broadcasts/new and /broadcasts/$id?edit=true (drafts).
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Send, Clock, Save, Loader2, Users, FlaskConical } from "lucide-react";
import { toast } from "sonner";
import { api, sendDuration, myEmail } from "@/lib/api";
import type { Broadcast, SendingSpeed } from "@/lib/types";
import { num } from "@/lib/format";
import { Section } from "@/components/page";
import { Field, Choice, ConfirmDialog } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RichTextEditor } from "@/components/editor";
import { SenderSelector, SpeedSelect, SendPlan } from "@/components/sending";
import { LinkDomainNotice } from "@/components/link-domain";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const NONE = "__none__";

export function BroadcastEditor({ domainId, initial, segmentId }: { domainId: string; initial?: Broadcast | null; segmentId?: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const templates = useQuery({ queryKey: ["templates", domainId], queryFn: () => api.templates(domainId) });
  const segments = useQuery({ queryKey: ["segments", domainId], queryFn: () => api.segments(domainId) });
  const topics = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId) });

  const [f, setF] = useState({
    name: initial?.name ?? "", subject: initial?.subject ?? "", preheader: initial?.preheader ?? "", senders: initial?.senders ?? ([] as string[]), speed: (initial?.speed ?? "steady") as SendingSpeed, replyTo: initial?.replyTo ?? "",
    html: initial?.html ?? "", templateId: initial?.templateId ?? null, segmentId: initial?.segmentId ?? segmentId ?? null, topicId: initial?.topicId ?? "",
    when: (initial?.scheduledFor ? "later" : "now") as "now" | "later", at: initial?.scheduledFor?.slice(0, 16) ?? "",
  });
  const [contentTab, setContentTab] = useState<"write" | "template">(initial?.templateId ? "template" : "write");
  const [testTo, setTestTo] = useState(myEmail);
  const [confirm, setConfirm] = useState(false);
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });

  const seg = segments.data?.find((s) => s.id === f.segmentId);
  const topic = topics.data?.find((t) => t.id === f.topicId);
  const estimate = topic ? (seg ? Math.min(seg.count, topic.subscribers) : topic.subscribers) : seg?.count ?? 0;
  const tpl = templates.data?.find((t) => t.id === f.templateId);
  const hasContent = contentTab === "template" ? !!f.templateId : !!f.html.trim();
  const ready = !!f.subject.trim() && f.senders.length > 0 && !!f.topicId && hasContent && (f.when === "now" || !!f.at);

  const payload = (): Partial<Broadcast> & { id?: string } => ({
    id: initial?.id, name: f.name || f.subject, subject: f.subject, preheader: f.preheader, senders: f.senders, speed: f.speed, replyTo: f.replyTo,
    html: contentTab === "template" ? (tpl?.html ?? "") : f.html, templateId: contentTab === "template" ? f.templateId : null,
    segmentId: f.segmentId, topicId: f.topicId, scheduledFor: f.when === "later" && f.at ? new Date(f.at).toISOString() : undefined,
  });
  const save = useMutation({
    mutationFn: (action: "draft" | "schedule" | "send") => api.saveBroadcast(domainId, payload(), action),
    onSuccess: (b, action) => {
      qc.invalidateQueries({ queryKey: ["broadcasts"] }); qc.invalidateQueries({ queryKey: ["broadcast", b.id] });
      toast.success(action === "draft" ? "Draft saved" : action === "schedule" ? "Broadcast scheduled" : `Sending to ${num(b.recipients)} contacts`);
      navigate({ to: "/broadcasts/$id", params: { id: b.id }, search: { edit: undefined } });
    },
  });
  const test = useMutation({ mutationFn: () => api.sendBroadcastTest(initial?.id, testTo), onSuccess: () => toast.success(`Test sent to ${testTo}`) });
  const primary = f.when === "later" ? "schedule" : "send";

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <Section title="Message">
            <div className="space-y-3 p-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Name" hint="Internal, not shown to recipients."><Input value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="October product update" className="h-9" autoFocus /></Field>
                <Field label="Subject"><Input value={f.subject} onChange={(e) => set({ subject: e.target.value })} placeholder="What's new in Acme" className="h-9" /></Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Preheader" hint="Preview text next to the subject in most clients."><Input value={f.preheader} onChange={(e) => set({ preheader: e.target.value })} className="h-9" /></Field>
                <Field label="Reply-to" hint="Empty = each sender's inbox reply-to."><Input value={f.replyTo} onChange={(e) => set({ replyTo: e.target.value })} placeholder="hello@…" className="h-9" /></Field>
              </div>
            </div>
          </Section>
          <Section title="Content" description="Variables like {{first_name}}, {{company}} or any contact property are filled per recipient.">
            <div className="p-5">
              <Tabs value={contentTab} onValueChange={(v) => setContentTab(v as "write" | "template")}>
                <TabsList className="h-8"><TabsTrigger value="write" className="text-[12.5px]">Write</TabsTrigger><TabsTrigger value="template" className="text-[12.5px]">Template</TabsTrigger></TabsList>
                <TabsContent value="write" className="mt-3">
                  <RichTextEditor value={f.html} onChange={(html) => set({ html })} minHeight={320} variables={["first_name", "last_name", "email", "company", "unsubscribe_link"]} placeholder="Hi {{first_name}}," />
                </TabsContent>
                <TabsContent value="template" className="mt-3 space-y-3">
                  <Select value={f.templateId ?? NONE} onValueChange={(v) => set({ templateId: v === NONE ? null : v })}><SelectTrigger className="h-9"><SelectValue placeholder="Pick a template" /></SelectTrigger><SelectContent><SelectItem value={NONE}>Pick a template</SelectItem>{templates.data?.map((t) => <SelectItem key={t.id} value={t.id}>{t.name} · {t.subject}</SelectItem>)}</SelectContent></Select>
                  {tpl && <pre className="mono max-h-[260px] overflow-auto rounded-lg border border-border bg-canvas p-3 text-[12px] leading-relaxed whitespace-pre-wrap">{tpl.html}</pre>}
                  {tpl && tpl.variables.length > 0 && <p className="text-[12px] text-muted-foreground">Variables: {tpl.variables.map((v) => `{{${v}}}`).join(", ")}. Missing ones render empty.</p>}
                </TabsContent>
              </Tabs>
            </div>
          </Section>
        </div>

        <div className="space-y-4">
          <LinkDomainNotice domainId={domainId} />
          <Section title="Senders" description="Recipients are spread round-robin across the ticked addresses.">
            <div className="p-5"><SenderSelector domainId={domainId} value={f.senders} onChange={(senders) => set({ senders })} /></div>
          </Section>
          <Section title="Audience">
            <div className="space-y-3 p-5">
              <Field label="Segment"><Select value={f.segmentId ?? NONE} onValueChange={(v) => set({ segmentId: v === NONE ? null : v })}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={NONE}>Everyone subscribed</SelectItem>{segments.data?.map((s) => <SelectItem key={s.id} value={s.id}>{s.name} · {num(s.count)}</SelectItem>)}</SelectContent></Select></Field>
              <Field label="Topic" hint="Only contacts subscribed to this topic receive it, and the unsubscribe link targets it."><Select value={f.topicId || NONE} onValueChange={(v) => set({ topicId: v === NONE ? "" : v })}><SelectTrigger className="h-9"><SelectValue placeholder="Pick a topic" /></SelectTrigger><SelectContent><SelectItem value={NONE} disabled>Pick a topic</SelectItem>{topics.data?.map((t) => <SelectItem key={t.id} value={t.id}>{t.name} · {num(t.subscribers)}</SelectItem>)}</SelectContent></Select></Field>
              <div className="flex items-center gap-2 rounded-lg bg-canvas px-3 py-2.5 text-[13px]"><Users size={14} className="text-muted-foreground" /><span className="font-semibold">≈ {num(estimate)}</span><span className="text-muted-foreground">recipients</span></div>
            </div>
          </Section>
          <Section title="Schedule">
            <div className="space-y-3 p-5">
              <Choice cols={2} value={f.when} onChange={(v) => set({ when: v })} options={[{ id: "now", title: "Send now", icon: <Send size={14} /> }, { id: "later", title: "Schedule", icon: <Clock size={14} /> }]} />
              {f.when === "later" && <Field label="Send at" hint="Account timezone."><Input type="datetime-local" value={f.at} onChange={(e) => set({ at: e.target.value })} className="h-9" /></Field>}
              <SpeedSelect value={f.speed} onChange={(speed) => set({ speed })} />
              <SendPlan speed={f.speed} senders={f.senders.length} recipients={estimate} />
            </div>
          </Section>
          <Section title="Test">
            <div className="flex gap-2 p-5">
              <Input value={testTo} onChange={(e) => setTestTo(e.target.value)} className="h-9" />
              <Button variant="outline" className="h-9" onClick={() => test.mutate()} disabled={!testTo.includes("@") || !hasContent || test.isPending}>{test.isPending ? <Loader2 size={13} className="animate-spin" /> : <FlaskConical size={13} />} Send test</Button>
            </div>
          </Section>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-end gap-2 border-t border-border pt-4">
        {!ready && <span className="mr-auto text-[12.5px] text-muted-foreground">Subject, at least one sender, topic and content are required to {primary}.</span>}
        <Button variant="outline" onClick={() => save.mutate("draft")} disabled={save.isPending || !(f.subject || f.name)}><Save size={14} /> Save draft</Button>
        <Button onClick={() => setConfirm(true)} disabled={!ready || save.isPending}>{save.isPending ? <Loader2 size={14} className="animate-spin" /> : primary === "schedule" ? <Clock size={14} /> : <Send size={14} />} {primary === "schedule" ? "Schedule" : "Send now"}</Button>
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={primary === "schedule" ? `Schedule for ≈ ${num(estimate)} contacts?` : `Send to ≈ ${num(estimate)} contacts?`} description={<>“{f.subject}” from {f.senders.length} address{f.senders.length === 1 ? "" : "es"} to {seg ? seg.name : "everyone"} subscribed to {topic?.name}, {sendDuration(f.speed, estimate)}. {primary === "send" ? "Sending starts immediately and cannot be undone." : `Goes out ${f.at.replace("T", " at ")}; you can cancel before then.`}</>} label={primary === "schedule" ? "Schedule" : "Send"} onConfirm={() => { setConfirm(false); save.mutate(primary); }} busy={save.isPending} />
    </>
  );
}
