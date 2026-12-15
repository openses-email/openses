import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { auth } from "@/lib/api";
import { Shell } from "@/components/shell";

export const Route = createFileRoute("/_app")({
  beforeLoad: async ({ location }) => {
    const me = await auth.check();
    if (!me) throw redirect({ to: "/login", search: { next: location.pathname, mode: undefined, error: undefined, invite: undefined } });
    // A mailbox user has the Inbox only (and the page that signs the mobile app in); other addresses lead there.
    if (me.role === "mailbox") {
      if (!location.pathname.startsWith("/mailbox") && location.pathname !== "/mobile") throw redirect({ to: "/mailbox", search: { inbox: undefined, unread: undefined, archived: undefined, spam: undefined, q: undefined, page: undefined } });
      return;
    }
    if (!me.account.setupCompleted && location.pathname !== "/setup") throw redirect({ to: "/setup" });
    // An account without a domain gets the demo (sample data); see lib/demo.ts.
  },
  component: () => (
    <Shell>
      <Outlet />
    </Shell>
  ),
});
