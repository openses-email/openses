// The whole navigation for mailbox users: like a mail app's side menu. Who is signed in, a New
// button, their inboxes and the folders with counts. Owners, admins and members keep the dashboard
// sidebar (shell.tsx).
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Archive, FilePen, Inbox as InboxIcon, LogOut, Mail, Menu, PenSquare, RefreshCw, Send, ShieldAlert, Smartphone, X } from "lucide-react";
import { api, auth } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/avatar";
import { Button } from "@/components/ui/button";
import { ComposeMessageDialog } from "@/components/inbox-dialogs";
import { InvitationPrompt } from "@/components/invitation-prompt";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type Folder = "inbox" | "unread" | "drafts" | "sent" | "archived" | "spam";
const FOLDERS: { key: Folder; label: string; icon: typeof Mail }[] = [
  { key: "inbox", label: "Inbox", icon: InboxIcon },
  { key: "unread", label: "Unread", icon: Mail },
  { key: "drafts", label: "Drafts", icon: FilePen },
  { key: "sent", label: "Sent", icon: Send },
  { key: "archived", label: "Archived", icon: Archive },
  { key: "spam", label: "Spam", icon: ShieldAlert },
];

type InboxSearch = { inbox?: string; unread?: boolean; archived?: boolean; spam?: boolean; sent?: boolean; drafts?: boolean };

function MailMenu({ onNavigate, onCompose }: { onNavigate: () => void; onCompose: () => void }) {
  const navigate = useNavigate();
  const search = useRouterState({ select: (s) => s.location.search as InboxSearch });
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const inboxes = useQuery({ queryKey: ["inboxes", "mine"], queryFn: () => api.inboxes() });
  const counts = useQuery({ queryKey: ["threads", "counts", search.inbox ?? "all"], queryFn: () => api.threadCounts(undefined, search.inbox), refetchInterval: 60_000 });
  const folder: Folder = search.drafts ? "drafts" : search.sent ? "sent" : search.unread ? "unread" : search.archived ? "archived" : search.spam ? "spam" : "inbox";
  const go = (patch: InboxSearch) => {
    navigate({ to: "/mailbox", search: { inbox: search.inbox, unread: undefined, archived: undefined, spam: undefined, sent: undefined, drafts: undefined, q: undefined, page: undefined, ...patch } });
    onNavigate();
  };
  const count = (k: Folder) => {
    const c = counts.data;
    if (!c) return undefined;
    return k === "inbox" || k === "unread" ? c.unread : k === "drafts" ? c.drafts : k === "sent" ? c.sent : k === "archived" ? c.archived : c.spam;
  };
  const mine = inboxes.data ?? [];
  const user = me.data?.user;

  return (
    <aside className="flex h-full w-[260px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar">
      {/* Who is signed in, at the top of the menu, with the account actions. */}
      <DropdownMenu>
        <DropdownMenuTrigger className="mx-3 mt-3 flex items-center gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-white/70">
          <Avatar user={user} className="block h-9 w-9 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-semibold leading-tight">{user?.name}</span>
            <span className="block truncate text-[12px] text-muted-foreground">{user?.email}</span>
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[230px]">
          <div className="px-2 py-1.5 text-[11.5px] text-muted-foreground">{me.data?.account.name}</div>
          <DropdownMenuItem onClick={() => { navigate({ to: "/mobile", search: { state: undefined } }); onNavigate(); }}><Smartphone size={14} /> Sign in to the iPhone app</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={async () => { await auth.logout(); window.location.href = "/login"; }}><LogOut size={14} /> Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="px-3 pt-3">
        <Button className="h-10 w-full justify-start gap-2 rounded-xl text-[14px]" onClick={onCompose}><PenSquare size={15} /> New message</Button>
      </div>

      <nav className="mt-4 space-y-0.5 px-3">
        {FOLDERS.map(({ key, label, icon: Icon }) => {
          const active = folder === key;
          const n = count(key);
          return (
            <button key={key} onClick={() => go({ unread: key === "unread" ? true : undefined, drafts: key === "drafts" ? true : undefined, sent: key === "sent" ? true : undefined, archived: key === "archived" ? true : undefined, spam: key === "spam" ? true : undefined })}
              className={cn("flex w-full items-center gap-2.5 rounded-md px-2.5 py-[7px] text-[13.5px] font-medium transition-colors", active ? "bg-white text-foreground shadow-[0_0_0_1px_var(--border)]" : "text-foreground/70 hover:bg-white/70 hover:text-foreground")}>
              <Icon size={16} className={active ? "text-foreground" : "text-foreground/50"} />
              <span className="flex-1 text-left">{label}</span>
              {!!n && (key === "inbox" ? <span className="rounded-full bg-brand px-1.5 py-px text-[11px] font-semibold text-white">{n}</span> : <span className="text-[12px] text-muted-foreground">{n}</span>)}
            </button>
          );
        })}
      </nav>

      <div className="mt-5 px-3">
        <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">{mine.length === 1 ? "Your inbox" : "Your inboxes"}</div>
        <div className="space-y-0.5">
          {mine.length > 1 && (
            <button onClick={() => go({ inbox: undefined })} className={cn("flex w-full items-center rounded-md px-2.5 py-[6px] text-[13px]", !search.inbox ? "bg-white shadow-[0_0_0_1px_var(--border)]" : "text-foreground/70 hover:bg-white/70")}>All inboxes</button>
          )}
          {mine.map((i) => (
            <button key={i.id} onClick={() => go({ inbox: mine.length > 1 ? i.id : undefined })} className={cn("flex w-full items-center gap-2 rounded-md px-2.5 py-[6px] text-left", (search.inbox === i.id || mine.length === 1) ? "bg-white shadow-[0_0_0_1px_var(--border)]" : "text-foreground/70 hover:bg-white/70")}>
              <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium">{i.name}</span><span className="mono block truncate text-[11px] text-muted-foreground">{i.address}</span></span>
              {i.unread > 0 && <span className="text-[11.5px] text-muted-foreground">{i.unread}</span>}
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}

/** The mailbox user's layout: the mail menu and the inbox, with the menu in a drawer on a phone. */
export function MailShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [compose, setCompose] = useState(false);
  const qc = useQueryClient();
  const search = useRouterState({ select: (s) => s.location.search as InboxSearch });
  const menu = <MailMenu onNavigate={() => setOpen(false)} onCompose={() => { setOpen(false); setCompose(true); }} />;
  return (
    <div className="flex h-dvh overflow-hidden">
      <div className="hidden lg:block">{menu}</div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 animate-in slide-in-from-left duration-200">{menu}</div>
          <button className="absolute top-3 left-[272px] rounded-md bg-white p-1.5 shadow" onClick={() => setOpen(false)} aria-label="Close menu"><X size={16} /></button>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 items-center gap-3 border-b border-border bg-white px-4 lg:hidden">
          <button onClick={() => setOpen(true)} className="rounded-md p-1.5 hover:bg-muted" aria-label="Menu"><Menu size={18} /></button>
          <span className="flex-1 text-[15px] font-semibold">{search.drafts ? "Drafts" : search.sent ? "Sent" : search.unread ? "Unread" : search.archived ? "Archived" : search.spam ? "Spam" : "Inbox"}</span>
          <button onClick={() => ["threads", "inboxes", "thread"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }))} className="rounded-md p-1.5 hover:bg-muted" aria-label="Check for new mail"><RefreshCw size={16} /></button>
          <button onClick={() => setCompose(true)} className="rounded-md p-1.5 hover:bg-muted" aria-label="New message"><PenSquare size={17} /></button>
        </div>
        <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
        <InvitationPrompt />
      </div>
      <ComposeMessageDialog open={compose} onOpenChange={setCompose} defaultInboxId={search.inbox} />
    </div>
  );
}
