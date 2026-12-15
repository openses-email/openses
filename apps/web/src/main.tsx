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

// A tab left open across a deploy asks for page files that no longer exist, and the page it
// opens next fails to load. Load the new version instead, at most once every ten seconds.
window.addEventListener("vite:preloadError", (event) => {
  const key = "openses.reloaded";
  let last = 0;
  try { last = Number(sessionStorage.getItem(key)) || 0; } catch { /* storage blocked */ }
  if (Date.now() - last < 10_000) return;
  try { sessionStorage.setItem(key, String(Date.now())); } catch { return; }
  event.preventDefault();
  window.location.reload();
});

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
