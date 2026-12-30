import { createFileRoute, Link, Outlet, useNavigate, useParams } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useEffect, useRef, useState } from "react";
import { Search, Inbox as InboxIcon, Settings2, PenSquare, Plus, RefreshCw, Archive, ArchiveRestore, Check, Mail, MailOpen, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { api, isAdmin, isMailbox } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { num, relative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Pill } from "@/components/status";
import { Empty, EmptyNote } from "@/components/page";
import { Pager, parsePage } from "@/components/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NewInboxDialog, InboxSettingsDialog, ComposeMessageDialog } from "@/components/inbox-dialogs";

type Search = { inbox?: string; unread?: boolean; archived?: boolean; spam?: boolean; sent?: boolean; drafts?: boolean; q?: string; page?: number };
export const Route = createFileRoute("/_app/mailbox")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    inbox: typeof s.inbox === "string" && s.inbox ? s.inbox : undefined,
    unread: s.unread === true ? true : undefined,
    archived: s.archived === true ? true : undefined,
    spam: s.spam === true ? true : undefined,
    sent: s.sent === true ? true : undefined,
    drafts: s.drafts === true ? true : undefined,
    q: typeof s.q === "string" && s.q ? s.q : undefined,
    page: parsePage(s.page),
  }),
  component: InboxLayout,
});

const LABEL_TONE: Record<string, "blue" | "violet" | "amber"> = { support: "blue", sales: "violet", billing: "amber" };
/** Labels are free text; the three built-in ones keep their colours. */
export const labelTone = (label: string) => LABEL_TONE[label] ?? "neutral";

function InboxLayout() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/mailbox" });
  const params = useParams({ strict: false }) as { threadId?: string };
  const { id: domainId, domain, loading: domainLoading } = useDomain();
  // A mailbox user's inboxes can be on several domains: they see all of theirs, without a domain switcher.
  const mailbox = isMailbox();
  const admin = isAdmin();
  const scope = mailbox ? undefined : domainId;
  const listed = useQuery({ queryKey: ["inboxes", mailbox ? "mine" : domainId], queryFn: () => api.inboxes(scope), enabled: mailbox || !!domainId });
  const threads = useQuery({ queryKey: ["threads", scope ?? "mine", search], queryFn: () => api.threads(scope, { inboxId: search.inbox, q: search.q, unread: search.unread, archived: search.archived, spam: search.spam, sent: search.sent, drafts: search.drafts, page: search.page }), enabled: mailbox || !!domainId, placeholderData: (p) => p });
  // Owners and admins also get the private inboxes they manage but are not assigned to; those cannot be opened.
  const inboxes = { ...listed, data: listed.data?.filter((i) => i.canRead) };
  const locked = listed.data?.filter((i) => !i.canRead) ?? [];
  const [newOpen, setNewOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [managing, setManaging] = useState<string | undefined>();
  const [composeOpen, setComposeOpen] = useState(false);
  const qc = useQueryClient();
  // Checks for new mail: the list, the unread counts and the open conversation.
  const refresh = () => Promise.all(["threads", "inboxes", "thread"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const current = inboxes.data?.find((i) => i.id === search.inbox);
  const settingsFor = listed.data?.find((i) => i.id === (managing ?? search.inbox));
  const counts = useQuery({ queryKey: ["threads", "counts", scope ?? "mine", search.inbox ?? "all"], queryFn: () => api.threadCounts(scope, search.inbox), enabled: !mailbox && !!domainId });
  const totalUnread = inboxes.data?.reduce((a, i) => a + i.unread, 0) ?? 0;
  const set = (patch: Partial<Search>) => navigate({ to: "/mailbox", search: (s) => ({ ...s, page: undefined, ...patch }) });
  const showList = !params.threadId;
  // The archive button on a row (shown on hover): archives, or in Archived moves back, with an undo.
  const archive = async (id: string, archived: boolean) => {
    await api.updateThread(id, { archived });
    if (params.threadId === id) navigate({ to: "/mailbox", search: (s) => s });
    await refresh();
    toast(archived ? "Archived" : "Moved to inbox", { action: { label: "Undo", onClick: async () => { await api.updateThread(id, { archived: !archived }); await refresh(); } } });
  };
  // Several conversations at once: ticked in the list, then archived, marked or moved together.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState(false);
  const lastTicked = useRef<string | undefined>(undefined);
  const view = JSON.stringify([scope, search]);
  useEffect(() => { setSelected(new Set()); lastTicked.current = undefined; }, [view]);
  const rows = threads.data?.rows ?? [];
  const picked = rows.filter((r) => selected.has(r.id));
  // Shift-click ticks everything between this row and the one ticked before it.
  const tick = (id: string, range: boolean) => {
    const next = new Set(selected);
    const from = rows.findIndex((r) => r.id === lastTicked.current), to = rows.findIndex((r) => r.id === id);
    if (range && from >= 0 && to >= 0) for (const r of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(r.id);
    else if (next.has(id)) next.delete(id);
    else next.add(id);
    lastTicked.current = id;
    setSelected(next);
  };
  const bulk = async (patch: Parameters<typeof api.updateThread>[1], done: string, undo?: Parameters<typeof api.updateThread>[1]) => {
    const ids = picked.map((r) => r.id);
    const run = async (change: typeof patch) => (await Promise.allSettled(ids.map((id) => api.updateThread(id, change)))).filter((r) => r.status === "rejected").length;
    setWorking(true);
    const failed = await run(patch).finally(() => setWorking(false));
    // A conversation that left this folder is no longer the open one.
    if (params.threadId && ids.includes(params.threadId) && (patch.archived !== undefined || patch.spam !== undefined || patch.unread)) navigate({ to: "/mailbox", search: (s) => s });
    setSelected(new Set());
    await refresh();
    const n = ids.length - failed;
    if (failed) toast.error(`${failed} of ${ids.length} could not be changed`);
    if (n) toast(`${n} ${n === 1 ? "conversation" : "conversations"} ${done}`, undo && !failed ? { action: { label: "Undo", onClick: async () => { await run(undo); await refresh(); } } } : undefined);
  };
  // What fits the folder that is open: Archived offers the way back, Spam offers "Not spam".
  const bulkActions = [
    ...(search.spam ? [] : [search.archived
      ? { label: "Move to inbox", icon: ArchiveRestore, run: () => bulk({ archived: false }, "moved to inbox", { archived: true }) }
      : { label: "Archive", icon: Archive, run: () => bulk({ archived: true }, "archived", { archived: false }) }]),
    picked.some((r) => r.unread)
      ? { label: "Mark read", icon: MailOpen, run: () => bulk({ unread: false }, "marked read") }
      : { label: "Mark unread", icon: Mail, run: () => bulk({ unread: true }, "marked unread") },
    search.spam
      ? { label: "Not spam", icon: ShieldCheck, run: () => bulk({ spam: false }, "moved to inbox") }
      : { label: "Mark as spam", icon: ShieldAlert, run: () => bulk({ spam: true }, "moved to spam", { spam: false }) },
  ];
  // After a refresh the domain and its inboxes take a moment: show nothing until both are known,
  // instead of an empty "0 inboxes" list that turns into the real one.
  if (!mailbox && (domainLoading || (!!domain && !listed.data))) return null;
  const noInboxes = inboxes.data && inboxes.data.length === 0 && !locked.length;

  if (noInboxes && mailbox) {
    return <div className="flex h-full items-center justify-center"><Empty icon={<InboxIcon size={16} />} title="No inbox is assigned to you yet" description="Ask an admin of this account to assign you an address." /></div>;
  }
  if (noInboxes) {
    return (
      <div className="flex h-full items-center justify-center">
        <Empty icon={<InboxIcon size={16} />} title={`No inbox on ${domain?.name ?? "this domain"} yet`} description="An inbox is an address like support@ that receives mail here and replies through your SES." action={<Button onClick={() => setNewOpen(true)}><Plus size={14} /> Create an inbox</Button>} />
        <NewInboxDialog open={newOpen} onOpenChange={setNewOpen} onCreated={(i) => set({ inbox: i.id })} />
      </div>
    );
  }

  return (
    <div className="flex h-full">
      <div className={cn("flex w-full shrink-0 flex-col border-r border-border bg-white lg:w-[380px]", !showList && "hidden lg:flex")}>
        <div className="border-b border-border px-4 pt-3.5 pb-3">
          {/* Mailbox users pick inboxes and folders in the mail menu (mail-menu.tsx); here they search. */}
          {mailbox ? (
            <div className="mb-2.5 flex items-center gap-1.5 max-lg:hidden">
              <span className="min-w-0 flex-1 truncate text-[16px] font-semibold tracking-[-0.02em]">{search.drafts ? "Drafts" : search.sent ? "Sent" : search.unread ? "Unread" : search.archived ? "Archived" : search.spam ? "Spam" : "Inbox"}{current && <span className="mono ml-2 text-[11.5px] font-normal text-muted-foreground">{current.address}</span>}</span>
              <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" title="Check for new mail" aria-label="Refresh" disabled={threads.isFetching} onClick={refresh}><RefreshCw size={14} className={cn(threads.isFetching && "animate-spin")} /></Button>
            </div>
          ) : (
          <div className="mb-2.5 flex items-center gap-1.5">
            {/* The sidebar lists the inboxes and adds new ones (shell.tsx); here is which one is open. */}
            <span className="min-w-0 flex-1 px-1.5">
              <span className="block truncate text-[16px] font-semibold tracking-[-0.02em]">{current ? current.name : "All inboxes"}</span>
              <span className="block truncate text-[12px] text-muted-foreground">{current ? current.address : `${inboxes.data?.length ?? 0} ${inboxes.data?.length === 1 ? "inbox" : "inboxes"} on ${domain?.name}`} · {num(threads.data?.total ?? 0)} threads</span>
            </span>
            <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" title="Check for new mail" aria-label="Refresh" disabled={threads.isFetching} onClick={refresh}><RefreshCw size={14} className={cn(threads.isFetching && "animate-spin")} /></Button>
            {current && !mailbox && <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" title="Inbox settings" onClick={() => { setManaging(undefined); setSettingsOpen(true); }}><Settings2 size={15} /></Button>}
            <Button size="sm" className="h-8" onClick={() => setComposeOpen(true)}><PenSquare size={13} /> New</Button>
          </div>
          )}
          <div className="relative">
            <Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
            <Input key={search.q ?? ""} defaultValue={search.q ?? ""} placeholder="Search threads" className="h-8 pl-9 text-[13px]" onKeyDown={(e) => { if (e.key === "Enter") set({ q: (e.target as HTMLInputElement).value || undefined }); }} />
          </div>
          {/* The folders on one compact line; it scrolls sideways rather than wrapping in a narrow column. */}
          {picked.length > 0 && (
            <div className="mt-2.5 flex h-[23px] items-center gap-0.5" role="toolbar" aria-label="Selected conversations">
              <button type="button" onClick={() => setSelected(new Set())} title="Clear selection" aria-label="Clear selection" className="-ml-1 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><X size={14} /></button>
              <span className="text-[12.5px] font-medium tabular-nums">{picked.length} selected</span>
              {picked.length < rows.length && <button type="button" onClick={() => setSelected(new Set(rows.map((r) => r.id)))} className="ml-1.5 text-[12px] text-brand hover:underline">Select all {rows.length}</button>}
              <span className="flex-1" />
              {bulkActions.map((a) => <Button key={a.label} variant="ghost" size="icon" className="h-7 w-7 text-foreground/70" title={a.label} aria-label={a.label} disabled={working} onClick={a.run}><a.icon size={14} /></Button>)}
            </div>
          )}
          <div className={cn("mt-2.5 flex items-center gap-1 overflow-x-auto [scrollbar-width:none]", (mailbox || picked.length > 0) && "hidden")}>
            {([["all", "All"], ["unread", "Unread"], ["drafts", "Drafts"], ["sent", "Sent"], ["archived", "Archived"], ["spam", "Spam"]] as const).map(([k, l]) => {
              const active = k === "all" ? !search.unread && !search.archived && !search.spam && !search.sent && !search.drafts : !!search[k];
              // Every folder shows how many it holds; All shows the total in the list when no other folder is open.
              const n = k === "all" ? (active ? threads.data?.total : undefined) : k === "unread" ? (search.inbox ? current?.unread : totalUnread) : counts.data?.[k];
              return <button key={k} onClick={() => set({ unread: k === "unread" ? true : undefined, drafts: k === "drafts" ? true : undefined, sent: k === "sent" ? true : undefined, archived: k === "archived" ? true : undefined, spam: k === "spam" ? true : undefined })} className={cn("shrink-0 rounded-full px-2 py-[3px] text-[11.5px] font-medium", active ? "bg-foreground text-white" : "bg-muted text-foreground/70 hover:text-foreground")}>{l}{n ? <span className={cn("ml-1 tabular-nums", active ? "opacity-70" : "text-muted-foreground")}>{n.toLocaleString()}</span> : null}</button>;
            })}
          </div>
        </div>
        <ul className="flex-1 divide-y divide-border overflow-y-auto">
          {threads.data?.rows.map((t) => {
            const ibx = inboxes.data?.find((i) => i.id === t.inboxId);
            return (
              <li key={t.id} className={cn("group relative", selected.has(t.id) && "bg-brand/[0.06]")}>
                <Link to="/mailbox/$threadId" params={{ threadId: t.id }} search={search} className={cn("block px-4 py-3 transition-colors hover:bg-canvas", params.threadId === t.id && "bg-canvas")}>
                  <div className="flex items-center gap-2">
                    {t.unread && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />}
                    <span className={cn("min-w-0 flex-1 truncate text-[13.5px]", t.unread ? "font-semibold" : "font-medium")}>{t.participants[0]}</span>
                    <span className={cn("shrink-0 text-[11.5px] text-muted-foreground group-hover:invisible", picked.length > 0 && "invisible")}>{relative(t.updatedAt)}</span>
                  </div>
                  <div className={cn("mt-0.5 truncate text-[13px]", t.unread ? "text-foreground" : "text-foreground/80")}>{t.subject}</div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">{t.draft ? <><span className="font-medium text-rose">{t.draft.source === "ai" ? "AI draft" : "Draft"}</span> {t.draft.text}</> : t.snippet}</span>
                    {!search.inbox && ibx && (inboxes.data?.length ?? 0) > 1 && <span className="mono shrink-0 text-[10.5px] text-muted-foreground">{ibx.address.split("@")[0]}@</span>}
                    {t.label && <Pill tone={labelTone(t.label)} className="px-1.5 py-0 text-[10.5px]">{t.label}</Pill>}
                  </div>
                </Link>
                {/* On hover: tick the row, or archive it. While rows are ticked, every row keeps its tick box. */}
                <div className={cn("absolute top-2 right-3 items-center gap-1 group-hover:flex focus-within:flex", picked.length > 0 ? "flex" : "hidden")}>
                  {!t.draft && picked.length === 0 && (
                    <button type="button" title={search.archived ? "Move to inbox" : "Archive"} aria-label={search.archived ? "Move to inbox" : "Archive"}
                      onClick={() => archive(t.id, !search.archived)}
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-border bg-white text-foreground/60 shadow-xs transition-colors hover:text-foreground">
                      {search.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                    </button>
                  )}
                  <button type="button" role="checkbox" aria-checked={selected.has(t.id)} title="Select" aria-label={`Select the conversation with ${t.participants[0]}`}
                    onClick={(e) => tick(t.id, e.shiftKey)}
                    className={cn("flex h-7 w-7 items-center justify-center rounded-md border shadow-xs transition-colors", selected.has(t.id) ? "border-brand bg-brand text-white" : "border-border bg-white text-foreground/20 hover:text-foreground/60")}>
                    <Check size={14} strokeWidth={2.5} />
                  </button>
                </div>
              </li>
            );
          })}
          {threads.data && threads.data.rows.length === 0 && <li>{search.q ? <EmptyNote mood="curious" title="No threads match" hint="Try another word or clear the search." />
            : search.spam ? <EmptyNote mood="happy" title="No spam" hint="Nothing suspicious got through." />
            : search.drafts ? <EmptyNote mood="idle" title="No drafts" hint="Replies you start and leave show up here, and so do replies an AI agent drafts for you." />
            : search.sent ? <EmptyNote mood="idle" title="Nothing sent yet" hint="Your replies from this inbox will show up here." />
            : search.archived ? <EmptyNote mood="idle" title="Nothing archived" hint="Archive a thread to clear it from the inbox." />
            : <EmptyNote mood="celebrate" size={64} title="You're all caught up" hint="Every message has been handled. Nice work, enjoy the quiet." />}</li>}
        </ul>
        {threads.data && <Pager compact page={threads.data.page} total={threads.data.total} pageSize={threads.data.pageSize} onPage={(page) => navigate({ to: "/mailbox", search: (s) => ({ ...s, page: page > 1 ? page : undefined }) })} />}
        {!mailbox && <div className="border-t border-border px-4 py-2.5 text-[11.5px] text-muted-foreground">
          Receiving is <span className={cn("font-medium", domain?.inbound ? "text-brand" : "text-amber")}>{domain?.inbound ? "on" : "off"}</span> for <span className="mono">{domain?.inboundDomain}</span>
          {domain && <> · <Link to="/domains/$id" params={{ id: domain.id }} className="hover:underline">manage</Link></>}
        </div>}
      </div>
      <div className={cn("min-w-0 flex-1", showList && "hidden lg:block")}>
        <Outlet />
      </div>
      <NewInboxDialog open={newOpen} onOpenChange={setNewOpen} onCreated={(i) => set({ inbox: i.id })} />
      <InboxSettingsDialog inbox={settingsFor} open={settingsOpen} onOpenChange={(v) => { setSettingsOpen(v); if (!v) setManaging(undefined); }} admin={admin} onDeleted={() => navigate({ to: "/mailbox", search: { inbox: undefined } })} />
      <ComposeMessageDialog open={composeOpen} onOpenChange={setComposeOpen} defaultInboxId={search.inbox} />
    </div>
  );
}
