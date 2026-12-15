import { Mascot, type MascotMood } from "@/components/mascot";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

export function Page({ children, className, wide }: { children: React.ReactNode; className?: string; wide?: boolean }) {
  return <div className={cn("mx-auto w-full px-4 py-5 sm:px-8 sm:py-8", wide ? "max-w-[1400px]" : "max-w-[1120px]", className)}>{children}</div>;
}

export function PageHeader({ title, description, actions, className }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("mb-6 flex flex-wrap items-start justify-between gap-4", className)}>
      <div className="min-w-0">
        <h1 className="text-[24px] leading-tight font-semibold tracking-[-0.025em]">{title}</h1>
        {description && <p className="mt-1 text-[13.5px] text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Section({ title, description, actions, children, className }: { title?: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("frame overflow-x-auto", className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-[12.5px] text-muted-foreground">{description}</p>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Empty({ title, description, action, mood = "sleeping" }: { icon?: React.ReactNode; title: string; description?: string; action?: React.ReactNode; mood?: MascotMood }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <Mascot state={mood} size={76} className="mb-3" />
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-[13.5px] text-muted-foreground">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** A small empty state inside a card or list: the mascot, a line, and an optional hint. */
export function EmptyNote({ title, hint, mood = "sleeping", size = 52, className }: { title: React.ReactNode; hint?: React.ReactNode; mood?: MascotMood; size?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center px-5 py-8 text-center", className)}>
      <Mascot state={mood} size={size} className="mb-2" />
      <div className="text-[13.5px] font-medium text-foreground">{title}</div>
      {hint && <div className="mt-0.5 max-w-xs text-[12.5px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

export function Loading({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5">
      {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-9 w-full rounded-md" style={{ opacity: 1 - i * 0.12 }} />)}
    </div>
  );
}

export function Kv({ k, v, mono }: { k: string; v: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-[13.5px]">
      <span className="shrink-0 text-muted-foreground">{k}</span>
      <span className={cn("min-w-0 break-all text-right", mono && "font-code text-[12px]")}>{v}</span>
    </div>
  );
}

export function Code({ children, className }: { children: React.ReactNode; className?: string }) {
  return <pre className={cn("font-code overflow-x-auto rounded-lg bg-[#0f0f10] p-4 text-[12.5px] leading-relaxed text-[#e7e7e7]", className)}>{children}</pre>;
}

export function Stat({ label, value, delta, invert, hint }: { label: string; value: React.ReactNode; delta?: number; invert?: boolean; hint?: string }) {
  const good = delta === undefined ? undefined : invert ? delta <= 0 : delta >= 0;
  return (
    <div className="frame p-5">
      <div className="text-[12.5px] font-medium text-muted-foreground">{label}</div>
      <div className="mt-2 flex items-baseline gap-2">
        <div className="text-[26px] font-semibold tracking-[-0.02em]">{value}</div>
        {delta !== undefined && (
          <span className={cn("text-[12px] font-medium", good ? "text-brand" : "text-rose")}>
            {delta >= 0 ? "+" : ""}{(delta * 100).toFixed(1)}%
          </span>
        )}
      </div>
      {hint && <div className="mt-1 text-[12px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** Underlined tabs that split a detail page into its parts (Steps, Contacts, Recipients…). */
export function PageTabs<T extends string>({ tabs, value, onChange, className }: { tabs: { id: T; label: string; count?: number | null }[]; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="tablist" className={cn("flex gap-5 overflow-x-auto border-b border-border [scrollbar-width:none]", className)}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          className={cn("-mb-px flex shrink-0 cursor-pointer items-center gap-1.5 border-b-2 pt-1 pb-2.5 text-[13.5px] font-medium transition-colors",
            value === t.id ? "border-brand text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
          {t.label}
          {t.count != null && <span className={cn("rounded-full px-1.5 text-[11px] tabular-nums", value === t.id ? "bg-brand/10 text-brand" : "bg-muted text-muted-foreground")}>{t.count.toLocaleString()}</span>}
        </button>
      ))}
    </div>
  );
}

/**
 * Lists in the dashboard are cards, never tables. `CardList` stacks them; `inset` puts the rows
 * inside a parent card (a Section), divided by lines instead of each having its own border.
 */
export function CardList({ children, inset, className }: { children: React.ReactNode; inset?: boolean; className?: string }) {
  return <ul className={cn(inset ? "divide-y divide-border" : "space-y-2", className)}>{children}</ul>;
}

export type CardStat = { label: string; value: React.ReactNode; tone?: "good" | "bad" | "muted"; /** A wide column, for long lists of chips. */ wide?: boolean };

/**
 * One item in a list, as a horizontal card. On a wide screen it is one line: leading visual,
 * title with badges and a second line, stats, then actions. When space runs out, the stats and
 * actions wrap to a second line instead of squeezing the title.
 */
export function CardRow({ leading, title, badges, subtitle, stats, trailing, onClick, inset, className, children }: {
  leading?: React.ReactNode;
  title: React.ReactNode;
  badges?: React.ReactNode;
  subtitle?: React.ReactNode;
  stats?: CardStat[];
  trailing?: React.ReactNode;
  onClick?: () => void;
  inset?: boolean;
  /** Kept for callers; every row now lets the title take the free space and right-aligns the stats. */
  grow?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <li
      onClick={onClick}
      className={cn(
        "group flex flex-wrap items-center gap-x-5 gap-y-2.5 px-4 py-3 lg:flex-nowrap transition-colors duration-100 sm:px-5",
        inset ? "hover:bg-black/[0.018]" : "frame hover:border-foreground/15",
        onClick && "cursor-pointer",
        className,
      )}
    >
      <div className={cn("flex min-w-0 flex-[1_1_260px] items-center gap-3", "lg:min-w-[300px] lg:flex-[1_1_0%]")}>
        {leading && <div className="shrink-0">{leading}</div>}
        <div className="min-w-0 flex-1">
          <div className="min-w-0 truncate text-[13.5px] font-medium text-foreground">{title}</div>
          {subtitle && <div className="mt-0.5 line-clamp-2 text-[12.5px] break-words text-muted-foreground">{subtitle}</div>}
        </div>
      </div>
      {/* Status and tags sit in their own fixed column, so they line up from card to card. */}
      {badges && <div className="flex w-[150px] shrink-0 flex-wrap items-center gap-1 overflow-hidden [&>*]:max-w-full [&>*]:truncate">{badges}</div>}
      {!badges && stats && stats.length > 0 && <div className="hidden w-[150px] shrink-0 lg:block" />}
      {stats && stats.length > 0 && (
        <dl className="flex flex-wrap items-center gap-x-4 gap-y-1.5 lg:ml-auto lg:flex-nowrap">
          {stats.map((s) => (
            // Plain numbers and dates get a fixed width so they line up from card to card; chips size to fit.
            <div key={s.label} className={cn("shrink-0", typeof s.value === "string" || typeof s.value === "number" ? "w-[96px]" : s.wide ? "w-[96px] sm:w-[340px]" : "w-[96px] sm:w-[170px]")}>
              <dt className="text-[11px] leading-tight text-muted-foreground">{s.label}</dt>
              <dd className={cn(typeof s.value === "string" || typeof s.value === "number" ? "truncate" : "mt-1 min-w-0", "text-[13px] leading-snug font-medium tabular-nums", s.tone === "good" && "text-emerald-600", s.tone === "bad" && "text-rose", s.tone === "muted" && "font-normal text-muted-foreground")}>{s.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {trailing && <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>{trailing}</div>}
      {children && <div className="basis-full">{children}</div>}
    </li>
  );
}
