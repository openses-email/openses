import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider, createRouter } from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { routeTree } from "./routeTree.gen";
import "./index.css";
import { ext } from "./lib/extensions";
import { loadJourney } from "./lib/journey";

// Before the router can rewrite the URL: the add-on's start-up, then analytics (off unless configured).
ext.start?.();
loadJourney();

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 0 } } });
const router = createRouter({ routeTree, defaultPreload: "intent", scrollRestoration: true });

declare module "@tanstack/react-router" {
  interface Register { router: typeof router }
}

// An add-on page that lives outside the router, when the address is one.
const Page = ext.pages?.[location.pathname];

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {Page ? <Page /> : <RouterProvider router={router} />}
    </QueryClientProvider>
  </StrictMode>,
);
