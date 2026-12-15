// Rule builder shared by "New segment" and "Edit segment". Rules are ANDed.
import { useEffect, useState } from "react";
import { isDemo } from "@/lib/demo";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Plus, X, Loader2, Users } from "lucide-react";
import { toast } from "sonner";
import { api, RULE_FIELDS, OP_LABEL } from "@/lib/api";
import type { Segment, SegmentRule, Topic, Sequence } from "@/lib/types";
import { num } from "@/lib/format";
import { Field, DialogActions } from "@/components/form";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const rid = () => `r_${Math.random().toString(16).slice(2, 8)}`;
const NO_VALUE: SegmentRule["op"][] = ["exists", "not_exists"];

/** Human-readable rule, with topic/sequence ids resolved to names. */
export function ruleText(r: SegmentRule, topics: Topic[] = [], sequences: Sequence[] = []) {
  const field = r.field === "property" ? r.property || "property" : RULE_FIELDS.find((f) => f.id === r.field)?.label ?? r.field;
  let value = r.value ?? "";
  if (r.field === "topic") value = topics.find((t) => t.id === r.value)?.name ?? value;
  if (r.field === "sequence") value = sequences.find((s) => s.id === r.value)?.name ?? value;
  return NO_VALUE.includes(r.op) ? `${field} ${OP_LABEL[r.op]}` : `${field} ${OP_LABEL[r.op]} ${value}`;
}

function RuleRow({ rule, onChange, onRemove, topics, sequences }: { rule: SegmentRule; onChange: (r: SegmentRule) => void; onRemove: () => void; topics: Topic[]; sequences: Sequence[] }) {
  const def = RULE_FIELDS.find((f) => f.id === rule.field)!;
  const setField = (field: SegmentRule["field"]) => {
    const d = RULE_FIELDS.find((f) => f.id === field)!;
    onChange({ ...rule, field, op: d.ops[0], value: "", property: field === "property" ? rule.property ?? "" : undefined });
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-canvas/60 p-2">
      <Select value={rule.field} onValueChange={(v) => setField(v as SegmentRule["field"])}>
        <SelectTrigger className="h-8 w-[120px] bg-white text-[12.5px]"><SelectValue /></SelectTrigger>
        <SelectContent>{RULE_FIELDS.map((f) => <SelectItem key={f.id} value={f.id}>{f.label}</SelectItem>)}</SelectContent>
      </Select>
      {rule.field === "property" && <Input value={rule.property ?? ""} onChange={(e) => onChange({ ...rule, property: e.target.value })} placeholder="key" className="mono h-8 w-[110px] bg-white text-[12.5px]" />}
      <Select value={rule.op} onValueChange={(v) => onChange({ ...rule, op: v as SegmentRule["op"] })}>
        <SelectTrigger className="h-8 w-[140px] bg-white text-[12.5px]"><SelectValue /></SelectTrigger>
        <SelectContent>{def.ops.map((o) => <SelectItem key={o} value={o}>{OP_LABEL[o]}</SelectItem>)}</SelectContent>
      </Select>
      {!NO_VALUE.includes(rule.op) && (
        rule.field === "topic" ? (
          <Select value={rule.value ?? ""} onValueChange={(v) => onChange({ ...rule, value: v })}>
            <SelectTrigger className="h-8 min-w-[150px] flex-1 bg-white text-[12.5px]"><SelectValue placeholder="Pick a topic" /></SelectTrigger>
            <SelectContent>{topics.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
          </Select>
        ) : rule.field === "sequence" ? (
          <Select value={rule.value ?? ""} onValueChange={(v) => onChange({ ...rule, value: v })}>
            <SelectTrigger className="h-8 min-w-[150px] flex-1 bg-white text-[12.5px]"><SelectValue placeholder="Pick an automation" /></SelectTrigger>
            <SelectContent>{sequences.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
          </Select>
        ) : rule.field === "created_at" ? (
          <Input type="date" value={rule.value ?? ""} onChange={(e) => onChange({ ...rule, value: e.target.value })} className="h-8 w-[150px] bg-white text-[12.5px]" />
        ) : (
          <Input value={rule.value ?? ""} onChange={(e) => onChange({ ...rule, value: e.target.value })} placeholder={rule.op === "in" || rule.op === "not_in" ? "a, b, c" : "value"} className="h-8 min-w-[120px] flex-1 bg-white text-[12.5px]" />
        )
      )}
      <button type="button" onClick={onRemove} className="ml-auto rounded p-1 text-muted-foreground hover:bg-muted hover:text-rose"><X size={13} /></button>
    </div>
  );
}

export function SegmentBuilder({ domainId, initial, onSaved, onCancel }: { domainId: string; initial?: Segment | null; onSaved: (s: Segment) => void; onCancel: () => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [rules, setRules] = useState<SegmentRule[]>(initial?.rules.length ? initial.rules : [{ id: rid(), field: "topic", op: "subscribed", value: "" }]);
  const [count, setCount] = useState<number | null>(initial?.count ?? null);
  const [counting, setCounting] = useState(false);
  const topics = useQuery({ queryKey: ["topics", domainId], queryFn: () => api.topics(domainId) });
  const sequences = useQuery({ queryKey: ["sequences", domainId], queryFn: () => api.sequences(domainId) });

  useEffect(() => {
    let alive = true;
    setCounting(true);
    const t = setTimeout(async () => {
      try {
        const n = isDemo() ? 12 : await api.previewSegment(domainId, rules);
        if (alive) setCount(n);
      } catch { /* the count is a hint; leave the last one */ }
      if (alive) setCounting(false);
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [domainId, rules]);

  const save = useMutation({
    mutationFn: () => api.saveSegment(domainId, { id: initial?.id, name, description: description || undefined, rules }),
    onSuccess: (s) => { toast.success(initial ? "Segment saved" : "Segment created"); onSaved(s); },
  });
  const valid = name.trim() && rules.length > 0 && rules.every((r) => NO_VALUE.includes(r.op) || (r.value ?? "").trim());

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr]">
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Paying customers" className="h-9" autoFocus /></Field>
        <Field label="Description"><Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" className="h-9" /></Field>
      </div>
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[12.5px] font-medium">Rules <span className="font-normal text-muted-foreground">· all must match</span></span>
          <span className="inline-flex items-center gap-1.5 text-[12.5px] text-muted-foreground"><Users size={12} /> {counting ? <Loader2 size={12} className="animate-spin" /> : count === null ? "…" : `≈ ${num(count)} contacts`}</span>
        </div>
        <div className="space-y-1.5">
          {rules.map((r) => <RuleRow key={r.id} rule={r} topics={topics.data ?? []} sequences={sequences.data ?? []} onChange={(n) => setRules(rules.map((x) => (x.id === r.id ? n : x)))} onRemove={() => setRules(rules.filter((x) => x.id !== r.id))} />)}
        </div>
        <button type="button" onClick={() => setRules([...rules, { id: rid(), field: "email", op: "contains", value: "" }])} className="mt-2 inline-flex items-center gap-1 text-[12.5px] text-muted-foreground hover:text-foreground"><Plus size={13} /> Add rule</button>
      </div>
      <DialogActions onCancel={onCancel} onSubmit={() => save.mutate()} label={initial ? "Save" : "Create segment"} busy={save.isPending} disabled={!valid} />
    </div>
  );
}

export function SegmentDialog({ open, onOpenChange, domainId, initial, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; domainId: string; initial?: Segment | null; onSaved: (s: Segment) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[760px]">
        <DialogHeader>
          <DialogTitle>{initial ? "Edit segment" : "New segment"}</DialogTitle>
          <DialogDescription>A saved filter over this domain's contacts. Campaigns send to it; automations can start when a contact joins it.</DialogDescription>
        </DialogHeader>
        {open && <SegmentBuilder key={initial?.id ?? "new"} domainId={domainId} initial={initial} onSaved={(s) => { onOpenChange(false); onSaved(s); }} onCancel={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
