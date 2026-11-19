import { ChevronLeft, ChevronRight } from "lucide-react";
import { num } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

/** Lists show at most this many rows at a time; the API pages at the same size. */
export const PAGE_SIZE = 100;

/** Reads a `page` search param: a page number above 1, or undefined for the first page. */
export const parsePage = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) && v > 1 ? v : undefined);

/** The rows of one page, for lists the API returns whole. */
export function pageOf<T>(rows: T[], page: number, pageSize = PAGE_SIZE): T[] {
  return rows.slice((page - 1) * pageSize, page * pageSize);
}

/** Previous/next controls under a list. Renders nothing when everything fits on one page. */
export function Pager({ page, total, pageSize = PAGE_SIZE, onPage, compact, className }: { page: number; total: number; pageSize?: number; onPage: (page: number) => void; compact?: boolean; className?: string }) {
  if (total <= pageSize) return null;
  const pages = Math.ceil(total / pageSize);
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className={cn("flex items-center justify-between gap-2 border-t border-border text-muted-foreground", compact ? "px-4 py-2 text-[11.5px]" : "px-5 py-2.5 text-[12.5px]", className)}>
      <span>{num(from)}–{num(to)} of {num(total)}</span>
      <div className="flex items-center gap-1">
        {!compact && <span className="mr-2">Page {num(page)} of {num(pages)}</span>}
        <Button variant="outline" size="sm" className="h-7" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={14} /></Button>
        <Button variant="outline" size="sm" className="h-7" aria-label="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronRight size={14} /></Button>
      </div>
    </div>
  );
}
