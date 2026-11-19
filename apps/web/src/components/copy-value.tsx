import { Copy } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

/**
 * A DNS name or value in a table cell: shortened to the cell's width (full text on hover) with a
 * copy button that always stays visible. Use inside a `table-fixed` table so long records never
 * make the table scroll sideways.
 */
export function CopyValue({ text, className }: { text: string; className?: string }) {
  return (
    <span className={cn("flex w-full min-w-0 items-center gap-1.5", className)}>
      <span className="mono min-w-0 truncate" title={text}>{text}</span>
      <button
        type="button"
        aria-label="Copy"
        className="shrink-0 text-muted-foreground hover:text-foreground"
        onClick={() => { navigator.clipboard?.writeText(text); toast.success("Copied"); }}
      >
        <Copy size={11} />
      </button>
    </span>
  );
}
