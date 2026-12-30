import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Reply, Forward, Archive, ArchiveRestore, UserPlus, UserRound, Loader2, Send, MailOpen, Tag, Ellipsis, ChevronDown, ShieldAlert, ShieldCheck, Ban, Sparkles, Lock, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, isMailbox } from "@/lib/api";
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
import type { Attachment, Thread, ThreadDraft, ThreadMessage } from "@/lib/types";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Empty, Loading } from "@/components/page";
import { Pill, StatusBadge } from "@/components/status";
import { Field, DialogActions } from "@/components/form";
import { AiWriter } from "@/components/ai";
import { ContactSheet } from "@/components/contact-sheet";
import type { Editor } from "@tiptap/react";
import { labelTone } from "@/routes/_app/mailbox";

export const Route = createFileRoute("/_app/mailbox/$threadId")({ component: ThreadRoute });

/** Each conversation gets its own view, so a reply being written never shows under another one. */
function ThreadRoute() {
  const { threadId } = Route.useParams();
  return <ThreadView key={threadId} threadId={threadId} />;
}

/** How long after the last keystroke a reply being written is saved as the conversation's draft. */
const DRAFT_SAVE_MS = 800;
const draftHtml = (d?: ThreadDraft | null) => (d ? d.html ?? textToHtml(d.text) : "");

function ThreadView({ threadId }: { threadId: string }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { id: domainId } = useDomain();
  // Mailbox users have their own inbox only: no contacts, labels, triage or email log.
  const mailbox = isMailbox();
  const q = useQuery({ queryKey: ["thread", threadId], queryFn: () => api.thread(threadId) });
  const inbox = useQuery({ queryKey: ["inbox", q.data?.inboxId], queryFn: () => api.inbox(q.data!.inboxId), enabled: !!q.data });
  // The reply being written is the conversation's draft: kept on the server, so it is there again on
  // coming back, on another device and for a teammate, and gone once sent. Attachments are not kept.
  const [html, setReply] = useState(() => draftHtml(qc.getQueryData<Thread | null>(["thread", threadId])?.draft));
  /** Written here since the draft was last taken from the server; from then on the server's copy no longer replaces it. */
  const edited = useRef(false);
  /** What the server holds, the save in flight, and the latest text for the save on leaving. */
  const saved = useRef(html);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef(html);
  latest.current = html;
  const [draftState, setDraftState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const setHtml = (next: string) => { edited.current = true; setReply(next); setDraftState((s) => (s === "saved" ? "idle" : s)); };
  const putDraft = (draft: ThreadDraft | null) => {
    qc.setQueryData<Thread | null>(["thread", threadId], (old) => (old ? { ...old, draft } : old));
    qc.invalidateQueries({ queryKey: ["threads"] });
  };
  const saveDraft = (next: string) => {
    saved.current = next;
    setDraftState("saving");
    const run = saving.current.then(() => api.saveDraft(threadId, { text: stripHtml(next), html: next }))
      .then((draft) => { putDraft(draft); if (saved.current === next) setDraftState(draft ? "saved" : "idle"); })
      .catch(() => { if (saved.current === next) { saved.current = "\u0000"; setDraftState("failed"); } });
    saving.current = run;
    return run;
  };
  // A draft written elsewhere (a teammate, the AI) shows up as long as nothing was typed here.
  const serverDraft = q.data?.draft;
  useEffect(() => {
    if (edited.current || !q.data) return;
    const next = draftHtml(serverDraft);
    saved.current = next;
    setReply(next);
  }, [serverDraft?.updatedAt, !q.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const [files, setFiles] = useState<Attachment[]>([]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [contactOpen, setContactOpen] = useState(false);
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
    mutationFn: async () => {
      const signature = inbox.data?.signature;
      // A save still on its way must land before the reply, which removes the draft.
      await saving.current;
      return api.reply(threadId, signature ? `${text}\n\n${signature}` : text, { html: signature ? html + textToHtml(signature) : html, attachments: files });
    },
    onSuccess: () => { edited.current = false; saved.current = ""; setReply(""); setDraftState("idle"); setFiles([]); refresh(); qc.invalidateQueries({ queryKey: ["emails"] }); toast.success("Reply sent through SES"); } });
  // Saves a little after the writing pauses, and on leaving the conversation.
  useEffect(() => {
    if (!edited.current || html === saved.current || reply.isPending) return;
    const timer = setTimeout(() => saveDraft(html), DRAFT_SAVE_MS);
    return () => clearTimeout(timer);
  }, [html, reply.isPending]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (edited.current && latest.current !== saved.current) saveDraft(latest.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const discard = useMutation({
    mutationFn: async () => { await saving.current; await api.discardDraft(threadId); },
    onMutate: () => { edited.current = false; saved.current = ""; setReply(""); setDraftState("idle"); },
    onSuccess: () => { putDraft(null); toast("Draft discarded"); },
    onError: (e: Error) => toast.error(e.message),
  });
  const forward = useMutation({ mutationFn: () => api.forwardThread(threadId, fwdTo.trim(), fwdNote.trim()), onSuccess: () => { setFwd(false); toast.success(`Forwarded to ${fwdTo.trim()}`); setFwdTo(""); setFwdNote(""); qc.invalidateQueries({ queryKey: ["emails"] }); } });
  const update = useMutation({ mutationFn: (patch: Parameters<typeof api.updateThread>[1]) => api.updateThread(threadId, patch), onSuccess: refresh });
  const triage = useQuery({ queryKey: ["triage"], queryFn: api.triageSettings, staleTime: 60_000, enabled: !mailbox });
  const back = () => navigate({ to: "/mailbox", search: { inbox: t?.inboxId } });
  const block = useMutation({
    mutationFn: () => api.blockSender(threadId),
    onSuccess: (r) => { refresh(); qc.invalidateQueries({ queryKey: ["sender-rules"] }); toast(r.blocked ? `Blocked ${r.blocked}. Later mail from it is refused; undo under Settings, AI.` : "Moved to spam. The sender is one of your own addresses, so it was not blocked."); back(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const addContact = useMutation({ mutationFn: () => api.createContact(t!.domainId ?? domainId, { email: t!.participantEmail, name: t!.participants[0] }), onSuccess: (c) => { qc.invalidateQueries({ queryKey: ["contacts"] }); toast.success("Contact created", { action: { label: "Open", onClick: () => navigate({ to: "/contacts/$id", params: { id: c.id } }) } }); } });
  const t = q.data;
  // The sender, when they are already a saved contact of this domain.
  const who = t?.participantEmail.toLowerCase();
  const contactDomain = t?.domainId ?? domainId;
  const contact = useQuery({
    queryKey: ["contacts", contactDomain, "byEmail", who],
    queryFn: async () => (await api.contacts(contactDomain, { q: who })).rows.find((c) => c.email.toLowerCase() === who) ?? null,
    enabled: !!who && !mailbox,
  }).data;
  // A conversation opens with the top of its latest message at the top of the view, so a long message
  // reads from its start; the same when a new message arrives.
  const listRef = useRef<HTMLDivElement>(null);
  const count = t?.messages.length ?? 0;
  // Still where it was placed: false once the reader scrolls.
  const pinned = useRef(true);
  const placedAt = useRef(0);
  const toLatest = () => {
    const el = listRef.current;
    const last = el?.firstElementChild?.lastElementChild;
    if (!el || !last) return;
    el.scrollTop = last.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 12;
    placedAt.current = el.scrollTop;
  };
  useLayoutEffect(() => { pinned.current = true; toLatest(); }, [threadId, count]);
  const onScroll = () => { const el = listRef.current; if (el && Math.abs(el.scrollTop - placedAt.current) > 4) pinned.current = false; };
  // HTML messages get their height after they load, which moves the latest one: follow it unless the reader scrolled.
  const keepPlace = () => { if (pinned.current) toLatest(); };
  // Not found: deleted, or in a private inbox this person is not assigned to.
  if (q.isSuccess && !t) return <div className="flex h-full items-center justify-center p-6"><Empty icon={<Lock size={16} />} title="This conversation is not available" description="It was deleted, or it is in a private inbox that is not assigned to you." /></div>;
  if (!t) return <Loading />;
  const sig = inbox.data?.signature;
  const labels = [...new Set([...(triage.data?.labels ?? ["support", "sales", "billing"]), ...(t.label ? [t.label] : [])])];
  const notSpam = () => update.mutate({ spam: false }, { onSuccess: () => { qc.invalidateQueries({ queryKey: ["sender-rules"] }); toast("Back in the inbox. This sender will always be let through."); } });
  // What triage did with this conversation, shown while it still applies.
  const d = mailbox ? undefined : t.triage;
  const verdict = !d ? null : d.failed ? "Triage could not sort this one:" : d.by === "rule" ? null
    : t.spam && (d.action === "spam" || d.action === "block") ? (d.action === "block" ? "Triage moved this to spam and blocked the sender:" : "Triage moved this to spam:")
    : t.archived && d.action === "archive" ? "Triage archived this:" : null;
  const tooLarge = files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL;
  const canSend = !!text.trim() && !tooLarge && !reply.isPending;
  const hasDraft = !!text.trim() || !!t.draft;
  const replyTo = inbox.data?.replyTo ?? inbox.data?.receivingAddress ?? inbox.data?.address;
  const draftNote = draftState === "saving" ? "Saving…" : draftState === "failed" ? "Draft not saved" : !text.trim() ? ""
    : !edited.current && t.draft ? (t.draft.source === "ai" ? "Drafted by AI" : "Draft saved") : draftState === "saved" ? "Draft saved" : "";

  return (
    <div className="@container flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-white px-4 py-3 sm:px-5">
        <Button asChild variant="ghost" size="sm" className="-ml-2 h-8 shrink-0 lg:hidden"><Link to="/mailbox" search={{ inbox: t.inboxId }}><ArrowLeft size={14} /></Link></Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-[15px] font-semibold">{t.subject}</h2>
            {t.label && <Pill tone={labelTone(t.label)}>{t.label}</Pill>}
            {t.spam ? <Pill tone="amber">spam</Pill> : t.archived && <Pill>archived</Pill>}
          </div>
          <div className="truncate text-[12px] text-muted-foreground">{t.participants.join(", ")} <span className="mono">&lt;{t.participantEmail}&gt;</span> · via <span className="mono">{inbox.data?.address}</span></div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {mailbox ? null : contact
            ? <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" title="Contact details" onClick={() => setContactOpen(true)}><UserRound size={14} /></Button>
            : <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" title="Add as contact" onClick={() => addContact.mutate()} disabled={addContact.isPending || contact === undefined}><UserPlus size={14} /></Button>}
          {/* The everyday actions as buttons; the rest stay in the menu. */}
          <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" title={t.archived ? "Move to inbox" : "Archive"} aria-label={t.archived ? "Move to inbox" : "Archive"}
            onClick={() => update.mutate({ archived: !t.archived }, { onSuccess: () => { toast(t.archived ? "Moved back to inbox" : "Archived"); navigate({ to: "/mailbox", search: { inbox: t.inboxId } }); } })}>{t.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}</Button>
          <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" title="Reply" aria-label="Reply" onClick={openReply}><Reply size={15} /></Button>
          <Button variant="ghost" size="sm" className="h-8 text-muted-foreground" title="Forward" aria-label="Forward" onClick={() => setFwd(true)}><Forward size={15} /></Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="ghost" size="sm" className="h-8 text-muted-foreground" title="Actions" aria-label="Actions"><Ellipsis size={16} /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuItem onClick={openReply}><Reply size={14} /> Reply</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setFwd(true)}><Forward size={14} /> Forward</DropdownMenuItem>
              <DropdownMenuItem onClick={() => update.mutate({ unread: true }, { onSuccess: () => navigate({ to: "/mailbox", search: { inbox: t.inboxId } }) })}><MailOpen size={14} /> Mark unread</DropdownMenuItem>
              {!mailbox && <DropdownMenuSub>
                <DropdownMenuSubTrigger><Tag size={14} className="text-muted-foreground" /> Label{t.label && <span className="ml-auto pl-3 text-[12px] capitalize text-muted-foreground">{t.label}</span>}</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-40">
                  <DropdownMenuRadioGroup value={t.label ?? "none"} onValueChange={(v) => update.mutate({ label: v === "none" ? null : v })}>
                    <DropdownMenuRadioItem value="none">No label</DropdownMenuRadioItem>
                    {labels.map((l) => <DropdownMenuRadioItem key={l} value={l} className="capitalize">{l}</DropdownMenuRadioItem>)}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => update.mutate({ archived: !t.archived }, { onSuccess: () => { toast(t.archived ? "Moved back to inbox" : "Archived"); navigate({ to: "/mailbox", search: { inbox: t.inboxId } }); } })}>{t.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />} {t.archived ? "Unarchive" : "Archive"}</DropdownMenuItem>
              {t.spam
                ? <DropdownMenuItem title="Back to the inbox, and this sender is always let through" onClick={notSpam}><ShieldCheck size={14} /> Not spam</DropdownMenuItem>
                : <DropdownMenuItem onClick={() => update.mutate({ spam: true }, { onSuccess: () => { toast("Moved to spam"); back(); } })}><ShieldAlert size={14} /> Mark as spam</DropdownMenuItem>}
              <DropdownMenuItem title="Spam, and refuse later mail from this address" onClick={() => block.mutate()} disabled={block.isPending}><Ban size={14} /> Block sender</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {verdict && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-canvas px-4 py-2 text-[12.5px] sm:px-5">
          <Sparkles size={13} className="shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1"><span className="font-medium">{verdict}</span>{t.triage?.reason && <span className="text-muted-foreground"> {t.triage.reason}</span>}</span>
          {t.spam ? <Button variant="outline" size="sm" className="h-7 text-[12px]" onClick={notSpam}>Not spam</Button>
            : t.archived && t.triage?.action === "archive" ? <Button variant="outline" size="sm" className="h-7 text-[12px]" onClick={() => update.mutate({ archived: false }, { onSuccess: () => toast("Moved back to inbox") })}>Move to inbox</Button> : null}
        </div>
      )}

      <div ref={listRef} onScroll={onScroll} className="flex-1 overflow-y-auto px-4 py-5 sm:px-5">
        <div className="mx-auto max-w-[720px] space-y-4">
          {t.messages.map((m) => <Message key={m.id} message={m} onResize={keepPlace} linkDelivery={!mailbox} />)}
        </div>
      </div>

      {composing ? (
        <div className="border-t border-border bg-white px-4 py-3 sm:px-5 sm:py-4">
          <div className="mx-auto max-w-[720px]">
            <div className="mb-2 flex items-start gap-2 text-[12px] text-muted-foreground">
              {/* To and From as two tidy labelled rows; Reply-To only when it differs from the From address. */}
              <div className="grid min-w-0 flex-1 grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1 text-[12.5px]">
                <span className="text-muted-foreground">To</span>
                <span className="min-w-0 truncate font-medium text-foreground">{t.participantEmail}</span>
                <span className="text-muted-foreground">From</span>
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate text-foreground/80">{inbox.data?.address}</span>
                  {replyTo && replyTo !== inbox.data?.address && <span className="hidden shrink-0 rounded-full bg-muted px-2 py-px text-[11px] text-muted-foreground sm:inline">replies go to {replyTo}</span>}
                </span>
              </div>
              <button type="button" onClick={() => setComposing(false)} title="Hide reply" aria-label="Hide reply" className="-my-1 -mr-1 rounded-md p-1.5 hover:bg-muted hover:text-foreground"><ChevronDown size={15} /></button>
            </div>
            <div ref={replyRef} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canSend) reply.mutate(); }}>
              <RichTextEditor value={html} onChange={setHtml} onEditor={setEditor} compact minHeight={110} maxHeight="min(40vh, 360px)" placeholder="Write a reply… (⌘↵ to send)" />
            </div>
            <AttachmentChips value={files} onRemove={(i) => setFiles(files.filter((_, j) => j !== i))} className="mt-2" />
            <div className="mt-2 flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <AttachmentPicker value={files} onChange={setFiles} />
                <AiWriter editor={editor} html={html} onHtml={setHtml} threadId={threadId} />
                <span className="truncate text-[11.5px] text-muted-foreground">{sig ? `Signature added: "${sig.split("\n")[0]}"` : ""}{mailbox ? "" : `${sig ? " · " : ""}stops any automation this contact is in`}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {draftNote && <span className={cn("hidden whitespace-nowrap text-[11.5px] sm:inline", draftState === "failed" ? "text-rose" : "text-muted-foreground")}>{draftNote}</span>}
                {hasDraft && <Button variant="ghost" size="sm" className="h-8 px-2 text-muted-foreground" title="Discard draft" aria-label="Discard draft" onClick={() => discard.mutate()} disabled={discard.isPending || reply.isPending}><Trash2 size={14} /></Button>}
                <Button size="sm" onClick={() => reply.mutate()} disabled={!canSend}>{reply.isPending ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send</Button>
              </div>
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

      {contact && <ContactSheet contact={contact} open={contactOpen} onOpenChange={setContactOpen} />}
      <Dialog open={fwd} onOpenChange={setFwd}>
        <DialogContent className="sm:max-w-[540px]">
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
function Message({ message: m, onResize, linkDelivery = true }: { message: ThreadMessage; onResize: () => void; linkDelivery?: boolean }) {
  const [open, setOpen] = useState(false);
  const html = useMemo(() => (m.html ? prepareHtml(m.html, open) : null), [m.html, open]);
  const rich = !!html?.rich;
  const { body, quoted } = splitQuoted(m.text);
  const hasQuoted = rich ? html!.quoted : !!quoted;
  return (
    <div className={cn("flex items-start gap-3", m.direction === "out" && "flex-row-reverse")}>
      <span className={cn("sticky top-2 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ring-2 ring-white", m.direction === "out" ? "bg-brand text-white" : "bg-[#eef0f3] text-foreground/70")}>{initials(m.fromName || m.from)}</span>
      {/* A chat-style bubble: the corner by the avatar is tighter; mail you sent gets a faint brand tint. */}
      <div className={cn("min-w-0 rounded-2xl px-5 pt-3.5 pb-4", rich ? "flex-1" : "max-w-[85%]",
        m.direction === "out" ? "rounded-tr-md bg-brand/[0.055] ring-1 ring-brand/10" : "rounded-tl-md bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04),0_1px_3px_rgba(16,24,40,0.06)] ring-1 ring-black/[0.05]")}>
        <div className="mb-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-[13.5px] font-semibold tracking-[-0.01em] text-foreground">{m.fromName || m.from}</span>
          {m.fromName && <span className="min-w-0 truncate text-[12px] text-muted-foreground">{m.from}</span>}
          <span className="ml-auto flex items-center gap-2 self-center pl-3">
            {m.emailId && m.delivery && !linkDelivery && <StatusBadge status={m.delivery.status} className="h-5 px-2 text-[11px]" />}
            {m.emailId && m.delivery && linkDelivery && (
              <Link to="/emails/$id" params={{ id: m.emailId }} title={m.delivery.detail ?? "Open the delivery timeline"}>
                <StatusBadge status={m.delivery.status} className="h-5 px-2 text-[11px]" />
              </Link>
            )}
            <span className="text-[11.5px] whitespace-nowrap text-muted-foreground tabular-nums">{dateTime(m.at)}</span>
          </span>
        </div>
        {rich ? <MessageHtml document={html!.document} onResize={onResize} /> : <p className="text-[14px] leading-[1.65] break-words whitespace-pre-wrap text-foreground/90"><Linkified text={body} /></p>}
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
