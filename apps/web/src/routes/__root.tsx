import { createRootRoute, Outlet } from "@tanstack/react-router";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export const Route = createRootRoute({
  component: () => (
    <TooltipProvider delayDuration={200}>
      <Outlet />
      <Toaster position="bottom-right" toastOptions={{ className: "text-[13px]" }} />
    </TooltipProvider>
  ),
  notFoundComponent: () => (
    <div className="flex h-dvh flex-col items-center justify-center gap-2 text-center">
      <div className="text-[15px] font-semibold">Page not found</div>
      <a href="/" className="text-[13px] text-muted-foreground underline">Back to overview</a>
    </div>
  ),
});
