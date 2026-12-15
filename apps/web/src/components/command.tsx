// Search (⌘K) in the top bar: one box to jump to any page or thing on the selected domain.
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, Ban, CornerDownLeft, FileText, Filter, GitBranch, Globe, Inbox, KeyRound, LayoutDashboard, Mail, Megaphone, Search, Settings, Users, Webhook } from "lucide-react";
import type { Modules } from "@/lib/types";
import { api } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

type Icon = React.ComponentType<{ size?: number; className?: string }>;
type Go = { to: string; params?: Record<string, string>; search?: Record<string, unknown> };
type Hit = { key: string; group: string; label: string; sub?: string; icon: Icon; go: Go };

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const PAGES: (Omit<Hit, "key" | "group"> & { module?: keyof Modules })[] = [
  { label: "Home", icon: LayoutDashboard, go: { to: "/" } },
  { label: "Mailbox", icon: Inbox, go: { to: "/mailbox" }, module: "inbox" },
  { label: "Automations", icon: GitBranch, go: { to: "/automations" }, module: "sequences" },
  { label: "Campaigns", icon: Megaphone, go: { to: "/campaigns" }, module: "marketing" },
  { label: "Templates", icon: FileText, go: { to: "/templates" } },
  { label: "Activity", sub: "Every email sent", icon: Activity, go: { to: "/emails" } },
  { label: "Contacts", icon: Users, go: { to: "/contacts" }, module: "marketing" },
  { label: "Segments", icon: Filter, go: { to: "/contacts", search: { tab: "segments" } }, module: "marketing" },
  { label: "Domains", icon: Globe, go: { to: "/domains" } },
  { label: "Suppressions", icon: Ban, go: { to: "/suppressions" } },
  { label: "Webhooks", icon: Webhook, go: { to: "/webhooks" } },
  { label: "API & MCP", sub: "API keys", icon: KeyRound, go: { to: "/api" } },
  { label: "Settings", icon: Settings, go: { to: "/settings" } },
];

const match = (q: string, ...parts: (string | undefined)[]) => parts.some((p) => p?.toLowerCase().includes(q));

/** Waits until typing pauses before asking the server. */
function useDebounced<T>(value: T, ms = 200) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

function SearchDialog({ open, onOpenChange, modules }: { open: boolean; onOpenChange: (v: boolean) => void; modules?: Modules }) {
  const navigate = useNavigate();
  const { id: domainId, domain } = useDomain();
  const [text, setText] = useState("");
  const [sel, setSel] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const q = text.trim().toLowerCase();
  const remote = useDebounced(q);
  const on = (m?: keyof Modules) => !m || !modules || modules[m];
  const ready = open && !!domainId;

  // Small lists are loaded once and filtered here; contacts and mail are searched on the server.
  const templates = useQuery({ queryKey: ["templates", domainId], queryFn: () => api.templates(domainId), enabled: ready });
  const campaigns = useQuery({ queryKey: ["broadcasts", domainId], queryFn: () => api.broadcasts(domainId), enabled: ready && on("marketing") });
  const automations = useQuery({ queryKey: ["sequences", domainId], queryFn: () => api.sequences(domainId), enabled: ready && on("sequences") });
  const segments = useQuery({ queryKey: ["segments", domainId], queryFn: () => api.segments(domainId), enabled: ready && on("marketing") });
  const inboxes = useQuery({ queryKey: ["inboxes", domainId], queryFn: () => api.inboxes(domainId), enabled: ready && on("inbox") });
  const contacts = useQuery({ queryKey: ["search", "contacts", domainId, remote], queryFn: () => api.contacts(domainId, { q: remote }), enabled: ready && remote.length >= 2 && on("marketing") });
  const threads = useQuery({ queryKey: ["search", "threads", domainId, remote], queryFn: () => api.threads(domainId, { q: remote }), enabled: ready && remote.length >= 2 && on("inbox") });

  const hits = useMemo<Hit[]>(() => {
    const out: Hit[] = [];
    const add = (group: string, rows: Omit<Hit, "group" | "key">[], max = 5) => rows.slice(0, max).forEach((r, i) => out.push({ ...r, group, key: `${group}:${i}:${r.label}` }));
    add("Pages", PAGES.filter((p) => on(p.module) && (!q || match(q, p.label, p.sub))), q ? 5 : PAGES.length);
    if (!q) return out;
    add("Inboxes", (inboxes.data ?? []).filter((i) => i.canRead && match(q, i.name, i.address)).map((i) => ({ label: i.address, sub: i.name, icon: Mail, go: { to: "/mailbox", search: { inbox: i.id } } })));
    add("Mail", (threads.data?.rows ?? []).map((t) => ({ label: t.subject || "(no subject)", sub: t.participants[0], icon: Inbox, go: { to: "/mailbox/$threadId", params: { threadId: t.id } } })));
    add("Contacts", (contacts.data?.rows ?? []).map((c) => ({ label: c.name || c.email, sub: c.name ? c.email : undefined, icon: Users, go: { to: "/contacts/$id", params: { id: c.id } } })));
    add("Campaigns", (campaigns.data ?? []).filter((b) => match(q, b.name)).map((b) => ({ label: b.name, icon: Megaphone, go: { to: "/campaigns/$id", params: { id: b.id } } })));
    add("Automations", (automations.data ?? []).filter((s) => match(q, s.name)).map((s) => ({ label: s.name, icon: GitBranch, go: { to: "/automations/$id", params: { id: s.id } } })));
    add("Templates", (templates.data ?? []).filter((t) => match(q, t.name, t.subject)).map((t) => ({ label: t.name, sub: t.subject, icon: FileText, go: { to: "/templates/$id", params: { id: t.id } } })));
    add("Segments", (segments.data ?? []).filter((s) => match(q, s.name)).map((s) => ({ label: s.name, icon: Filter, go: { to: "/segments/$id", params: { id: s.id } } })));
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, modules, inboxes.data, threads.data, contacts.data, campaigns.data, automations.data, templates.data, segments.data]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => { if (!open) setText(""); }, [open]);
  useEffect(() => { list.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" }); }, [sel]);

  const pick = (h: Hit | undefined) => {
    if (!h) return;
    onOpenChange(false);
    navigate(h.go as never);
  };
  const searching = remote !== q || contacts.isFetching || threads.isFetching;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="top-[12vh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-[560px]">
        <DialogTitle className="sr-only">Search</DialogTitle>
        <div className="flex items-center gap-2.5 border-b border-border px-4">
          <Search size={16} className="shrink-0 text-muted-foreground" />
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={`Search ${domain?.name ?? ""}: pages, mail, contacts, campaigns…`}
            className="h-12 min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-muted-foreground"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, hits.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
              else if (e.key === "Enter") { e.preventDefault(); pick(hits[sel]); }
            }} />
          <kbd className="rounded border border-border px-1.5 py-px text-[10.5px] text-muted-foreground">esc</kbd>
        </div>
        <div ref={list} className="max-h-[min(420px,60vh)] overflow-y-auto p-1.5">
          {hits.map((h, i) => (
            <div key={h.key}>
              {(i === 0 || hits[i - 1]!.group !== h.group) && <div className="px-2.5 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">{h.group}</div>}
              <button data-i={i} onMouseMove={() => setSel(i)} onClick={() => pick(h)}
                className={cn("flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13.5px]", i === sel ? "bg-muted text-foreground" : "text-foreground/80")}>
                <h.icon size={15} className="shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{h.label}{h.sub && <span className="ml-2 text-[12px] text-muted-foreground">{h.sub}</span>}</span>
                {i === sel && <CornerDownLeft size={13} className="shrink-0 text-muted-foreground" />}
              </button>
            </div>
          ))}
          {q && hits.length === 0 && <div className="px-3 py-8 text-center text-[13px] text-muted-foreground">{searching ? "Searching…" : `Nothing matches “${text.trim()}”.`}</div>}
          {q.length === 1 && <div className="px-3 pt-2 pb-1 text-[11.5px] text-muted-foreground">Type one more letter to search mail and contacts.</div>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The search box in the top bar; ⌘K or Ctrl+K opens it from anywhere. */
export function SearchButton({ modules }: { modules?: Modules }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setOpen((v) => !v); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      <button onClick={() => setOpen(true)} aria-label="Search" className="flex h-8 items-center gap-2 rounded-lg border border-border bg-white px-2.5 text-[13px] text-muted-foreground transition-colors hover:border-foreground/25 hover:text-foreground md:w-[240px]">
        <Search size={14} className="shrink-0" />
        <span className="hidden flex-1 text-left md:inline">Search…</span>
        <kbd className="hidden rounded border border-border px-1 text-[10.5px] md:inline">{isMac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      <SearchDialog open={open} onOpenChange={setOpen} modules={modules} />
    </>
  );
}
