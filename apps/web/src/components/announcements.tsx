// The bell in the top bar: announcements from src/lib/announcements.ts, with a dot until seen.
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Bell } from "lucide-react";
import { ANNOUNCEMENTS } from "@/lib/announcements";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

const KEY = "openses.announcements.seen";
const newest = ANNOUNCEMENTS[0]?.id ?? "";
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

export function AnnouncementsBell() {
  const [seen, setSeen] = useState(read);
  const unread = !!newest && seen !== newest;
  const open = (v: boolean) => {
    if (!v || !unread) return;
    try { localStorage.setItem(KEY, newest); } catch { /* private mode */ }
    setSeen(newest);
  };
  return (
    <DropdownMenu onOpenChange={open}>
      <DropdownMenuTrigger aria-label={unread ? "Announcements, new" : "Announcements"} title="What's new"
        className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg text-foreground/60 outline-none transition-colors hover:bg-black/[0.04] hover:text-foreground data-[state=open]:bg-black/[0.05]">
        <Bell size={17} />
        {unread && <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full border-2 border-sidebar bg-brand" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[320px] p-0">
        <div className="border-b border-border px-4 py-2.5 text-[13px] font-semibold">What's new</div>
        <ul className="max-h-[420px] divide-y divide-border overflow-y-auto">
          {ANNOUNCEMENTS.map((a) => (
            <li key={a.id} className="px-4 py-3">
              <div className="text-[11px] text-muted-foreground">{new Date(a.date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</div>
              <div className="mt-0.5 text-[13.5px] font-medium">{a.title}</div>
              <p className="mt-0.5 text-[12.5px] leading-snug text-muted-foreground">{a.body}</p>
              {a.href && (a.href.startsWith("/")
                ? <Link to={a.href} className="mt-1.5 inline-block text-[12.5px] font-medium text-brand hover:underline">{a.cta ?? "Open"}</Link>
                : <a href={a.href} className="mt-1.5 inline-block text-[12.5px] font-medium text-brand hover:underline">{a.cta ?? "Read more"}</a>)}
            </li>
          ))}
        </ul>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
