import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

export function Page({ children, className, wide }: { children: React.ReactNode; className?: string; wide?: boolean }) {
  return <div className={cn("mx-auto w-full px-4 py-5 sm:px-8 sm:py-8", wide ? "max-w-[1400px]" : "max-w-[1120px]", className)}>{children}</div>;
}

export function PageHeader({ title, description, actions, className }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("mb-6 flex flex-wrap items-start justify-between gap-4", className)}>
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold tracking-[-0.02em]">{title}</h1>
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

export function Empty({ icon, title, description, action }: { icon?: React.ReactNode; title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      {icon && <span className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-muted text-muted-foreground">{icon}</span>}
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-[13.5px] text-muted-foreground">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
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
      <span className={cn("min-w-0 break-all text-right", mono && "mono text-[12.5px]")}>{v}</span>
    </div>
  );
}

export function Code({ children, className }: { children: React.ReactNode; className?: string }) {
  return <pre className={cn("mono overflow-x-auto rounded-lg bg-[#0f0f10] p-4 text-[12.5px] leading-relaxed text-[#e7e7e7]", className)}>{children}</pre>;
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
