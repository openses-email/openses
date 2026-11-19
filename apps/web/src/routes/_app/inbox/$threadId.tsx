import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Reply, Forward, Archive, ArchiveRestore, UserPlus, Loader2, Send, MailOpen, Tag, Ellipsis, ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { dateTime, initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { RichTextEditor } from "@/components/editor";
import { AttachmentPicker, AttachmentChips, MAX_TOTAL, stripHtml, textToHtml } from "@/components/attachments";
import { splitQuoted } from "@/lib/quoted";
import { Linkified, MessageHtml, prepareHtml } from "@/components/message-html";
import type { Attachment, ThreadMessage } from "@/lib/types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loading } from "@/components/page";
import { Pill, StatusBadge } from "@/components/status";
import { Field, DialogActions } from "@/components/form";
import { AiWriter } from "@/components/ai";
import { LABEL_TONE } from "@/routes/_app/inbox";

export const Route = createFileRoute("/_app/inbox/$threadId")({ component: ThreadView });

function ThreadView() {
  const { threadId } = Route.useParams();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { id: domainId } = useDomain();
  const q = useQuery({ queryKey: ["thread", threadId], queryFn: () => api.thread(threadId) });
  const inbox = useQuery({ queryKey: ["inbox", q.data?.inboxId], queryFn: () => api.inbox(q.data!.inboxId), enabled: !!q.data });
  const [html, setHtml] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const text = stripHtml(html);
  const [fwd, setFwd] = useState(false);
  const [fwdTo, setFwdTo] = useState("");
  const [fwdNote, setFwdNote] = useState("");
  const replyRef = useRef<HTMLDivElement>(null);
  // The composer starts folded on a phone, where it would cover most of the conversation.
  const [composing, setComposing] = useState(() => window.matchMedia("(min-width: 640px)").matches);
  const openReply = () => {
    setComposing(true);
    setTimeout(() => (replyRef.current?.querySelector<HTMLElement>("[contenteditable]") ?? replyRef.current)?.focus(), 50);
  };
  const refresh = () => { qc.invalidateQueries({ queryKey: ["thread", threadId] }); qc.invalidateQueries({ queryKey: ["threads"] }); qc.invalidateQueries({ queryKey: ["inboxes"] }); qc.invalidateQueries({ queryKey: ["stats"] }); };
  const reply = useMutation({
    mutationFn: () => {
      const signature = inbox.data?.signature;
      return api.reply(threadId, signature ? `${text}\n\n${signature}` : text, { html: signature ? html + textToHtml(signature) : html, attachments: files });
    },
    onSuccess: () => { setHtml(""); setFiles([]); refresh(); qc.invalidateQueries({ queryKey: ["emails"] }); toast.success("Reply sent through SES"); } });
  const forward = useMutation({ mutationFn: () => api.forwardThread(threadId, fwdTo.trim(), fwdNote.trim()), onSuccess: () => { setFwd(false); toast.success(`Forwarded to ${fwdTo.trim()}`); setFwdTo(""); setFwdNote(""); qc.invalidateQueries({ queryKey: ["emails"] }); } });
  const update = useMutation({ mutationFn: (patch: Parameters<typeof api.updateThread>[1]) => api.updateThread(threadId, patch), onSuccess: refresh });
  const addContact = useMutation({ mutationFn: () => api.createContact(domainId, { email: t!.participantEmail, name: t!.participants[0] }), onSuccess: (c) => { qc.invalidateQueries({ queryKey: ["contacts"] }); toast.success("Contact created", { action: { label: "Open", onClick: () => navigate({ to: "/contacts/$id", params: { id: c.id } }) } }); } });
  const t = q.data;
  // A conversation opens at its latest message, and stays there when a new one arrives.
  const listRef = useRef<HTMLDivElement>(null);
  const count = t?.messages.length ?? 0;
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    pinned.current = true;
  }, [threadId, count]);
  // HTML messages get their height after they load; the view stays at the end unless the reader scrolled up.
  const pinned = useRef(true);
  const onScroll = () => { const el = listRef.current; if (el) pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; };
  const keepAtEnd = () => { const el = listRef.current; if (el && pinned.current) el.scrollTop = el.scrollHeight; };
  if (!t) return <Loading />;
  const sig = inbox.data?.signature;
  const tooLarge = files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL;
  const canSend = !!text.trim() && !tooLarge && !reply.isPending;

  return (
    <div className="@container flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-white px-4 py-3 sm:px-5">
        <Button asChild variant="ghost" size="sm" className="-ml-2 h-8 shrink-0 lg:hidden"><Link to="/inbox" search={{ inbox: t.inboxId }}><ArrowLeft size={14} /></Link></Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-[15px] font-semibold">{t.subject}</h2>
            {t.label && <Pill tone={LABEL_TONE[t.label]}>{t.label}</Pill>}
            {t.archived && <Pill>archived</Pill>}
          </div>
          <div className="truncate text-[12px] text-muted-foreground">{t.participants.join(", ")} <span className="mono">&lt;{t.participantEmail}&gt;</span> · via <span className="mono">{inbox.data?.address}</span></div>
        </div>
        <div className="flex w-full items-center gap-1 @2xl:w-auto">
          <Select value={t.label ?? "none"} onValueChange={(v) => update.mutate({ label: v === "none" ? undefined : (v as "support" | "sales" | "billing") })}>
            <SelectTrigger className="mr-auto h-8 w-[124px] text-[12.5px] @2xl:mr-0"><Tag size={12} className="text-muted-foreground" /><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="none">No label</SelectItem><SelectItem value="support">Support</SelectItem><SelectItem value="sales">Sales</SelectItem><SelectItem value="billing">Billing</SelectItem></SelectContent>
          </Select>
          <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" title="Reply" onClick={openReply}><Reply size={14} /></Button>
          <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" title="Forward" onClick={() => setFwd(true)}><Forward size={14} /></Button>
          <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" title="Mark unread" onClick={() => update.mutate({ unread: true }, { onSuccess: () => navigate({ to: "/inbox", search: { inbox: t.inboxId } }) })}><MailOpen size={14} /></Button>
          <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" title="Add as contact" onClick={() => addContact.mutate()} disabled={addContact.isPending}><UserPlus size={14} /></Button>
          <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" title={t.archived ? "Unarchive" : "Archive"} onClick={() => update.mutate({ archived: !t.archived }, { onSuccess: () => { toast(t.archived ? "Moved back to inbox" : "Archived"); navigate({ to: "/inbox", search: { inbox: t.inboxId, archived: t.archived ? undefined : undefined } }); } })}>{t.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}</Button>
        </div>
      </div>

      <div ref={listRef} onScroll={onScroll} className="flex-1 overflow-y-auto px-4 py-5 sm:px-5">
        <div className="mx-auto max-w-[720px] space-y-4">
          {t.messages.map((m) => <Message key={m.id} message={m} onResize={keepAtEnd} />)}
        </div>
      </div>

      {composing ? (
        <div className="border-t border-border bg-white px-4 py-3 sm:px-5 sm:py-4">
          <div className="mx-auto max-w-[720px]">
            <div className="mb-2 flex items-start gap-2 text-[12px] text-muted-foreground">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                <Reply size={12} /> Reply as <span className="mono text-foreground">{inbox.data?.address}</span> to <span className="text-foreground">{t.participantEmail}</span>
                <span className="hidden text-muted-foreground/60 sm:inline">·</span> <span className="hidden sm:inline">Reply-To <span className="mono text-foreground">{inbox.data?.replyTo ?? inbox.data?.receivingAddress ?? inbox.data?.address}</span></span>
              </div>
              <button type="button" onClick={() => setComposing(false)} title="Hide reply" aria-label="Hide reply" className="-my-1 -mr-1 rounded-md p-1.5 hover:bg-muted hover:text-foreground"><ChevronDown size={15} /></button>
            </div>
            <div ref={replyRef} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSend) reply.mutate(); }}>
              <RichTextEditor value={html} onChange={setHtml} compact minHeight={110} placeholder="Write a reply… (⌘↵ to send)" />
            </div>
            <AttachmentChips value={files} onRemove={(i) => setFiles(files.filter((_, j) => j !== i))} className="mt-2" />
            <div className="mt-2 flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <AttachmentPicker value={files} onChange={setFiles} />
                <AiWriter html={html} onHtml={setHtml} threadId={threadId} />
                <span className="truncate text-[11.5px] text-muted-foreground">{sig ? `Signature added: "${sig.split("\n")[0]}" · ` : ""}stops any sequence this contact is in</span>
              </div>
              <Button size="sm" onClick={() => reply.mutate()} disabled={!canSend}>{reply.isPending ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send</Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="border-t border-border bg-white px-4 py-2.5 sm:px-5">
          <button type="button" onClick={openReply} className="mx-auto flex h-10 w-full max-w-[720px] items-center gap-2 rounded-lg border border-border px-3 text-left text-[13.5px] text-muted-foreground hover:border-foreground/30">
            <Reply size={14} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">{text.trim() || files.length ? `Draft: ${text.trim() || `${files.length} attachment${files.length === 1 ? "" : "s"}`}` : `Reply to ${t.participantEmail}`}</span>
          </button>
        </div>
      )}

      <Dialog open={fwd} onOpenChange={setFwd}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader><DialogTitle>Forward thread</DialogTitle><DialogDescription>Sends the whole conversation as one email from {inbox.data?.address}. Attachments are not included.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <Field label="To"><Input value={fwdTo} onChange={(e) => setFwdTo(e.target.value)} placeholder="devon@acme.com" className="h-9" autoFocus /></Field>
            <Field label="Note (optional)"><Textarea value={fwdNote} onChange={(e) => setFwdNote(e.target.value)} rows={3} placeholder="Can you take this one?" /></Field>
          </div>
          <DialogActions onCancel={() => setFwd(false)} onSubmit={() => forward.mutate()} label="Forward" disabled={!fwdTo.includes("@")} busy={forward.isPending} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

const CHIP = "inline-flex h-6 items-center rounded-full bg-foreground/[0.06] px-2.5";

/** A line under a sent message that did not simply go through: why, and what happens next. */
function DeliveryNote({ delivery: d }: { delivery: NonNullable<ThreadMessage["delivery"]> }) {
  const note = {
    delayed: { cls: "text-amber", text: "The recipient's server has not accepted it yet. Amazon SES keeps retrying for up to 14 hours." },
    bounced: { cls: "text-rose", text: "Not delivered. The recipient's server refused it." },
    complained: { cls: "text-rose", text: "The recipient marked it as spam." },
    rejected: { cls: "text-rose", text: "Amazon SES did not send it." },
    failed: { cls: "text-rose", text: "It could not be sent." },
  }[d.status as string];
  if (!note) return null;
  return (
    <p className={cn("mt-2.5 border-t border-foreground/10 pt-2 text-[12px]", note.cls)}>
      {note.text}
      {d.detail && <span className="mt-0.5 block font-mono text-[11px] break-words text-muted-foreground">{d.detail}</span>}
    </p>
  );
}

const QUOTE_TOGGLE = "mt-2 inline-flex h-4 items-center rounded-full bg-foreground/[0.07] px-1.5 text-muted-foreground hover:bg-foreground/[0.12] hover:text-foreground";

/**
 * One message of a conversation. Formatted mail (a newsletter, a receipt, anything with links or
 * images) is shown as its HTML; plain writing is shown as text. Either way the earlier mail it
 * quotes is folded away behind a toggle.
 */
function Message({ message: m, onResize }: { message: ThreadMessage; onResize: () => void }) {
  const [open, setOpen] = useState(false);
  const html = useMemo(() => (m.html ? prepareHtml(m.html, open) : null), [m.html, open]);
  const rich = !!html?.rich;
  const { body, quoted } = splitQuoted(m.text);
  const hasQuoted = rich ? html!.quoted : !!quoted;
  return (
    <div className={cn("flex items-start gap-3", m.direction === "out" && "flex-row-reverse")}>
      <span className={cn("sticky top-2 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold", m.direction === "out" ? "bg-foreground text-white" : "bg-muted text-foreground/70")}>{initials(m.fromName || m.from)}</span>
      <div className={cn("min-w-0 rounded-xl border px-4 py-3", rich ? "flex-1" : "max-w-[85%]", m.direction === "out" ? "border-foreground/10 bg-muted" : "border-border bg-white")}>
        <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[12px]">
          {m.fromName && <span className={cn(CHIP, "font-medium text-foreground")}>{m.fromName}</span>}
          <span className={cn(CHIP, "min-w-0 truncate text-muted-foreground")}>{m.from}</span>
          <span className="ml-auto flex items-center gap-1.5 pl-3">
            {m.emailId && m.delivery && (
              <Link to="/emails/$id" params={{ id: m.emailId }} title={m.delivery.detail ?? "Open the delivery timeline"}>
                <StatusBadge status={m.delivery.status} className="h-6" />
              </Link>
            )}
            <span className={cn(CHIP, "text-muted-foreground")}>{dateTime(m.at)}</span>
          </span>
        </div>
        {rich ? <MessageHtml document={html!.document} onResize={onResize} /> : <p className="text-[13.5px] leading-relaxed break-words whitespace-pre-wrap"><Linkified text={body} /></p>}
        {hasQuoted && (
          <button type="button" onClick={() => setOpen(!open)} title={open ? "Hide quoted text" : "Show quoted text"} aria-expanded={open} className={QUOTE_TOGGLE}>
            <Ellipsis size={14} />
          </button>
        )}
        {!rich && open && quoted && <p className="mt-2 border-l-2 border-border pl-3 text-[12.5px] leading-relaxed break-words whitespace-pre-wrap text-muted-foreground"><Linkified text={quoted} /></p>}
        <AttachmentChips value={m.attachments.filter((a) => !a.inline)} className="mt-2.5" />
        {m.delivery && <DeliveryNote delivery={m.delivery} />}
      </div>
    </div>
  );
}
