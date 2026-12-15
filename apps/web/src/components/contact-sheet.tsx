// A saved contact, shown beside the conversation: who they are, their properties, their inbox
// conversations and the mail already sent to them, without leaving the inbox.
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { api } from "@/lib/api";
import type { Contact } from "@/lib/types";
import { dateOnly, relative } from "@/lib/format";
import { Kv, Loading } from "@/components/page";
import { Pill, StatusBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";

const heading = "px-5 pb-1.5 pt-4 text-[11.5px] font-medium uppercase tracking-wide text-muted-foreground";

export function ContactSheet({ contact: c, open, onOpenChange }: { contact: Contact; open: boolean; onOpenChange: (open: boolean) => void }) {
  const emails = useQuery({ queryKey: ["contactEmails", c.id], queryFn: () => api.contactEmails(c.id), enabled: open });
  // Inbox conversations with this address, archived ones included. Spam stays in its own folder.
  const threads = useQuery({
    queryKey: ["threads", c.domainId, "with", c.email],
    queryFn: async () => {
      const pages = await Promise.all([api.threads(c.domainId, { q: c.email }), api.threads(c.domainId, { q: c.email, archived: true })]);
      return pages.flatMap((p) => p.rows).filter((t) => t.participantEmail.toLowerCase() === c.email.toLowerCase()).sort((x, y) => y.updatedAt.localeCompare(x.updatedAt));
    },
    enabled: open,
  });
  const topics = useQuery({ queryKey: ["topics", c.domainId], queryFn: () => api.topics(c.domainId), enabled: open && c.topics.length > 0 });
  const props = Object.entries(c.properties);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-[400px]">
        <SheetHeader className="border-b border-border px-5 py-4 pr-12">
          <SheetTitle className="truncate text-[16px]">{c.name || c.email}</SheetTitle>
          <SheetDescription className="mono truncate text-[12.5px]">{c.email}</SheetDescription>
          <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
            {c.unsubscribedAt ? <Pill tone="rose">unsubscribed</Pill> : c.topics.length ? <Pill tone="brand">{c.topics.length} topic{c.topics.length === 1 ? "" : "s"}</Pill> : <Pill>transactional only</Pill>}
            <Pill>{c.source}</Pill>
            {c.sequences.length > 0 && <Pill tone="violet">in {c.sequences.length} automation{c.sequences.length === 1 ? "" : "s"}</Pill>}
          </div>
        </SheetHeader>

        <div className={heading}>Details</div>
        <div className="divide-y divide-border px-5">
          {c.company && <Kv k="Company" v={c.company} />}
          {c.plan && <Kv k="Plan" v={c.plan} />}
          {c.country && <Kv k="Country" v={c.country} />}
          <Kv k="Added" v={dateOnly(c.createdAt)} />
          <Kv k="Last email" v={c.lastEmailAt ? relative(c.lastEmailAt) : "never"} />
          {c.topics.length > 0 && <Kv k="Topics" v={c.topics.map((id) => topics.data?.find((t) => t.id === id)?.name ?? id).join(", ")} />}
        </div>

        <div className={heading}>Properties</div>
        {props.length === 0 ? <div className="px-5 pb-1 text-[13px] text-muted-foreground">No properties yet.</div> : (
          <div className="divide-y divide-border px-5">{props.map(([k, v]) => <Kv key={k} k={k} v={v} mono />)}</div>
        )}

        <div className={heading}>Conversations</div>
        {!threads.data ? <Loading rows={2} /> : threads.data.length === 0 ? <div className="px-5 text-[13px] text-muted-foreground">No conversations in the inbox.</div> : (
          <ul className="divide-y divide-border">
            {threads.data.slice(0, 15).map((t) => (
              <li key={t.id}><Link to="/mailbox/$threadId" params={{ threadId: t.id }} onClick={() => onOpenChange(false)} className="flex items-center gap-2.5 px-5 py-2 hover:bg-canvas"><span className={`min-w-0 flex-1 truncate text-[13px] ${t.unread ? "font-medium" : ""}`}>{t.subject}</span>{t.archived && <Pill>archived</Pill>}<span className="w-14 shrink-0 text-right text-[11.5px] text-muted-foreground">{relative(t.updatedAt)}</span></Link></li>
            ))}
          </ul>
        )}

        <div className={heading}>Emails sent to them</div>
        {!emails.data ? <Loading rows={3} /> : emails.data.length === 0 ? <div className="px-5 text-[13px] text-muted-foreground">Nothing sent from OpenSES yet.</div> : (
          <ul className="divide-y divide-border">
            {emails.data.slice(0, 15).map((e) => (
              <li key={e.id}><Link to="/emails/$id" params={{ id: e.id }} className="flex items-center gap-2.5 px-5 py-2 hover:bg-canvas"><span className="min-w-0 flex-1 truncate text-[13px]">{e.subject}</span><StatusBadge status={e.status} /><span className="w-14 shrink-0 text-right text-[11.5px] text-muted-foreground">{relative(e.createdAt)}</span></Link></li>
            ))}
          </ul>
        )}

        <div className="mt-auto border-t border-border px-5 py-3">
          <Button asChild variant="outline" size="sm" className="w-full"><Link to="/contacts/$id" params={{ id: c.id }}>Open contact to edit <ArrowUpRight size={13} /></Link></Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
