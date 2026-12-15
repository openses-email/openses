import { cn } from "@/lib/utils";
import type { EmailStatus, EventType } from "@/lib/types";
import { Check, CheckCheck, MousePointerClick, Eye, AlertTriangle, Ban, Clock, Send, Flag, Hourglass, XCircle, Mail, UserPlus, Inbox, FileWarning, ListChecks } from "lucide-react";

export const STATUS_META: Record<EmailStatus, { label: string; cls: string; dot: string }> = {
  scheduled: { label: "Scheduled", cls: "bg-amber-soft text-amber", dot: "bg-amber" },
  sent: { label: "Sent", cls: "bg-muted text-foreground/70", dot: "bg-neutral-400" },
  delivered: { label: "Delivered", cls: "bg-brand-soft text-brand", dot: "bg-brand" },
  opened: { label: "Opened", cls: "bg-blue-soft text-blue", dot: "bg-blue" },
  clicked: { label: "Clicked", cls: "bg-violet-soft text-violet", dot: "bg-violet" },
  bounced: { label: "Bounced", cls: "bg-rose-soft text-rose", dot: "bg-rose" },
  complained: { label: "Complaint", cls: "bg-rose-soft text-rose", dot: "bg-rose" },
  rejected: { label: "Rejected", cls: "bg-rose-soft text-rose", dot: "bg-rose" },
  delayed: { label: "Delayed", cls: "bg-amber-soft text-amber", dot: "bg-amber" },
  failed: { label: "Failed", cls: "bg-rose-soft text-rose", dot: "bg-rose" },
  canceled: { label: "Canceled", cls: "bg-muted text-foreground/60", dot: "bg-neutral-400" },
};

export function StatusBadge({ status, className }: { status: EmailStatus; className?: string }) {
  const m = STATUS_META[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-medium", m.cls, className)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", m.dot)} />
      {m.label}
    </span>
  );
}

export const EVENT_META: Record<EventType | "inbound" | "enrolled", { label: string; icon: React.ReactNode; cls: string }> = {
  send: { label: "Sent", icon: <Send size={12} />, cls: "bg-muted text-foreground/70" },
  delivery: { label: "Delivered", icon: <Check size={12} />, cls: "bg-brand-soft text-brand" },
  open: { label: "Opened", icon: <Eye size={12} />, cls: "bg-blue-soft text-blue" },
  click: { label: "Clicked", icon: <MousePointerClick size={12} />, cls: "bg-violet-soft text-violet" },
  bounce: { label: "Bounced", icon: <AlertTriangle size={12} />, cls: "bg-rose-soft text-rose" },
  complaint: { label: "Complaint", icon: <Flag size={12} />, cls: "bg-rose-soft text-rose" },
  reject: { label: "Rejected", icon: <Ban size={12} />, cls: "bg-rose-soft text-rose" },
  delivery_delay: { label: "Delayed", icon: <Hourglass size={12} />, cls: "bg-amber-soft text-amber" },
  rendering_failure: { label: "Render failed", icon: <FileWarning size={12} />, cls: "bg-rose-soft text-rose" },
  subscription: { label: "Subscription", icon: <ListChecks size={12} />, cls: "bg-muted text-foreground/70" },
  received: { label: "Received", icon: <Inbox size={12} />, cls: "bg-blue-soft text-blue" },
  inbound: { label: "Received", icon: <Inbox size={12} />, cls: "bg-blue-soft text-blue" },
  enrolled: { label: "Enrolled", icon: <UserPlus size={12} />, cls: "bg-violet-soft text-violet" },
};

export function EventIcon({ type, size = "md" }: { type: keyof typeof EVENT_META; size?: "sm" | "md" }) {
  const m = EVENT_META[type];
  return <span className={cn("inline-flex shrink-0 items-center justify-center rounded-full", size === "sm" ? "h-5 w-5" : "h-7 w-7", m.cls)}>{m.icon}</span>;
}

export function Dot({ ok, className }: { ok: boolean | "pending"; className?: string }) {
  return <span className={cn("inline-block h-2 w-2 rounded-full", ok === true ? "bg-brand" : ok === "pending" ? "bg-amber" : "bg-rose", className)} />;
}

export function Pill({ children, tone = "neutral", className }: { children: React.ReactNode; tone?: "neutral" | "brand" | "amber" | "rose" | "blue" | "violet"; className?: string }) {
  const cls = { neutral: "bg-muted text-foreground/70", brand: "bg-brand-soft text-brand", amber: "bg-amber-soft text-amber", rose: "bg-rose-soft text-rose", blue: "bg-blue-soft text-blue", violet: "bg-violet-soft text-violet" }[tone];
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium first-letter:uppercase", cls, className)}>{children}</span>;
}

export { CheckCheck, Clock, XCircle, Mail };

/** Soft colours for tags: each tag name always gets the same one. */
const TAG_TONES = [
  "bg-sky-50 text-sky-700 ring-sky-600/15",
  "bg-violet-50 text-violet-700 ring-violet-600/15",
  "bg-emerald-50 text-emerald-700 ring-emerald-600/15",
  "bg-amber-50 text-amber-700 ring-amber-600/20",
  "bg-rose-50 text-rose-700 ring-rose-600/15",
  "bg-indigo-50 text-indigo-700 ring-indigo-600/15",
  "bg-teal-50 text-teal-700 ring-teal-600/15",
];

/** An email's tag: a small coloured chip with a # mark, the colour fixed per tag name. */
export function TagChip({ tag, className }: { tag: string; className?: string }) {
  let h = 0;
  for (const c of tag) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return (
    <span title={tag} className={cn("inline-flex max-w-full items-center gap-0.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium ring-1 ring-inset", TAG_TONES[h % TAG_TONES.length], className)}>
      <span aria-hidden className="mr-0.5 opacity-50">#</span><span className="truncate">{tag}</span>
    </span>
  );
}
