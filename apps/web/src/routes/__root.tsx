import { TOAST_ICONS } from "@/components/mascot-toasts";
import { createRootRoute, Outlet, redirect } from "@tanstack/react-router";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

// Broadcasts became Campaigns and Sequences became Automations; old links and bookmarks still land.
const MOVED: [RegExp, string][] = [[/^\/broadcasts(?=\/|$)/, "/campaigns"], [/^\/sequences(?=\/|$)/, "/automations"], [/^\/inbox(?=\/|$)/, "/mailbox"]];

export const Route = createRootRoute({
  beforeLoad: ({ location }) => {
    for (const [from, to] of MOVED) {
      if (from.test(location.pathname)) throw redirect({ href: location.href.replace(from, to), replace: true });
    }
  },
  component: () => (
    <TooltipProvider delayDuration={200}>
      <Outlet />
      <Toaster position="bottom-right" toastOptions={{ className: "text-[13px]" }} icons={TOAST_ICONS} />
    </TooltipProvider>
  ),
  notFoundComponent: () => (
    <div className="flex h-dvh flex-col items-center justify-center gap-2 text-center">
      <div className="text-[15px] font-semibold">Page not found</div>
      <a href="/" className="text-[13px] text-muted-foreground underline">Back to overview</a>
    </div>
  ),
});
