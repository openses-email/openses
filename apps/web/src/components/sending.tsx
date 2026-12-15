// Sender-address selector and sending-speed picker, shared by broadcasts and sequences.
// Recipients are spread round-robin across the ticked addresses; the speed is the total rate.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, Gauge } from "lucide-react";
import { api, SPEEDS, speedPerHour, sendDuration } from "@/lib/api";
import type { SendingSpeed } from "@/lib/types";
import { num } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Pill } from "@/components/status";
import { Field } from "@/components/form";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

function Check({ checked, indeterminate, onChange, className }: { checked: boolean; indeterminate?: boolean; onChange: (v: boolean) => void; className?: string }) {
  return (
    <>
      <input type="checkbox" className="sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className={cn("inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors", checked || indeterminate ? "border-foreground bg-foreground text-white" : "border-border bg-white hover:border-foreground/50", className)}>
        {checked ? <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5L20 7" /></svg> : indeterminate ? <span className="h-0.5 w-2 bg-white" /> : null}
      </span>
    </>
  );
}

export function SenderSelector({ domainId, value, onChange }: { domainId: string; value: string[]; onChange: (v: string[]) => void }) {
  const q = useQuery({ queryKey: ["senderGroups", domainId], queryFn: () => api.senderGroups(domainId) });
  const [custom, setCustom] = useState("");
  const g = q.data;
  const toggle = (addrs: string[], on: boolean) => onChange(on ? Array.from(new Set([...value, ...addrs])) : value.filter((a) => !addrs.includes(a)));
  if (!g) return <div className="h-20 animate-pulse rounded-lg bg-muted" />;
  const known = new Set([...g.inboxes.flatMap((i) => [i.main, ...i.aliases.map((a) => a.address)]), ...g.other]);
  const customs = value.filter((a) => !known.has(a));

  return (
    <div className="space-y-2">
      <div className="divide-y divide-border rounded-lg border border-border bg-white">
        {g.inboxes.map((i) => {
          const all = [i.main, ...i.aliases.map((a) => a.address)];
          const on = all.filter((a) => value.includes(a)).length;
          // An inbox with no aliases is one row: tick, name, address. With aliases, its addresses are listed under it.
          if (!i.aliases.length) return (
            <label key={i.id} className="flex cursor-pointer items-center gap-2.5 px-3 py-2 transition-colors hover:bg-canvas">
              <Check checked={value.includes(i.main)} onChange={(v) => toggle([i.main], v)} />
              <span className="min-w-0 truncate text-[13px] font-medium">{i.name}</span>
              <span className="ml-auto min-w-0 truncate text-[12.5px] text-muted-foreground">{i.main}</span>
            </label>
          );
          return (
            <div key={i.id} className="px-3 py-1.5">
              <label className="flex cursor-pointer items-center gap-2.5 py-1">
                <Check checked={on === all.length} indeterminate={on > 0 && on < all.length} onChange={(v) => toggle(all, v)} />
                <span className="text-[13px] font-medium">{i.name}</span>
                <span className="ml-auto text-[11.5px] text-muted-foreground">{on}/{all.length} addresses</span>
              </label>
              <div className="ml-[26px] space-y-0.5 pb-1">
                {all.map((a, k) => (
                  <label key={a} className="flex cursor-pointer items-center gap-2.5 py-0.5"><Check checked={value.includes(a)} onChange={(v) => toggle([a], v)} /><span className="text-[12.5px] text-foreground/80">{a}</span>{k > 0 && <Pill tone="violet" className="px-1.5 py-0 text-[10.5px]">Alias</Pill>}</label>
                ))}
              </div>
            </div>
          );
        })}
        {g.other.length > 0 && (
          <div className="px-3 py-2">
            <div className="py-1 text-[12px] font-medium text-muted-foreground">Other addresses on this domain</div>
            <div className="ml-6 space-y-0.5">
              {g.other.map((a) => <label key={a} className="flex cursor-pointer items-center gap-2.5 py-0.5"><Check checked={value.includes(a)} onChange={(v) => toggle([a], v)} /><span className="text-[12.5px]">{a}</span><span className="text-[11px] text-muted-foreground">no inbox, replies are lost</span></label>)}
            </div>
          </div>
        )}
        {customs.map((a) => <label key={a} className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5"><Check checked onChange={(v) => toggle([a], v)} /><span className="text-[12.5px]">{a}</span><Pill tone="amber" className="px-1.5 py-0 text-[10.5px]">Custom</Pill></label>)}
        <div className="flex items-center gap-2 px-3 py-2">
          <Input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Add another address, e.g. team@…" className="h-8 border-transparent bg-transparent px-0 text-[12.5px] shadow-none focus-visible:ring-0" onKeyDown={(e) => { if (e.key === "Enter" && custom.includes("@")) { toggle([custom.trim()], true); setCustom(""); } }} />
          <button type="button" disabled={!custom.includes("@")} onClick={() => { toggle([custom.trim()], true); setCustom(""); }} className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-[12px] hover:bg-muted disabled:opacity-40"><Plus size={12} /> Add</button>
        </div>
      </div>
      <p className="text-[12px] text-muted-foreground">{value.length} selected · recipients are spread evenly across them.</p>
    </div>
  );
}

export function SpeedSelect({ value, onChange }: { value: SendingSpeed; onChange: (v: SendingSpeed) => void }) {
  const cur = SPEEDS.find((s) => s.id === value)!;
  return (
    <Field label="Sending speed" hint={cur.hint}>
      <Select value={value} onValueChange={(v) => onChange(v as SendingSpeed)}><SelectTrigger className="h-9"><SelectValue /></SelectTrigger><SelectContent>{SPEEDS.map((s) => <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>)}</SelectContent></Select>
    </Field>
  );
}

/** One line that explains what the chosen senders and speed mean for this send. */
export function SendPlan({ speed, senders, recipients, className }: { speed: SendingSpeed; senders: number; recipients: number; className?: string }) {
  const perHour = speedPerHour(speed, recipients);
  const per = perHour && senders ? Math.round(perHour / senders) : null;
  return (
    <div className={cn("flex items-start gap-2 rounded-lg bg-canvas px-3 py-2.5 text-[12.5px]", className)}>
      <Gauge size={14} className="mt-0.5 shrink-0 text-muted-foreground" />
      <span>
        {senders === 0 ? <span className="text-amber">Pick at least one sender address.</span> : <>
          <span className="font-medium">{num(recipients)}</span> recipients across <span className="font-medium">{senders}</span> address{senders === 1 ? "" : "es"}, {sendDuration(speed, recipients)}
          {per ? <span className="text-muted-foreground"> · ≈ {num(per)}/hour per address</span> : <span className="text-muted-foreground"> · as fast as SES allows</span>}
        </>}
      </span>
    </div>
  );
}
