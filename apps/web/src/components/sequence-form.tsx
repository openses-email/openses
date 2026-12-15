// Create / edit dialog for a sequence's settings, shared by the list and the detail page.
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Code2, UserPlus, Users, ListChecks, MessageSquareReply, Mails } from "lucide-react";
import { api } from "@/lib/api";
import type { Sequence, TriggerType } from "@/lib/types";
import { Field, Choice, DialogActions } from "@/components/form";
import { SenderSelector, SpeedSelect, SendPlan } from "@/components/sending";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type SequenceForm = Pick<Sequence, "name" | "senders" | "speed" | "mode" | "triggerType" | "triggerRef" | "stopOnReply" | "stopOnUnsubscribe" | "skipWeekends" | "exitOnLeave">;
const EMPTY: SequenceForm = { name: "", senders: [], speed: "auto", mode: "sales", triggerType: "api", triggerRef: null, stopOnReply: true, stopOnUnsubscribe: true, skipWeekends: false, exitOnLeave: false };

export function triggerLabel(s: Pick<Sequence, "triggerType" | "triggerRef">, segments?: { id: string; name: string }[], topics?: { id: string; name: string }[]) {
  switch (s.triggerType) {
    case "api": return "API call";
    case "contact_created": return "Contact created";
    case "segment_joined": return `Segment ${segments?.find((x) => x.id === s.triggerRef)?.name ?? "…"}`;
    case "topic_subscribed": return `Subscribes to topic ${topics?.find((x) => x.id === s.triggerRef)?.name ?? "…"}`;
  }
}

export function SequenceDialog({ open, onOpenChange, domainId, initial, enrolled, onSubmit, busy, title = "New automation", label = "Create" }: { open: boolean; onOpenChange: (v: boolean) => void; domainId: string; initial?: SequenceForm; enrolled?: number; onSubmit: (f: SequenceForm) => void; busy?: boolean; title?: string; label?: string }) {
  const [f, setF] = useState<SequenceForm>(initial ?? EMPTY);
  useEffect(() => { if (open) setF(initial ?? EMPTY); }, [open, initial]);
  const segments = useQuery({ queryKey: ["segments", domainId], queryFn: () => api.segments(domainId), enabled: open });
  const topics = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId), enabled: open });
  const needsRef = f.triggerType === "segment_joined" || f.triggerType === "topic_subscribed";
  const refs = f.triggerType === "segment_joined" ? segments.data : f.triggerType === "topic_subscribed" ? topics.data : undefined;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] sm:max-w-[600px]">
        <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>Steps are added on the next screen. One contact goes through an automation once.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <Field label="Name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Onboarding" className="h-9" autoFocus /></Field>
          <Field label="Senders" hint="Each contact keeps the same address for every step.">
            <SenderSelector domainId={domainId} value={f.senders} onChange={(senders) => setF({ ...f, senders })} />
          </Field>
          <Field label="Mode">
            <Choice cols={2} value={f.mode} onChange={(v: Sequence["mode"]) => setF({ ...f, mode: v })} options={[
              { id: "sales", title: "Sales", description: "Follow-ups are replies in the same thread (In-Reply-To). Best for outreach.", icon: <MessageSquareReply size={14} /> },
              { id: "marketing", title: "Marketing", description: "Each step is a standalone email with its own subject.", icon: <Mails size={14} /> },
            ]} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <SpeedSelect value={f.speed} onChange={(speed) => setF({ ...f, speed })} />
            <div className="space-y-1.5"><div className="text-[12.5px] font-medium">{enrolled !== undefined ? `For ${enrolled} enrolled` : "Per 100 enrollments"}</div><SendPlan speed={f.speed} senders={f.senders.length} recipients={enrolled ?? 100} /></div>
          </div>
          <Field label="Trigger" hint="What enrolls a contact.">
            <Choice cols={4} value={f.triggerType} onChange={(v: TriggerType) => setF({ ...f, triggerType: v, triggerRef: null, exitOnLeave: v === "segment_joined" ? f.exitOnLeave : false })} options={[
              { id: "api", title: "API call", description: "POST /enroll", icon: <Code2 size={14} /> },
              { id: "contact_created", title: "Contact created", description: "Any source", icon: <UserPlus size={14} /> },
              { id: "segment_joined", title: "A segment", description: "The audience", icon: <Users size={14} /> },
              { id: "topic_subscribed", title: "Subscribes", description: "To a topic", icon: <ListChecks size={14} /> },
            ]} />
            {needsRef && (
              <Select value={f.triggerRef ?? ""} onValueChange={(v) => setF({ ...f, triggerRef: v })}><SelectTrigger className="mt-2 h-9"><SelectValue placeholder={f.triggerType === "segment_joined" ? "Pick a segment" : "Pick a topic"} /></SelectTrigger><SelectContent>{refs?.map((r) => <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>)}</SelectContent></Select>
            )}
          </Field>
          <div className="divide-y divide-border rounded-lg border border-border">
            {([["stopOnReply", "Stop on reply", "Any inbound reply from the contact ends the automation."], ["stopOnUnsubscribe", "Stop on unsubscribe", "Also when the address bounces or complains."], ["skipWeekends", "Skip weekends", "Steps due on Saturday or Sunday go out Monday morning."]] as const).map(([k, t, d]) => (
              <div key={k} className="flex items-center justify-between gap-4 px-4 py-2.5"><div><div className="text-[13px] font-medium">{t}</div><div className="text-[12px] text-muted-foreground">{d}</div></div><Switch checked={f[k]} onCheckedChange={(v) => setF({ ...f, [k]: v })} /></div>
            ))}
            {f.triggerType === "segment_joined" && (
              <div className="flex items-center justify-between gap-4 px-4 py-2.5"><div><div className="text-[13px] font-medium">Exit when they leave the segment</div><div className="text-[12px] text-muted-foreground">Checked before every step and whenever the contact changes. Someone who no longer matches gets nothing more.</div></div><Switch checked={f.exitOnLeave} onCheckedChange={(v) => setF({ ...f, exitOnLeave: v })} /></div>
            )}
          </div>
        </div>
        <DialogActions onCancel={() => onOpenChange(false)} onSubmit={() => onSubmit(f)} label={label} busy={busy} disabled={!f.name.trim() || f.senders.length === 0 || (needsRef && !f.triggerRef)} />
      </DialogContent>
    </Dialog>
  );
}
