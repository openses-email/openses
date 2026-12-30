import { Link, useRouterState, useNavigate } from "@tanstack/react-router";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  Mail, Inbox, Users, GitBranch, Globe, Webhook, KeyRound, Settings, Menu, X, ChevronsUpDown, LogOut, BookOpen, Sparkles, Megaphone, Plus, Check, Ban, Smartphone,
  Send, SlidersHorizontal, Filter, Lock, Search,
  GalleryVerticalEnd, SquareTerminal, Activity, LayoutDashboard,
} from "lucide-react";
import type { Modules } from "@/lib/types";
import { api, auth, isAdmin, isMailbox } from "@/lib/api";
import { useDomain, setDomainId } from "@/lib/domain";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/avatar";
import { SearchButton } from "@/components/command";
import { AnnouncementsBell } from "@/components/announcements";
import { Dot } from "@/components/status";
import { ext } from "@/lib/extensions";
import { Mascot } from "@/components/mascot";
import { InvitationPrompt } from "@/components/invitation-prompt";
import { DemoBar, DemoDialog } from "@/components/demo-bar";
import { useLiveUpdates } from "@/lib/live";
import { MailShell } from "@/components/mail-menu";
import { NewInboxDialog, InboxSettingsDialog } from "@/components/inbox-dialogs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type Icon = React.ComponentType<{ size?: number; className?: string; strokeWidth?: number }>;
type SectionKey = "home" | "mailbox" | "email" | "contacts" | "setup";
type NavEntry = { to: string; label: string; icon: Icon; exact?: boolean; module?: keyof Modules; admin?: boolean };
/**
 * The sidebar has two levels. Level one is the icon rail, in the order people use the product: the
 * email the product sends, the mailbox for reading and answering mail, the people, then what is
 * set up once. Level two is the panel beside it, with the pages (or folders) of the open section.
 */
const SECTIONS: { key: SectionKey; label: string; short: string; icon: Icon; module?: keyof Modules; paths: string[]; items?: NavEntry[] }[] = [
  { key: "email", label: "Product email", short: "Email", icon: Send, paths: ["/automations", "/campaigns", "/templates", "/transactional", "/emails"], items: [
    { to: "/", label: "Overview", icon: LayoutDashboard, exact: true },
    { to: "/templates", label: "Templates", icon: GalleryVerticalEnd },
    { to: "/campaigns", label: "Campaigns", icon: Megaphone, module: "marketing" },
    { to: "/automations", label: "Automations", icon: GitBranch, module: "sequences" },
    { to: "/transactional", label: "Transactional", icon: SquareTerminal },
    { to: "/emails", label: "Activity", icon: Activity },
  ] },
  { key: "mailbox", label: "Mailbox", short: "Mailbox", icon: Inbox, module: "inbox", paths: ["/mailbox"] },
  { key: "contacts", label: "Contacts", short: "Contacts", icon: Users, module: "marketing", paths: ["/contacts", "/segments"] },
  { key: "setup", label: "Setup", short: "Setup", icon: Settings, paths: ["/domains", "/suppressions", "/webhooks", "/api", "/settings"], items: [
    { to: "/domains", label: "Domains", icon: Globe },
    { to: "/suppressions", label: "Suppressions", icon: Ban },
    { to: "/webhooks", label: "Webhooks", icon: Webhook, admin: true },
    { to: "/api", label: "API & MCP", icon: KeyRound },
    { to: "/settings", label: "Settings", icon: SlidersHorizontal },
  ] },
];
const under = (path: string, to: string) => path === to || path.startsWith(to + "/");

/** The section a page belongs to; anything not listed (the overview, the iPhone sign-in) sits under Email, whose first page is the overview. */
const sectionOf = (path: string): SectionKey => SECTIONS.find((s) => s.paths.some((p) => under(path, p)))?.key ?? "email";

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" className={cn("h-6 w-6 shrink-0", className)}>
        <path d="M1.5 21.8C1.5 20.9 1.6 20 1.7 19.1C1.7 18.2 1.8 17.4 1.9 16.5C1.9 15.6 2 14.7 2.1 13.9C2.2 13 2.2 12.1 2.4 11.3C2.6 10.4 2.8 9.5 3.2 8.8C3.6 8 4.3 7.3 4.9 6.7C5.5 6.1 6.2 5.5 6.8 4.9C7.5 4.4 8.1 3.7 8.8 3.2C9.5 2.6 10.1 2 10.9 1.6C11.7 1.3 12.6 1 13.4 1C14.3 1 15.2 1.3 16 1.6C16.9 1.8 17.7 2.1 18.5 2.5C19.3 2.8 20.1 3.2 20.9 3.5C21.7 3.9 22.5 4.2 23.3 4.6C24.1 5 24.9 5.3 25.7 5.8C26.4 6.2 27.3 6.6 27.9 7.2C28.5 7.8 29.1 8.5 29.4 9.3C29.8 10 29.9 11 30 11.8C30.1 12.7 30.1 13.6 30.2 14.5C30.2 15.3 30.3 16.2 30.3 17.1C30.4 18 30.5 18.8 30.5 19.7C30.5 20.6 30.5 21.5 30.4 22.4C30.3 23.2 30.2 24.2 29.8 24.9C29.4 25.6 28.7 26.2 28 26.8C27.3 27.3 26.5 27.7 25.7 28.1C25 28.5 24.2 28.9 23.4 29.3C22.6 29.7 21.8 30.2 21 30.4C20.2 30.7 19.3 31 18.4 31C17.6 31 16.7 30.8 15.8 30.7C15 30.5 14.1 30.2 13.3 30C12.4 29.8 11.6 29.5 10.7 29.3C9.9 29 9.1 28.8 8.2 28.5C7.4 28.3 6.5 28.1 5.7 27.7C4.9 27.4 4 27.1 3.4 26.5C2.8 25.9 2.2 25.1 1.9 24.3C1.6 23.6 1.6 22.6 1.5 21.8Z" fill="#4361ee" />
        <path d="M20.8 12.6C20.9 12.2 20.7 11.7 20.7 11.3C20.7 10.9 20.7 10.5 20.7 10.1C20.7 9.7 20.8 9.2 20.7 8.8C20.6 8.4 20.3 8 20 7.8C19.7 7.6 19.2 7.3 18.9 7.4C18.6 7.5 18.4 8 18.2 8.4C18.1 8.8 18.2 9.2 18.2 9.6C18.2 10.1 18.2 10.5 18.2 10.9C18.2 11.3 18.2 11.7 18.4 12.1C18.5 12.5 18.7 12.9 19 13.2C19.3 13.4 19.9 13.6 20.2 13.6C20.5 13.5 20.7 12.9 20.8 12.6Z" fill="#fff" />
        <path d="M24.5 14C24.4 13.6 24.5 13.2 24.4 12.8C24.4 12.4 24.4 12 24.4 11.6C24.4 11.2 24.2 10.7 24.4 10.4C24.5 10.1 25 9.9 25.3 9.9C25.6 10 26 10.3 26.2 10.7C26.4 11 26.6 11.4 26.6 11.8C26.7 12.2 26.7 12.6 26.7 13C26.8 13.4 26.8 13.8 26.8 14.2C26.8 14.6 26.9 15.1 26.7 15.4C26.5 15.7 26.1 15.9 25.8 15.9C25.4 15.8 25 15.5 24.8 15.2C24.6 14.8 24.5 14.4 24.5 14Z" fill="#fff" />
    </svg>
  );
}

const ROW = "group flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-[6.5px] text-left text-[13.5px] font-medium transition-colors";
// The open row is told by the accent colour alone, no box; every row gets the same soft hover.
const rowTone = (active: boolean) => (active ? "text-brand hover:bg-black/[0.035]" : "text-foreground/65 hover:bg-black/[0.035] hover:text-foreground");
const iconTone = (active: boolean) => cn("shrink-0", active ? "text-brand" : "text-foreground/50 group-hover:text-foreground/80");

function NavItem({ to, label, icon: Icon, exact, onClick }: { to: string; label: string; icon: Icon; exact?: boolean; onClick?: () => void }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const active = exact ? path === to : under(path, to);
  return (
    <Link to={to} onClick={onClick} className={cn(ROW, rowTone(active))}>
      <Icon size={16} className={iconTone(active)} />
      <span className="flex-1">{label}</span>
    </Link>
  );
}

/** A level-two row that is not a plain page link: an inbox, a segment. */
/** `unread` shows as a brand badge; otherwise `total` (how many threads) as a plain grey number. */
function Row({ active, icon: Icon, label, title, count, badge, total, onClick }: { active: boolean; icon?: Icon; label: string; title?: string; count?: number; badge?: boolean; total?: number; onClick: () => void }) {
  return (
    <button onClick={onClick} title={title} className={cn(ROW, rowTone(active))}>
      {Icon && <Icon size={16} className={iconTone(active)} />}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count ? (badge ? <span className="min-w-[18px] rounded-full bg-brand px-1.5 py-px text-center text-[11px] font-semibold text-white tabular-nums">{count}</span> : <span className="text-[12px] font-normal text-muted-foreground tabular-nums">{count}</span>)
        : total ? <span className="text-[12px] font-normal text-muted-foreground tabular-nums">{total.toLocaleString()}</span> : null}
    </button>
  );
}

const GroupLabel = ({ children }: { children: React.ReactNode }) => <div className="px-2.5 pt-4 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">{children}</div>;


/** The domain's inboxes (hi@, support@): picking one filters the mailbox, whose list has the folders. */
function MailboxPanel({ done }: { done: () => void }) {
  const navigate = useNavigate();
  const { id: domainId } = useDomain();
  const inboxId = useRouterState({ select: (s) => (s.location.search as { inbox?: string }).inbox });
  const inboxes = useQuery({ queryKey: ["inboxes", domainId], queryFn: () => api.inboxes(domainId), enabled: !!domainId });
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState<string | undefined>();
  // Picking an inbox keeps the folder that is open and starts its list from the first page.
  const go = (inbox: string | undefined) => { navigate({ to: "/mailbox", search: (s) => ({ ...s, inbox, q: undefined, page: undefined }) }); done(); };
  // How many conversations each inbox holds, for the grey number beside it.
  const totals = useQueries({ queries: (inboxes.data ?? []).filter((i) => i.canRead).map((i) => ({ queryKey: ["inboxTotal", domainId, i.id], queryFn: () => api.threads(domainId, { inboxId: i.id }).then((r) => r.total), staleTime: 60_000 })) });
  if (!inboxes.data) return null;
  const mine = inboxes.data.filter((i) => i.canRead);
  const totalOf = (k: number) => totals[k]?.data;
  // Owners and admins also get the private inboxes they manage but are not assigned to; those cannot be opened.
  const locked = inboxes.data?.filter((i) => !i.canRead) ?? [];
  return (
    <>
      {mine.length > 1 && <Row active={!inboxId} icon={Inbox} label="All inboxes" count={mine.reduce((a, i) => a + i.unread, 0)} badge total={mine.reduce((a, _, k) => a + (totalOf(k) ?? 0), 0)} onClick={() => go(undefined)} />}
      {mine.map((i, k) => <Row key={i.id} active={inboxId === i.id || mine.length === 1} icon={i.private ? Lock : Mail} label={localPart(i.address)} title={i.address} count={i.unread} badge total={totalOf(k)} onClick={() => go(mine.length > 1 ? i.id : undefined)} />)}
      {locked.length > 0 && <GroupLabel>Private · not yours</GroupLabel>}
      {locked.map((i) => <Row key={i.id} active={false} icon={Lock} label={localPart(i.address)} title={i.address} onClick={() => setManaging(i.id)} />)}
      <button onClick={() => setAdding(true)} className={cn(ROW, rowTone(false))}><Plus size={16} className={iconTone(false)} /><span className="flex-1">Add inbox</span></button>
      <NewInboxDialog open={adding} onOpenChange={setAdding} onCreated={(i) => go(i.id)} />
      <InboxSettingsDialog inbox={locked.find((i) => i.id === managing)} open={!!managing} onOpenChange={(v) => { if (!v) setManaging(undefined); }} admin={isAdmin()} onDeleted={() => setManaging(undefined)} />
    </>
  );
}

function ContactsPanel({ done }: { done: () => void }) {
  const navigate = useNavigate();
  const { id: domainId } = useDomain();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const tab = useRouterState({ select: (s) => (s.location.search as { tab?: string }).tab });
  const segments = useQuery({ queryKey: ["segments", domainId], queryFn: () => api.segments(domainId), enabled: !!domainId });
  const onContacts = under(path, "/contacts");
  return (
    <>
      <Row active={onContacts && tab !== "segments"} icon={Users} label="All contacts" onClick={() => { navigate({ to: "/contacts", search: { tab: undefined } }); done(); }} />
      <Row active={onContacts && tab === "segments"} icon={Filter} label="Segments" onClick={() => { navigate({ to: "/contacts", search: { tab: "segments" } }); done(); }} />
      {!!segments.data?.length && <GroupLabel>Saved segments</GroupLabel>}
      {segments.data?.map((s) => <Row key={s.id} active={path === `/segments/${s.id}`} label={s.name} onClick={() => { navigate({ to: "/segments/$id", params: { id: s.id } }); done(); }} />)}
    </>
  );
}

/** The domain's tile: the site's own favicon, or a globe when it has none (or no domain yet). */
function DomainTile({ name, className }: { name?: string; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const icon = name && failed !== name;
  return (
    <span className={cn("inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-white text-foreground/60", className)}>
      {icon ? <img src={`https://${name}/favicon.ico`} alt="" referrerPolicy="no-referrer" className="h-[70%] w-[70%] object-contain" onError={() => setFailed(name)} /> : <Globe size={14} />}
    </span>
  );
}

function DomainSwitcher() {
  const { domain, domains, aliases, loading } = useDomain();
  const navigate = useNavigate();
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const q = filter.trim().toLowerCase();
  const shown = q ? domains.filter((d) => d.name.toLowerCase().includes(q)) : domains;
  const pick = (id: string) => { setOpen(false); setDomainId(id); navigate({ to: "/" }); };
  // The menu moves focus to itself as it opens; take it back for the filter box right after.
  useEffect(() => { if (!open) return; const t = setTimeout(() => input.current?.focus(), 0); return () => clearTimeout(t); }, [open]);
  const status = !domain ? "Add one to start" : domain.status === "verified" ? domain.region : domain.status === "pending" ? "Pending DNS" : "Failed";
  // Until the domains arrive, a quiet placeholder: never a flash of "No domain yet".
  if (loading) return <span className="flex items-center gap-2 px-2 py-1.5" aria-busy="true"><span className="h-6 w-6 rounded-md bg-black/[0.05]" /><span className="h-3.5 w-24 rounded bg-black/[0.05]" /></span>;
  return (
    <DropdownMenu open={open} onOpenChange={(v) => { setOpen(v); if (!v) setFilter(""); }}>
      <DropdownMenuTrigger className="group flex max-w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-black/[0.04] data-[state=open]:bg-black/[0.05]">
        <DomainTile name={domain?.name} className="h-6 w-6 text-[11px]" />
        <span className="min-w-0 truncate text-[13.5px] font-semibold tracking-[-0.01em]">{domain?.name ?? "No domain yet"}</span>
        <span className="hidden shrink-0 items-center gap-1.5 text-[12px] text-muted-foreground sm:flex">
          <Dot ok={domain?.status === "verified" ? true : domain?.status === "pending" ? "pending" : false} className="h-1.5 w-1.5" />
          {status}{aliases.length > 0 && ` · +${aliases.length} alias${aliases.length === 1 ? "" : "es"}`}
        </span>
        <ChevronsUpDown size={14} className="shrink-0 text-muted-foreground/70 group-hover:text-foreground/70" />
      </DropdownMenuTrigger>
      {/* A filter box on top, focused on open; Enter opens the first match, the arrow keys move into the list. */}
      <DropdownMenuContent align="start" className="w-[264px] p-0">
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search size={14} className="shrink-0 text-muted-foreground" />
          <input ref={input} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find a domain…" aria-label="Find a domain"
            className="h-10 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/60"
            onKeyDown={(e) => {
              // Keep typing in the box: the menu would otherwise treat letters as jump-to-item keys.
              if (e.key === "Escape" || e.key === "ArrowDown" || e.key === "Tab") return;
              e.stopPropagation();
              if (e.key === "Enter" && shown[0]) { e.preventDefault(); pick(shown[0].id); }
            }} />
        </div>
        <div className="max-h-[min(420px,60vh)] overflow-y-auto p-1">
        {shown.map((d) => (
          <DropdownMenuItem key={d.id} onClick={() => pick(d.id)} className="gap-2">
            <DomainTile name={d.name} className="h-5 w-5 text-[10px]" />
            <span className="min-w-0 flex-1 truncate">{d.name}</span>
            {d.id === domain?.id ? <Check size={13} className="text-muted-foreground" /> : <Dot ok={d.status === "verified" ? true : d.status === "pending" ? "pending" : false} />}
          </DropdownMenuItem>
        ))}
        {shown.length === 0 && <div className="px-2 py-3 text-center text-[12.5px] text-muted-foreground">No domain matches “{filter.trim()}”.</div>}
        </div>
        <div className="border-t border-border p-1">
        <DropdownMenuItem onClick={() => navigate({ to: "/domains", search: { add: true } })}><Plus size={14} /> Add domain</DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate({ to: "/domains", search: { add: undefined } })} className="text-muted-foreground"><Globe size={14} /> Manage domains</DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Mailbox users get the mail menu; everyone else the dashboard sidebar. The role is fixed for the page's life. */
export function Shell({ children }: { children: React.ReactNode }) {
  const { id } = useDomain();
  useLiveUpdates(isMailbox() ? undefined : id);
  return isMailbox() ? <MailShell>{children}</MailShell> : <TeamShell>{children}</TeamShell>;
}

function TeamShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { id: domainId } = useDomain();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const stats = useQuery({ queryKey: ["stats", domainId], queryFn: () => api.stats(domainId), enabled: !!domainId });
  const unread = stats.data?.unread;
  const acc = me.data?.account;
  const admin = me.data?.role === "owner" || me.data?.role === "admin";
  const allowed = (n: { module?: keyof Modules; admin?: boolean }) => (!n.module || !acc || acc.modules[n.module]) && (!n.admin || admin);
  const sections = SECTIONS.filter(allowed).map((s) => ({ ...s, items: s.items?.filter(allowed) })).filter((s) => !s.items || s.items.length > 0);
  const current = sections.find((s) => s.key === sectionOf(path)) ?? sections[0]!;
  const done = () => setOpen(false);
  // Home is one page, so it gets the rail alone; every other section has its second-level panel.
  const panel = current.key !== "home";

  const sidebar = (
    <aside className={cn("flex h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar", panel ? "w-[276px]" : "w-[72px]")}>
      <div className="flex min-h-0 flex-1">
        {/* Level one. Opening a section goes to its first page; the panel keeps the rest one click away. */}
        {/* Level one, kept quiet: grey line icons; the open section gets a brand icon and a thin line on the rail's edge. */}
        <nav aria-label="Sections" className={cn("flex w-[72px] shrink-0 flex-col items-center gap-1 px-2 pt-3 pb-3", panel && "border-r border-sidebar-border")}>
          {sections.map((s) => {
            const active = s.key === current.key;
            return (
              <Link key={s.key} to={s.items?.[0]?.to ?? s.paths[0] ?? "/"} aria-current={active ? "true" : undefined} className="group relative flex w-full flex-col items-center gap-[3px] py-1.5 outline-none">
                <span className={cn(
                  "relative flex h-7 w-9 items-center justify-center rounded-lg transition-colors duration-150 group-focus-visible:ring-2 group-focus-visible:ring-brand/30",
                  active ? "text-brand" : "text-foreground/45 group-hover:text-foreground/80",
                )}>
                  <s.icon size={18} strokeWidth={active ? 2 : 1.75} className={cn("transition-[fill] duration-150", active ? "fill-brand/20" : "fill-transparent")} />
                  {s.key === "mailbox" && !!unread && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] rounded-full bg-brand px-[3px] text-center text-[9.5px] font-semibold leading-[16px] text-white ring-2 ring-sidebar">{unread > 99 ? "99+" : unread}</span>
                  )}
                </span>
                <span className={cn("text-[10.5px] leading-none transition-colors duration-150", active ? "font-medium text-brand" : "text-foreground/50 group-hover:text-foreground/80")}>{s.short}</span>
              </Link>
            );
          })}
          <a href="https://openses.email/docs" className="group mt-auto flex w-full flex-col items-center gap-[3px] py-1.5">
            <span className="flex h-7 w-9 items-center justify-center rounded-lg text-foreground/45 transition-colors duration-150 group-hover:text-foreground/80"><BookOpen size={18} strokeWidth={1.75} /></span>
            <span className="text-[10.5px] leading-none text-foreground/50 group-hover:text-foreground/80">Docs</span>
          </a>
        </nav>
        {/* Level two. */}
        {panel && <div className="flex min-w-0 flex-1 flex-col">
          <nav aria-label={current.label} className="flex-1 space-y-0.5 overflow-y-auto px-2 py-3">
            {current.key === "mailbox" ? <MailboxPanel done={done} />
              : current.key === "contacts" ? <ContactsPanel done={done} />
              : current.items?.map(({ admin: _admin, module: _module, ...n }) => <NavItem key={n.to} {...n} onClick={done} />)}
          </nav>
          {ext.SidebarNotice && <div className="p-2"><ext.SidebarNotice /></div>}
        </div>}
      </div>
    </aside>
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      {/* Across the whole width: the brand, then the domain everything below is about. */}
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-sidebar-border bg-sidebar pr-3">
        <button onClick={() => setOpen(true)} className="ml-2 rounded-md p-1.5 hover:bg-black/[0.04] lg:hidden" aria-label="Menu"><Menu size={18} /></button>
        {/* The mascot sits over the middle of the icon rail (64px wide), the wordmark right beside it. */}
        <Link to="/" className="mr-1 flex shrink-0 items-center gap-2 pl-2 lg:pl-[24px]" title={acc?.name}>
          <Mascot size={28} startPose fallback={<Mark className="h-7 w-7 p-[2px]" />} />
          <span className="hidden text-[14px] font-semibold tracking-tight sm:inline">OpenSES</span>
        </Link>
        <span className="mx-1 hidden h-5 w-px rotate-[20deg] bg-foreground/15 sm:block" aria-hidden="true" />
        <div className="min-w-0"><DomainSwitcher /></div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <SearchButton modules={acc?.modules} />
          <AnnouncementsBell />
          <DropdownMenu>
            <DropdownMenuTrigger aria-label="Account" className="ml-0.5 rounded-full p-0.5 outline-none hover:ring-2 hover:ring-black/[0.06] data-[state=open]:ring-2 data-[state=open]:ring-black/[0.08]">
              <Avatar user={me.data?.user} className="block h-8 w-8" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={8} className="w-[264px] p-1.5">
              {/* Who is signed in, as a small profile card, and the account they are working in. */}
              <div className="mb-1.5 rounded-lg bg-canvas p-3">
                <div className="flex items-center gap-3">
                  <Avatar user={me.data?.user} className="block h-10 w-10 shrink-0 ring-2 ring-white" />
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-semibold leading-tight">{me.data?.user.name}</div>
                    <div className="mt-0.5 truncate text-[12px] text-muted-foreground">{me.data?.user.email}</div>
                  </div>
                </div>
                {acc?.name && (
                  <div className="mt-3 flex items-center gap-2 rounded-md border border-border bg-white px-2 py-1.5">
                    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-foreground text-[10px] font-semibold uppercase text-white">{acc.name[0]}</span>
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{acc.name}</span>
                    {me.data?.role && <span className="shrink-0 rounded-full bg-muted px-1.5 py-px text-[10.5px] font-medium capitalize text-muted-foreground">{me.data.role}</span>}
                  </div>
                )}
              </div>
              <DropdownMenuItem onClick={() => navigate({ to: "/settings", search: { tab: undefined } })}><Settings size={14} /> Settings</DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate({ to: "/go-live" })}><Sparkles size={14} /> Connect AWS and domains</DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate({ to: "/mobile", search: { state: undefined } })}><Smartphone size={14} /> Sign in to the iPhone app</DropdownMenuItem>
              <DropdownMenuItem asChild><a href="https://openses.email/docs"><BookOpen size={14} /> Docs</a></DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={async () => { await auth.logout(); window.location.href = "/login"; }}><LogOut size={14} /> Log out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="hidden lg:block">{sidebar}</div>
        {open && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <div className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} />
            <div className="absolute inset-y-0 left-0 animate-in slide-in-from-left duration-200">{sidebar}</div>
            <button className="absolute top-3 right-3 rounded-md bg-white p-1.5 shadow" onClick={() => setOpen(false)} aria-label="Close menu"><X size={16} /></button>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <DemoBar />
          <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
          <DemoDialog />
          {ext.Overlay && <ext.Overlay />}
          <InvitationPrompt />
        </div>
      </div>
    </div>
  );
}

/** "hi@acme.com" → "hi@": the domain is already picked in the top bar. */
const localPart = (address: string) => address.slice(0, address.indexOf("@") + 1) || address;
