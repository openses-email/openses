// Dialogs for the Inbox: create inbox, inbox settings, compose a new message.
import { useEffect, useState } from "react";
import { useNavigate, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import type { Inbox } from "@/lib/types";
import { Field, DialogActions, ConfirmDialog } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RichTextEditor } from "@/components/editor";
import { AiWriter } from "@/components/ai";
import { AttachmentPicker, AttachmentChips, stripHtml } from "@/components/attachments";
import type { Attachment } from "@/lib/types";
import { cn } from "@/lib/utils";

export function NewInboxDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (v: boolean) => void; onCreated: (inbox: Inbox) => void }) {
  const { id: domainId, domain, aliases } = useDomain();
  const qc = useQueryClient();
  const EMPTY = { local: "", name: "", signature: "", replyTo: "", notify: true };
  const [form, setForm] = useState(EMPTY);
  const create = useMutation({
    mutationFn: () => api.createInbox(domainId, { address: form.local.trim().toLowerCase(), name: form.name.trim() || form.local, signature: form.signature, replyTo: form.replyTo.trim() || null, notify: form.notify }),
    onSuccess: (i) => {
      qc.invalidateQueries({ queryKey: ["inboxes"] }); qc.invalidateQueries({ queryKey: ["checklist"] }); qc.invalidateQueries({ queryKey: ["me"] }); qc.invalidateQueries({ queryKey: ["senderGroups"] }); qc.invalidateQueries({ queryKey: ["fromAddresses"] });
      setForm(EMPTY); onOpenChange(false); toast.success(`Inbox ${i.address} created`); onCreated(i);
    },
  });
  const localOk = /^[a-z0-9._+-]+$/i.test(form.local.trim());
  const local = form.local.trim().toLowerCase() || "support";
  // Replies go to the address that receives: the receiving subdomain when the domain uses one.
  const replyDefault = `${local}@${(domain?.inbound ? domain.inboundDomain : domain?.name) ?? ""}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader><DialogTitle>New inbox</DialogTitle><DialogDescription>An address on {domain?.name} that receives mail{domain && domain.inboundDomain !== domain.name ? <> at {domain.inboundDomain}</> : null}. Replies go out through SES from it.</DialogDescription></DialogHeader>
        {domain && !domain.inbound && (
          <div className="flex items-start gap-2 rounded-lg bg-amber-soft px-3 py-2.5 text-[12.5px] text-amber"><AlertTriangle size={14} className="mt-0.5 shrink-0" /><span>Receiving is off for {domain.name}. Turn it on under <Link to="/domains/$id" params={{ id: domain.id }} className="font-medium underline">Domains</Link> to get mail here. You can create the inbox now.</span></div>
        )}
        <div className="space-y-3">
          <Field label="Address">
            <div className="flex items-center rounded-md border border-input bg-white focus-within:ring-2 focus-within:ring-ring/40">
              <input value={form.local} onChange={(e) => setForm({ ...form, local: e.target.value })} placeholder="support" className="mono h-9 min-w-0 flex-1 bg-transparent px-3 text-[13px] outline-none" autoFocus />
              <span className="mono shrink-0 border-l border-border bg-muted/50 px-3 py-2 text-[12.5px] text-muted-foreground">@{domain?.name}</span>
            </div>
          </Field>
          <Field label="Display name" hint="Shown as the sender on replies."><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={`${domain?.fromName ?? "Acme"} Support`} className="h-9" /></Field>
          <Field label="Signature"><Textarea value={form.signature} onChange={(e) => setForm({ ...form, signature: e.target.value })} rows={2} placeholder="— Jane, Acme Support" /></Field>
          <Field label="Reply-To" hint={`Optional. Defaults to ${replyDefault} if left empty.`}><Input value={form.replyTo} onChange={(e) => setForm({ ...form, replyTo: e.target.value })} placeholder={replyDefault} className="mono h-9 text-[12.5px]" /></Field>
          {aliases.length > 0 && (
            <div className="rounded-lg bg-canvas px-3 py-2.5 text-[12px] text-muted-foreground">
              Also created on {aliases.map((a) => a.name).join(" and ")}: <span className="mono text-foreground">{aliases.map((a) => `${local}@${a.name}`).join(", ")}</span>. Same name and signature; replies from any of them land here.
            </div>
          )}
          <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2.5"><div><div className="text-[13px] font-medium">Email members when a message arrives</div><div className="text-[12px] text-muted-foreground">One notification per new thread, to every active member.</div></div><Switch checked={form.notify} onCheckedChange={(v) => setForm({ ...form, notify: v })} /></div>
        </div>
        <DialogActions onCancel={() => onOpenChange(false)} onSubmit={() => create.mutate()} label="Create inbox" busy={create.isPending} disabled={!localOk} />
      </DialogContent>
    </Dialog>
  );
}

export function InboxSettingsDialog({ inbox, open, onOpenChange, onDeleted }: { inbox: Inbox | undefined; open: boolean; onOpenChange: (v: boolean) => void; onDeleted: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: "", signature: "", replyTo: "" });
  const [del, setDel] = useState(false);
  useEffect(() => { if (inbox && open) setForm({ name: inbox.name, signature: inbox.signature, replyTo: inbox.replyTo ?? "" }); }, [inbox, open]);
  const save = useMutation({
    mutationFn: () => api.updateInbox(inbox!.id, { name: form.name.trim(), signature: form.signature, replyTo: form.replyTo.trim() || null }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["inboxes"] }); qc.invalidateQueries({ queryKey: ["inbox"] }); qc.invalidateQueries({ queryKey: ["senderGroups"] }); onOpenChange(false); toast.success("Inbox saved"); },
  });
  const remove = useMutation({
    mutationFn: () => api.removeInbox(inbox!.id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["inboxes"] }); qc.invalidateQueries({ queryKey: ["threads"] }); qc.invalidateQueries({ queryKey: ["stats"] }); setDel(false); onOpenChange(false); toast.success("Inbox deleted"); onDeleted(); },
  });
  if (!inbox) return null;
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader><DialogTitle>Inbox settings</DialogTitle><DialogDescription className="mono">{inbox.address}</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <Field label="Display name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="h-9" /></Field>
            <Field label="Signature" hint="Appended to every reply."><Textarea value={form.signature} onChange={(e) => setForm({ ...form, signature: e.target.value })} rows={2} /></Field>
            <Field label="Reply-To" hint={`Optional. Defaults to ${inbox.receivingAddress ?? inbox.address} if left empty.`}><Input value={form.replyTo} onChange={(e) => setForm({ ...form, replyTo: e.target.value })} placeholder={inbox.receivingAddress ?? inbox.address} className="mono h-9 text-[12.5px]" /></Field>
            {inbox.aliases.length > 0 && (
              <Field label="Alias addresses" hint="Created automatically for each alias domain; removed when the alias is removed.">
                <div className="flex flex-wrap gap-1.5">{inbox.aliases.map((a) => <span key={a.address} className="mono rounded-md bg-muted px-2 py-1 text-[12px]">{a.address}</span>)}</div>
              </Field>
            )}
          </div>
          <div className="flex items-center justify-between pt-1">
            <Button variant="ghost" size="sm" className="text-rose hover:text-rose" onClick={() => setDel(true)}><Trash2 size={13} /> Delete inbox</Button>
            <DialogActions onCancel={() => onOpenChange(false)} onSubmit={() => save.mutate()} label="Save" busy={save.isPending} disabled={!form.name.trim()} />
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={del} onOpenChange={setDel} title={`Delete ${inbox.address}?`} description="Every thread in it is deleted from OpenSES. Mail sent to the address afterwards bounces. Messages archived in your S3 bucket stay there." confirmWord={inbox.address.split("@")[0]} label="Delete inbox" onConfirm={() => remove.mutate()} busy={remove.isPending} />
    </>
  );
}

export function ComposeMessageDialog({ open, onOpenChange, defaultInboxId }: { open: boolean; onOpenChange: (v: boolean) => void; defaultInboxId?: string }) {
  const { id: domainId } = useDomain();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const inboxes = useQuery({ queryKey: ["inboxes", domainId], queryFn: () => api.inboxes(domainId), enabled: !!domainId });
  // One option per address: the inbox's main address and each alias address.
  const options = (inboxes.data ?? []).flatMap((i) => [{ key: i.id, inboxId: i.id, address: i.address, label: `${i.name} <${i.address}>` }, ...i.aliases.map((a) => ({ key: `${i.id}:${a.address}`, inboxId: i.id, address: a.address, label: `${i.name} <${a.address}>` }))]);
  const [sender, setSender] = useState("");
  const [form, setForm] = useState({ to: "", cc: "", bcc: "", replyTo: "", subject: "", html: "" });
  const [ccOpen, setCcOpen] = useState(false);
  const [files, setFiles] = useState<Attachment[]>([]);
  const inbox = inboxes.data?.find((i) => i.id === (options.find((o) => o.key === sender)?.inboxId ?? ""));
  useEffect(() => {
    if (!open || !options.length) return;
    setSender((cur) => {
      if (cur && options.some((o) => o.key === cur)) return cur;
      const k = options.find((o) => o.inboxId === defaultInboxId)?.key ?? options[0].key;
      const i = inboxes.data?.find((x) => x.id === options.find((o) => o.key === k)?.inboxId);
      setForm((f) => ({ ...f, replyTo: i?.replyTo ?? i?.receivingAddress ?? i?.address ?? "" }));
      return k;
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultInboxId, inboxes.data]);
  const pickSender = (k: string) => { setSender(k); const i = inboxes.data?.find((x) => x.id === options.find((o) => o.key === k)?.inboxId); setForm((f) => ({ ...f, replyTo: i?.replyTo ?? i?.receivingAddress ?? i?.address ?? "" })); };
  const text = stripHtml(form.html);
  const send = useMutation({
    mutationFn: () => api.compose(inbox!.id, { to: form.to.trim(), cc: form.cc.trim() || undefined, bcc: form.bcc.trim() || undefined, subject: form.subject.trim(), text: text + (inbox?.signature ? `\n\n${inbox.signature}` : ""), attachments: files }),
    onSuccess: (t) => {
      qc.invalidateQueries({ queryKey: ["threads"] }); qc.invalidateQueries({ queryKey: ["emails"] }); onOpenChange(false);
      setForm({ to: "", cc: "", bcc: "", replyTo: form.replyTo, subject: "", html: "" }); setFiles([]); setCcOpen(false);
      toast.success("Message sent through SES"); navigate({ to: "/inbox/$threadId", params: { threadId: t.id }, search: { inbox: t.inboxId } });
    },
  });
  const row = "flex items-center gap-3 border-b border-border py-1.5";
  const lbl = "w-16 shrink-0 text-[12.5px] text-muted-foreground";
  const bare = "h-8 min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-muted-foreground/60";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-3 sm:max-w-[680px]">
        <DialogHeader><DialogTitle>New message</DialogTitle><DialogDescription>Starts a thread. Replies land back in the same inbox.</DialogDescription></DialogHeader>
        <div className="rounded-lg border border-border bg-white px-4 pt-1">
          <div className={row}>
            <span className={lbl}>From</span>
            <Select value={sender} onValueChange={pickSender}>
              <SelectTrigger className="h-8 flex-1 border-0 bg-transparent px-0 shadow-none focus:ring-0"><SelectValue placeholder="Pick an inbox" /></SelectTrigger>
              <SelectContent>{options.map((o) => <SelectItem key={o.key} value={o.key}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className={row}><span className={lbl}>Reply-To</span><input value={form.replyTo} onChange={(e) => setForm({ ...form, replyTo: e.target.value })} className={cn(bare, "mono text-[12.5px]")} /></div>
          <div className={row}>
            <span className={lbl}>To</span>
            <input value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} placeholder="jane@example.com" className={bare} autoFocus />
            {!ccOpen && <button type="button" className="shrink-0 text-[12px] text-muted-foreground hover:text-foreground" onClick={() => setCcOpen(true)}>Cc Bcc</button>}
          </div>
          {ccOpen && (
            <>
              <div className={row}><span className={lbl}>Cc</span><input value={form.cc} onChange={(e) => setForm({ ...form, cc: e.target.value })} className={bare} /></div>
              <div className={row}><span className={lbl}>Bcc</span><input value={form.bcc} onChange={(e) => setForm({ ...form, bcc: e.target.value })} className={bare} /></div>
            </>
          )}
          <div className={cn(row, "border-b-0")}><span className={lbl}>Subject</span><input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Subject" className={cn(bare, "font-medium")} /></div>
        </div>
        <RichTextEditor value={form.html} onChange={(html) => setForm({ ...form, html })} compact minHeight={160} placeholder="Write your message…" />
        <AttachmentChips value={files} onRemove={(i) => setFiles(files.filter((_, j) => j !== i))} />
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <AttachmentPicker value={files} onChange={setFiles} />
            <AiWriter html={form.html} onHtml={(html) => setForm((f) => ({ ...f, html }))} onSubject={(subject) => setForm((f) => ({ ...f, subject }))} inboxId={inbox?.id} to={form.to} subject={form.subject} />
            <span className="truncate text-[11.5px] text-muted-foreground">{inbox?.signature ? `Signature added: "${inbox.signature.split("\n")[0]}"` : "No signature on this inbox"}</span>
          </div>
          <DialogActions onCancel={() => onOpenChange(false)} onSubmit={() => send.mutate()} label="Send" busy={send.isPending} disabled={!inbox || !form.to.includes("@") || !form.subject.trim() || !text.trim()} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
