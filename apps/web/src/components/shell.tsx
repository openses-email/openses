import { Link, useRouterState, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  LayoutDashboard, Mail, Inbox, Users, GitBranch, Globe, Webhook, KeyRound, Settings, Menu, X, ChevronsUpDown, LogOut, BookOpen, FileText, Sparkles, Megaphone, Plus, Check, Ban,
} from "lucide-react";
import type { Modules } from "@/lib/types";
import { api, auth } from "@/lib/api";
import { useDomain, setDomainId } from "@/lib/domain";
import { cn } from "@/lib/utils";
import { initials } from "@/lib/format";
import { Dot } from "@/components/status";
import { ext } from "@/lib/extensions";
import { InvitationPrompt } from "@/components/invitation-prompt";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const DOMAIN_NAV: { to: string; label: string; icon: typeof Mail; exact?: boolean; badge?: "unread"; module?: keyof Modules }[] = [
  { to: "/", label: "Overview", icon: LayoutDashboard, exact: true },
  { to: "/emails", label: "Emails", icon: Mail },
  { to: "/templates", label: "Templates", icon: FileText },
  { to: "/inbox", label: "Inbox", icon: Inbox, badge: "unread", module: "inbox" },
  { to: "/contacts", label: "Contacts", icon: Users, module: "marketing" },
  { to: "/broadcasts", label: "Broadcasts", icon: Megaphone, module: "marketing" },
  { to: "/sequences", label: "Sequences", icon: GitBranch, module: "sequences" },
];
const ACCOUNT_NAV = [
  { to: "/domains", label: "Domains", icon: Globe },
  { to: "/webhooks", label: "Webhooks", icon: Webhook, admin: true },
  { to: "/suppressions", label: "Suppressions", icon: Ban },
  { to: "/api", label: "API & MCP", icon: KeyRound },
  { to: "/settings", label: "Settings", icon: Settings },
];

export function Mark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex h-6 w-6 items-center justify-center rounded-md bg-foreground", className)}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>
    </span>
  );
}

function NavItem({ to, label, icon: Icon, exact, badge, onClick }: { to: string; label: string; icon: React.ComponentType<{ size?: number; className?: string }>; exact?: boolean; badge?: number; onClick?: () => void }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const active = exact ? path === to : path === to || path.startsWith(to + "/");
  return (
    <Link to={to} onClick={onClick} className={cn("group flex items-center gap-2.5 rounded-md px-2.5 py-[6.5px] text-[13.5px] font-medium transition-colors", active ? "bg-white text-foreground shadow-[0_0_0_1px_var(--border)]" : "text-foreground/65 hover:bg-white/70 hover:text-foreground")}>
      <Icon size={16} className={cn("shrink-0", active ? "text-foreground" : "text-foreground/50 group-hover:text-foreground/80")} />
      <span className="flex-1">{label}</span>
      {badge ? <span className="rounded-full bg-brand px-1.5 py-px text-[11px] font-semibold text-white">{badge}</span> : null}
    </Link>
  );
}

function DomainSwitcher() {
  const { domain, domains, aliases } = useDomain();
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex w-full items-center gap-2.5 rounded-lg border border-border bg-white px-2.5 py-2 text-left transition-colors hover:border-foreground/30">
        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted text-foreground/70"><Globe size={14} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-semibold leading-tight">{domain?.name ?? "No domain yet"}</span>
          <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground"><Dot ok={domain?.status === "verified" ? true : domain?.status === "pending" ? "pending" : false} className="h-1.5 w-1.5" />{!domain ? "Add one to start" : domain.status === "verified" ? `${domain.region}` : domain.status === "pending" ? "Pending DNS" : "Failed"}{aliases.length > 0 && ` · +${aliases.length} alias${aliases.length === 1 ? "" : "es"}`}</span>
        </span>
        <ChevronsUpDown size={14} className="shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[232px]">
        <DropdownMenuLabel className="text-[11px] uppercase tracking-wide text-muted-foreground">Domains</DropdownMenuLabel>
        {domains.map((d) => (
          <DropdownMenuItem key={d.id} onClick={() => { setDomainId(d.id); navigate({ to: "/" }); }} className="gap-2">
            <Dot ok={d.status === "verified" ? true : d.status === "pending" ? "pending" : false} />
            <span className="min-w-0 flex-1 truncate">{d.name}</span>
            {d.id === domain?.id && <Check size={13} className="text-muted-foreground" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => navigate({ to: "/domains", search: { add: true } })}><Plus size={14} /> Add domain</DropdownMenuItem>
        <DropdownMenuItem onClick={() => navigate({ to: "/domains", search: { add: undefined } })} className="text-muted-foreground"><Globe size={14} /> Manage domains</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { id: domainId } = useDomain();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const stats = useQuery({ queryKey: ["stats", domainId], queryFn: () => api.stats(domainId), enabled: !!domainId });
  const acc = me.data?.account;

  const sidebar = (
    <aside className="flex h-full w-[236px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar">
      <div className="flex items-center gap-2 px-4 pt-4 pb-3">
        <Mark className="h-5 w-5" />
        <span className="text-[13px] font-semibold tracking-tight">OpenSES</span>
        <span className="ml-auto truncate text-[11.5px] text-muted-foreground">{acc?.name}</span>
      </div>
      <div className="px-3">
        <DomainSwitcher />
      </div>
      <nav className="mt-3 flex-1 space-y-0.5 overflow-y-auto px-3">
        {DOMAIN_NAV.filter((n) => !n.module || !acc || acc.modules[n.module]).map((n) => <NavItem key={n.to} {...n} badge={n.badge === "unread" ? stats.data?.unread : undefined} onClick={() => setOpen(false)} />)}
      </nav>
      <div className="border-t border-sidebar-border px-3 pt-3 pb-1">
        <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">Account</div>
        <div className="space-y-0.5">{ACCOUNT_NAV.filter((n) => !("admin" in n) || me.data?.role !== "member").map(({ to, label, icon }) => <NavItem key={to} to={to} label={label} icon={icon} onClick={() => setOpen(false)} />)}</div>
      </div>
      <div className="space-y-2 p-3 pt-2">
        {ext.SidebarNotice && <ext.SidebarNotice />}
        <div className="flex items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-white/70">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-foreground text-[11px] font-semibold text-white">{me.data ? initials(me.data.user.name) : ""}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium leading-tight">{me.data?.user.name}</span>
                <span className="block truncate text-[11.5px] text-muted-foreground">{me.data?.user.email}</span>
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-[200px]">
              <DropdownMenuItem onClick={() => navigate({ to: "/settings", search: { tab: undefined } })}><Settings size={14} /> Settings</DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate({ to: "/setup" })}><Sparkles size={14} /> Run setup again</DropdownMenuItem>
              <DropdownMenuItem asChild><a href="https://openses.email/docs"><BookOpen size={14} /> Docs</a></DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={async () => { await auth.logout(); window.location.href = "/login"; }}><LogOut size={14} /> Log out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </aside>
  );

  return (
    <div className="flex h-dvh overflow-hidden">
      <div className="hidden lg:block">{sidebar}</div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 animate-in slide-in-from-left duration-200">{sidebar}</div>
          <button className="absolute top-3 left-[248px] rounded-md bg-white p-1.5 shadow" onClick={() => setOpen(false)}><X size={16} /></button>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-12 items-center gap-3 border-b border-border bg-white px-4 lg:hidden">
          <button onClick={() => setOpen(true)} className="rounded-md p-1.5 hover:bg-muted"><Menu size={18} /></button>
          <Mark /> <span className="text-[14px] font-semibold">OpenSES</span>
        </div>
        <main className="min-w-0 flex-1 overflow-y-auto">{children}</main>
        {ext.Overlay && <ext.Overlay />}
        <InvitationPrompt />
      </div>
    </div>
  );
}
