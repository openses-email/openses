// The selected domain. Every page in the top menu reads it; the switcher in the sidebar writes it.
import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, isMailbox, state } from "@/lib/api";
import type { Domain } from "@/lib/types";

const KEY = "openses.domain";
const listeners = new Set<() => void>();
let current: string | null = (() => { try { return localStorage.getItem(KEY); } catch { return null; } })();

export function setDomainId(id: string) {
  current = id;
  try { localStorage.setItem(KEY, id); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const get = () => current;

/** Returns the selected domain (falls back to the first verified one) and the full list. */
/** `loading` is true until the domain list has arrived: show nothing rather than "No domain yet" then. */
export function useDomain(): { id: string; domain: Domain | undefined; domains: Domain[]; aliases: Domain[]; loading: boolean } {
  const stored = useSyncExternalStore(subscribe, get, get);
  // A mailbox user has no Domains page; the session already lists the domains of their inboxes.
  const q = useQuery({ queryKey: ["domains"], queryFn: isMailbox() ? async () => state.domains : api.domains, staleTime: 5_000 });
  const all = q.data ?? [];
  // Only main domains can be selected; an alias is worked on through its main domain.
  const domains = all.filter((d) => d.aliasOf === null);
  const storedMain = all.find((d) => d.id === stored);
  const domain = (storedMain?.aliasOf ? all.find((d) => d.id === storedMain.aliasOf) : storedMain) ?? domains.find((d) => d.status === "verified") ?? domains[0];
  const aliases = all.filter((d) => d.aliasOf === domain?.id);
  return { id: domain?.id ?? stored ?? "", domain, domains, aliases, loading: q.isPending };
}
