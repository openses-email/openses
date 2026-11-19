import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { auth } from "@/lib/api";
import { Shell } from "@/components/shell";

export const Route = createFileRoute("/_app")({
  beforeLoad: async ({ location }) => {
    const me = await auth.check();
    if (!me) throw redirect({ to: "/login", search: { next: location.pathname, mode: undefined, error: undefined, invite: undefined } });
    if (!me.account.setupCompleted && location.pathname !== "/setup") throw redirect({ to: "/setup" });
    // Every page except domains and settings is scoped to a domain, so an account without one goes to "Add domain".
    const domainFree = location.pathname.startsWith("/domains") || location.pathname.startsWith("/settings") || location.pathname === "/setup";
    if (me.account.setupCompleted && me.domains.length === 0 && !domainFree) throw redirect({ to: "/domains", search: { add: true, aliasOf: undefined } });
  },
  component: () => (
    <Shell>
      <Outlet />
    </Shell>
  ),
});
