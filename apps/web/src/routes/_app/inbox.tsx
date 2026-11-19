import { createFileRoute, Link, Outlet, useNavigate, useParams } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Search, Inbox as InboxIcon, Settings2, PenSquare, Plus, ChevronsUpDown, Check, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { useDomain } from "@/lib/domain";
import { num, relative } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Pill } from "@/components/status";
import { Empty } from "@/components/page";
import { Pager, parsePage } from "@/components/pager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { NewInboxDialog, InboxSettingsDialog, ComposeMessageDialog } from "@/components/inbox-dialogs";

type Search = { inbox?: string; unread?: boolean; archived?: boolean; q?: string; page?: number };
export const Route = createFileRoute("/_app/inbox")({
  validateSearch: (s: Record<string, unknown>): Search => ({
    inbox: typeof s.inbox === "string" && s.inbox ? s.inbox : undefined,
    unread: s.unread === true ? true : undefined,
    archived: s.archived === true ? true : undefined,
    q: typeof s.q === "string" && s.q ? s.q : undefined,
    page: parsePage(s.page),
  }),
  component: InboxLayout,
});

export const LABEL_TONE = { support: "blue", sales: "violet", billing: "amber" } as const;

function InboxLayout() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: "/inbox" });
  const params = useParams({ strict: false }) as { threadId?: string };
  const { id: domainId, domain } = useDomain();
  const inboxes = useQuery({ queryKey: ["inboxes", domainId], queryFn: () => api.inboxes(domainId), enabled: !!domainId });
  const threads = useQuery({ queryKey: ["threads", domainId, search], queryFn: () => api.threads(domainId, { inboxId: search.inbox, q: search.q, unread: search.unread, archived: search.archived, page: search.page }), enabled: !!domainId, placeholderData: (p) => p });
  const [newOpen, setNewOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const qc = useQueryClient();
  // Checks for new mail: the list, the unread counts and the open conversation.
  const refresh = () => Promise.all(["threads", "inboxes", "thread"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const current = inboxes.data?.find((i) => i.id === search.inbox);
  const totalUnread = inboxes.data?.reduce((a, i) => a + i.unread, 0) ?? 0;
  const set = (patch: Partial<Search>) => navigate({ to: "/inbox", search: (s) => ({ ...s, page: undefined, ...patch }) });
  const showList = !params.threadId;
  const noInboxes = inboxes.data && inboxes.data.length === 0;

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
          <div className="mb-2.5 flex items-center gap-1.5">
            <DropdownMenu>
              <DropdownMenuTrigger className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-canvas">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-semibold tracking-[-0.02em]">{current ? current.name : "All inboxes"}</span>
                  <span className="mono block truncate text-[11.5px] text-muted-foreground">{current ? current.address : `${inboxes.data?.length ?? 0} ${inboxes.data?.length === 1 ? "inbox" : "inboxes"} on ${domain?.name}`}</span>
                </span>
                <ChevronsUpDown size={14} className="shrink-0 text-muted-foreground" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-[300px]">
                <DropdownMenuLabel className="text-[11px] uppercase tracking-wide text-muted-foreground">Inboxes on {domain?.name}</DropdownMenuLabel>
                <DropdownMenuItem onClick={() => set({ inbox: undefined })} className="gap-2">
                  <span className="flex-1">All inboxes</span>
                  {totalUnread > 0 && <span className="text-[11.5px] text-muted-foreground">{totalUnread}</span>}
                  {!search.inbox && <Check size={13} className="text-muted-foreground" />}
                </DropdownMenuItem>
                {inboxes.data?.map((i) => (
                  <DropdownMenuItem key={i.id} onClick={() => set({ inbox: i.id })} className="gap-2">
                    <span className="min-w-0 flex-1"><span className="block truncate">{i.name}</span><span className="mono block truncate text-[11px] text-muted-foreground">{i.address}</span></span>
                    {i.unread > 0 && <span className="rounded-full bg-brand px-1.5 py-px text-[10.5px] font-semibold text-white">{i.unread}</span>}
                    {search.inbox === i.id && <Check size={13} className="text-muted-foreground" />}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setNewOpen(true)}><Plus size={14} /> New inbox…</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" title="Check for new mail" aria-label="Refresh" disabled={threads.isFetching} onClick={refresh}><RefreshCw size={14} className={cn(threads.isFetching && "animate-spin")} /></Button>
            {current && <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" title="Inbox settings" onClick={() => setSettingsOpen(true)}><Settings2 size={15} /></Button>}
            <Button size="sm" className="h-8" onClick={() => setComposeOpen(true)}><PenSquare size={13} /> New</Button>
          </div>
          <div className="relative">
            <Search size={14} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
            <Input key={search.q ?? ""} defaultValue={search.q ?? ""} placeholder="Search threads" className="h-8 pl-9 text-[13px]" onKeyDown={(e) => { if (e.key === "Enter") set({ q: (e.target as HTMLInputElement).value || undefined }); }} />
          </div>
          <div className="mt-2.5 flex items-center gap-1.5">
            {([["all", "All"], ["unread", "Unread"], ["archived", "Archived"]] as const).map(([k, l]) => {
              const active = k === "all" ? !search.unread && !search.archived : k === "unread" ? !!search.unread : !!search.archived;
              return <button key={k} onClick={() => set({ unread: k === "unread" ? true : undefined, archived: k === "archived" ? true : undefined })} className={cn("rounded-full px-2.5 py-1 text-[12px] font-medium", active ? "bg-foreground text-white" : "bg-muted text-foreground/70 hover:text-foreground")}>{l}{k === "unread" && totalUnread > 0 && !search.inbox ? <span className="ml-1 opacity-70">{totalUnread}</span> : k === "unread" && current?.unread ? <span className="ml-1 opacity-70">{current.unread}</span> : null}</button>;
            })}
            <span className="ml-auto text-[11.5px] text-muted-foreground">{num(threads.data?.total ?? 0)} threads</span>
          </div>
        </div>
        <ul className="flex-1 divide-y divide-border overflow-y-auto">
          {threads.data?.rows.map((t) => {
            const ibx = inboxes.data?.find((i) => i.id === t.inboxId);
            return (
              <li key={t.id}>
                <Link to="/inbox/$threadId" params={{ threadId: t.id }} search={search} className={cn("block px-4 py-3 transition-colors hover:bg-canvas", params.threadId === t.id && "bg-canvas")}>
                  <div className="flex items-center gap-2">
                    {t.unread && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />}
                    <span className={cn("min-w-0 flex-1 truncate text-[13.5px]", t.unread ? "font-semibold" : "font-medium")}>{t.participants[0]}</span>
                    <span className="shrink-0 text-[11.5px] text-muted-foreground">{relative(t.updatedAt)}</span>
                  </div>
                  <div className={cn("mt-0.5 truncate text-[13px]", t.unread ? "text-foreground" : "text-foreground/80")}>{t.subject}</div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">{t.snippet}</span>
                    {!search.inbox && ibx && <span className="mono shrink-0 text-[10.5px] text-muted-foreground">{ibx.address.split("@")[0]}@</span>}
                    {t.label && <Pill tone={LABEL_TONE[t.label]} className="px-1.5 py-0 text-[10.5px]">{t.label}</Pill>}
                  </div>
                </Link>
              </li>
            );
          })}
          {threads.data && threads.data.rows.length === 0 && <li className="px-4 py-10 text-center text-[13px] text-muted-foreground">{search.archived ? "Nothing archived." : search.unread ? "All caught up." : search.q ? "No threads match." : "No messages yet."}</li>}
        </ul>
        {threads.data && <Pager compact page={threads.data.page} total={threads.data.total} pageSize={threads.data.pageSize} onPage={(page) => navigate({ to: "/inbox", search: (s) => ({ ...s, page: page > 1 ? page : undefined }) })} />}
        <div className="border-t border-border px-4 py-2.5 text-[11.5px] text-muted-foreground">
          Receiving is <span className={cn("font-medium", domain?.inbound ? "text-brand" : "text-amber")}>{domain?.inbound ? "on" : "off"}</span> for <span className="mono">{domain?.inboundDomain}</span>
          {domain && <> · <Link to="/domains/$id" params={{ id: domain.id }} className="hover:underline">manage</Link></>}
        </div>
      </div>
      <div className={cn("min-w-0 flex-1", showList && "hidden lg:block")}>
        <Outlet />
      </div>
      <NewInboxDialog open={newOpen} onOpenChange={setNewOpen} onCreated={(i) => set({ inbox: i.id })} />
      <InboxSettingsDialog inbox={current} open={settingsOpen} onOpenChange={setSettingsOpen} onDeleted={() => navigate({ to: "/inbox", search: { inbox: undefined } })} />
      <ComposeMessageDialog open={composeOpen} onOpenChange={setComposeOpen} defaultInboxId={search.inbox} />
    </div>
  );
}
