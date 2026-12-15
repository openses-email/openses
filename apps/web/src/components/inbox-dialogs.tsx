// Dialogs for the Inbox: create inbox, inbox settings, compose a new message.
import { useEffect, useState } from "react";
import { useNavigate, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Bell, ChevronRight, Inbox as InboxIcon, Loader2, Lock, Trash2, UserPlus } from "lucide-react";
import { toast } from "sonner";
import type { Editor } from "@tiptap/react";
import { api, isAdmin, isMailbox } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import type { Inbox, ListedInbox } from "@/lib/types";
import { CopyValue } from "@/components/copy-value";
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
  const EMPTY = { local: "", name: "", signature: "", replyTo: "", notify: true, private: false };
  const [form, setForm] = useState(EMPTY);
  const [people, setPeople] = useState<string[]>([]);
  const admin = isAdmin();
  const create = useMutation({
    mutationFn: () => api.createInbox(domainId, { address: form.local.trim().toLowerCase(), name: form.name.trim() || form.local, signature: form.signature, replyTo: form.replyTo.trim() || null, notify: form.notify, private: form.private, assignees: form.private ? people : undefined }),
    onSuccess: (i) => {
      qc.invalidateQueries({ queryKey: ["inboxes"] }); qc.invalidateQueries({ queryKey: ["checklist"] }); qc.invalidateQueries({ queryKey: ["me"] }); qc.invalidateQueries({ queryKey: ["senderGroups"] }); qc.invalidateQueries({ queryKey: ["fromAddresses"] });
      setForm(EMPTY); setPeople([]); onOpenChange(false); toast.success(`Inbox ${i.address} created`); onCreated(i);
    },
  });
  const localOk = /^[a-z0-9._+-]+$/i.test(form.local.trim());
  const local = form.local.trim().toLowerCase() || "support";
  // Replies go to the address that receives: the receiving subdomain when the domain uses one.
  const replyDefault = `${local}@${(domain?.inbound ? domain.inboundDomain : domain?.name) ?? ""}`;
  const [more, setMore] = useState(false);
  const brand = domain?.fromName || domain?.name?.split(".")[0] || "Acme";
  const display = form.name.trim() || `${brand.charAt(0).toUpperCase()}${brand.slice(1)} Support`;
  // Mail arrives at the receiving subdomain when the domain uses one.
  const receivesAt = domain?.inboundDomain && domain.inboundDomain !== domain.name ? domain.inboundDomain : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[620px]">
        <DialogHeader className="flex-row items-start gap-3 border-b border-border px-6 pt-6 pb-5 text-left">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand"><InboxIcon size={19} /></span>
          <span className="min-w-0 space-y-1">
            <DialogTitle>New inbox</DialogTitle>
            <DialogDescription>An address that receives mail{receivesAt ? <> at <span className="mono">{receivesAt}</span></> : null} and replies through your SES.</DialogDescription>
          </span>
        </DialogHeader>

        <div className="max-h-[min(560px,65vh)] space-y-4 overflow-y-auto px-6 py-5">
          {domain && !domain.inbound && (
            <div className="flex items-start gap-2 rounded-lg bg-amber-soft px-3 py-2.5 text-[12.5px] text-amber"><AlertTriangle size={14} className="mt-0.5 shrink-0" /><span>Receiving is off for {domain.name}. Turn it on under <Link to="/domains/$id" params={{ id: domain.id }} className="font-medium underline">Domains</Link> to get mail here. You can create the inbox now.</span></div>
          )}
          <Field label="Address">
            <div className="flex h-11 items-center rounded-lg border border-input bg-white transition-shadow focus-within:border-brand/50 focus-within:ring-[3px] focus-within:ring-brand/15">
              <input value={form.local} onChange={(e) => setForm({ ...form, local: e.target.value })} placeholder="support" className="mono h-full min-w-0 flex-1 bg-transparent px-3.5 text-[14px] outline-none placeholder:text-muted-foreground/50" autoFocus />
              <span className="mono shrink-0 pr-3.5 text-[13px] text-muted-foreground">@{domain?.name}</span>
            </div>
            {form.local.trim() && !localOk && <p className="text-[12px] text-rose">Letters, numbers, dots, dashes, underscores and + only.</p>}
          </Field>
          <Field label="Display name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={display} className="h-10" /></Field>

          {/* How a reply from this inbox will look in someone's mail app. */}
          <div className="flex items-center gap-3 rounded-xl border border-dashed border-border bg-canvas px-3.5 py-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-[13px] font-semibold uppercase text-white">{display[0]}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-semibold">{display}</span>
              <span className="mono block truncate text-[12px] text-muted-foreground">{local}@{domain?.name}</span>
            </span>
            <span className="shrink-0 text-[11px] text-muted-foreground">How replies look</span>
          </div>

          {aliases.length > 0 && (
            <div className="rounded-lg bg-canvas px-3 py-2.5 text-[12px] text-muted-foreground">
              Also created on {aliases.map((a) => a.name).join(" and ")}: <span className="mono text-foreground">{aliases.map((a) => `${local}@${a.name}`).join(", ")}</span>. Same name and signature; replies from any of them land here.
            </div>
          )}

          <div className="divide-y divide-border rounded-xl border border-border">
            <label className="flex cursor-pointer items-center justify-between gap-4 px-3.5 py-3">
              <span className="flex items-start gap-3"><Bell size={15} className="mt-0.5 shrink-0 text-muted-foreground" /><span><span className="block text-[13px] font-medium">Email the team about new mail</span><span className="block text-[12px] text-muted-foreground">One notification per new thread, to every active member.</span></span></span>
              <Switch checked={form.notify} onCheckedChange={(v) => setForm({ ...form, notify: v })} />
            </label>
            {admin && (
              <label className="flex cursor-pointer items-center justify-between gap-4 px-3.5 py-3">
                <span className="flex items-start gap-3"><Lock size={15} className="mt-0.5 shrink-0 text-muted-foreground" /><span><span className="block text-[13px] font-medium">Private inbox</span><span className="block text-[12px] text-muted-foreground">Only the people you assign can read it and send from it. Owners and admins manage it but cannot read it.</span></span></span>
                <Switch checked={form.private} onCheckedChange={(v) => setForm({ ...form, private: v })} />
              </label>
            )}
          </div>
          {admin && form.private && <AssigneePicker value={people} onChange={setPeople} />}

          <div>
            <button type="button" onClick={() => setMore((v) => !v)} className="flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground hover:text-foreground">
              <ChevronRight size={14} className={cn("transition-transform", more && "rotate-90")} /> Signature and Reply-To
            </button>
            {more && (
              <div className="mt-3 space-y-4">
                <Field label="Signature"><Textarea value={form.signature} onChange={(e) => setForm({ ...form, signature: e.target.value })} rows={2} placeholder={`— Jane, ${display}`} /></Field>
                <Field label="Reply-To" hint={`Leave empty to use ${replyDefault}.`}><Input value={form.replyTo} onChange={(e) => setForm({ ...form, replyTo: e.target.value })} placeholder={replyDefault} className="mono h-10 text-[12.5px]" /></Field>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 rounded-b-2xl border-t border-border bg-canvas px-6 py-3.5">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => create.mutate()} disabled={!localOk || create.isPending}>{create.isPending && <Loader2 size={13} className="animate-spin" />} Create inbox</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function InboxSettingsDialog({ inbox, open, onOpenChange, onDeleted, admin = false }: { inbox: ListedInbox | undefined; open: boolean; onOpenChange: (v: boolean) => void; onDeleted: () => void; admin?: boolean }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: "", signature: "", replyTo: "", private: false });
  const [people, setPeople] = useState<string[]>([]);
  const [del, setDel] = useState(false);
  useEffect(() => {
    if (inbox && open) {
      setForm({ name: inbox.name, signature: inbox.signature, replyTo: inbox.replyTo ?? "", private: inbox.private });
      setPeople((inbox.assignees ?? []).map((a) => a.userId));
    }
  }, [inbox, open]);
  const save = useMutation({
    mutationFn: async () => {
      await api.updateInbox(inbox!.id, { name: form.name.trim(), signature: form.signature, replyTo: form.replyTo.trim() || null, ...(admin ? { private: form.private } : {}) });
      if (admin) await api.setInboxAssignees(inbox!.id, people);
    },
    onSuccess: () => { ["inboxes", "inbox", "senderGroups", "threads", "members", "stats"].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); onOpenChange(false); toast.success("Inbox saved"); },
    onError: (e: Error) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: () => api.removeInbox(inbox!.id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["inboxes"] }); qc.invalidateQueries({ queryKey: ["threads"] }); qc.invalidateQueries({ queryKey: ["stats"] }); setDel(false); onOpenChange(false); toast.success("Inbox deleted"); onDeleted(); },
  });
  if (!inbox) return null;
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[600px]">
          <DialogHeader><DialogTitle className="flex items-center gap-2">Inbox settings{inbox.private && <Lock size={14} className="text-muted-foreground" />}</DialogTitle><DialogDescription className="mono">{inbox.address}</DialogDescription></DialogHeader>
          {!inbox.canRead && (
            <div className="flex items-start gap-2 rounded-lg bg-canvas px-3 py-2.5 text-[12.5px] text-muted-foreground"><Lock size={13} className="mt-0.5 shrink-0" /><span>This inbox is private and you are not assigned to it, so you cannot read its mail. You can change who it is assigned to, or delete it.</span></div>
          )}
          <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
            <Field label="Display name"><Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="h-9" /></Field>
            <Field label="Signature" hint="Appended to every reply."><Textarea value={form.signature} onChange={(e) => setForm({ ...form, signature: e.target.value })} rows={2} /></Field>
            <Field label="Reply-To" hint={`Optional. Defaults to ${inbox.receivingAddress ?? inbox.address} if left empty.`}><Input value={form.replyTo} onChange={(e) => setForm({ ...form, replyTo: e.target.value })} placeholder={inbox.receivingAddress ?? inbox.address} className="mono h-9 text-[12.5px]" /></Field>
            {inbox.aliases.length > 0 && (
              <Field label="Alias addresses" hint="Created automatically for each alias domain; removed when the alias is removed.">
                <div className="flex flex-wrap gap-1.5">{inbox.aliases.map((a) => <span key={a.address} className="mono rounded-md bg-muted px-2 py-1 text-[12px]">{a.address}</span>)}</div>
              </Field>
            )}
            {admin && <PrivateToggle checked={form.private} onChange={(v) => setForm({ ...form, private: v })} />}
            {admin && <AssigneePicker value={people} onChange={setPeople} hint={form.private ? "Only these people read and send from this inbox." : "Assigned people keep this inbox when it is made private."} />}
            {admin && <InviteForInbox inbox={inbox} />}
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
  // A mailbox user writes from their own addresses only: the inboxes assigned to them and their aliases.
  const mailbox = isMailbox();
  const listed = useQuery({ queryKey: ["inboxes", mailbox ? "mine" : domainId], queryFn: () => api.inboxes(mailbox ? undefined : domainId), enabled: mailbox || !!domainId });
  const inboxes = { ...listed, data: listed.data?.filter((i) => i.canRead) };
  // One option per address: the inbox's main address and each alias address.
  const options = (inboxes.data ?? []).flatMap((i) => [{ key: i.id, inboxId: i.id, address: i.address, label: `${i.name} <${i.address}>` }, ...i.aliases.map((a) => ({ key: `${i.id}:${a.address}`, inboxId: i.id, address: a.address, label: `${i.name} <${a.address}>` }))]);
  const [sender, setSender] = useState("");
  const [form, setForm] = useState({ to: "", cc: "", bcc: "", replyTo: "", subject: "", html: "" });
  const [ccOpen, setCcOpen] = useState(false);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [editor, setEditor] = useState<Editor | null>(null);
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
      toast.success("Message sent through SES"); navigate({ to: "/mailbox/$threadId", params: { threadId: t.id }, search: { inbox: t.inboxId } });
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
        <RichTextEditor value={form.html} onChange={(html) => setForm((f) => ({ ...f, html }))} onEditor={setEditor} compact minHeight={160} placeholder="Write your message…" />
        <AttachmentChips value={files} onRemove={(i) => setFiles(files.filter((_, j) => j !== i))} />
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <AttachmentPicker value={files} onChange={setFiles} />
            <AiWriter editor={editor} html={form.html} onHtml={(html) => setForm((f) => ({ ...f, html }))} onSubject={(subject) => setForm((f) => ({ ...f, subject }))} inboxId={inbox?.id} to={form.to} subject={form.subject} />
            <span className="truncate text-[11.5px] text-muted-foreground">{inbox?.signature ? `Signature added: "${inbox.signature.split("\n")[0]}"` : "No signature on this inbox"}</span>
          </div>
          <DialogActions onCancel={() => onOpenChange(false)} onSubmit={() => send.mutate()} label="Send" busy={send.isPending} disabled={!inbox || !form.to.includes("@") || !form.subject.trim() || !text.trim()} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PrivateToggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2.5">
      <div>
        <div className="flex items-center gap-1.5 text-[13px] font-medium"><Lock size={12} /> Private inbox</div>
        <div className="text-[12px] text-muted-foreground">Only the people assigned below can read it and send from it. Owners and admins manage it but cannot read it.</div>
      </div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/** Active members of the account, ticked when the inbox is assigned to them. */
function AssigneePicker({ value, onChange, hint }: { value: string[]; onChange: (v: string[]) => void; hint?: string }) {
  const members = useQuery({ queryKey: ["members"], queryFn: api.members });
  const active = (members.data ?? []).filter((m) => m.status === "active");
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <Field label="Assigned to" hint={hint}>
      <div className="divide-y divide-border rounded-lg border border-border">
        {active.map((m) => (
          <label key={m.id} className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-[13px] hover:bg-canvas">
            <input type="checkbox" checked={value.includes(m.id)} onChange={() => toggle(m.id)} className="h-3.5 w-3.5 accent-foreground" />
            <span className="min-w-0 flex-1 truncate">{m.name} <span className="text-muted-foreground">{m.email}</span></span>
            <span className="shrink-0 text-[11.5px] capitalize text-muted-foreground">{m.role}</span>
          </label>
        ))}
        {members.data && !active.length && <div className="px-3 py-2 text-[12.5px] text-muted-foreground">No members yet.</div>}
      </div>
    </Field>
  );
}

/** Invites a new person who gets this inbox and nothing else (the mailbox role). */
function InviteForInbox({ inbox }: { inbox: Inbox }) {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const invite = useMutation({
    mutationFn: () => api.invite(email.trim(), "mailbox", [inbox.id]),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["members"] }); setLink(r.link); setEmail(""); toast.success(r.link ? "Invitation link ready" : `Invitation sent to ${r.email}`); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Field label="Invite a person for this inbox" hint="They sign in and see this inbox only: no other inboxes, contacts or settings.">
      <div className="flex gap-2">
        <Input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="jane@company.com" className="h-9" />
        <Button variant="outline" className="h-9 shrink-0" disabled={!email.includes("@") || invite.isPending} onClick={() => invite.mutate()}><UserPlus size={13} /> Invite</Button>
      </div>
      {link && <div className="mt-2 rounded-md bg-canvas px-2.5 py-2 text-[12px]"><div className="mb-1 text-muted-foreground">Send this link to them. It works once and expires in 14 days.</div><CopyValue text={link} /></div>}
    </Field>
  );
}
