import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isDemo } from "@/lib/demo";

/**
 * Keeps the open dashboard current without a reload. Every few seconds, while the tab is visible,
 * it asks the API for a fingerprint of each part of the account (see the API's services/pulse.ts)
 * and refreshes only the data of the parts that changed: new mail lands in the inbox counts, a
 * delivery or bounce updates the email log, a domain that verifies flips its badge.
 */
const EVERY_MS = 5_000;

// The query keys each part of the pulse feeds. Refreshing a key only refetches what is on screen.
const KEYS: Record<string, string[]> = {
  mail: ["threads", "thread", "inboxes", "stats", "triage"],
  email: ["emails", "email", "stats", "overview", "emailTypes", "emailTags", "contactEmails", "checklist", "broadcastRecipients"],
  domains: ["domains", "domain", "checklist", "overview"],
  campaigns: ["broadcasts", "broadcast", "broadcastRecipients"],
  contacts: ["contacts", "contact", "segments", "segment", "audience", "enrollments"],
};

export function useLiveUpdates(domainId: string | undefined) {
  const qc = useQueryClient();
  const last = useRef<Record<string, string>>({});
  useEffect(() => {
    if (isDemo()) return;
    last.current = {};
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (stopped) return;
      if (document.visibilityState === "visible") {
        try {
          const now = await api.pulse(domainId);
          const before = last.current;
          const changed = new Set<string>();
          for (const [part, value] of Object.entries(now)) {
            // The first answer only sets the baseline; what is on screen was just loaded.
            if (part in before && before[part] !== value) for (const k of KEYS[part] ?? []) changed.add(k);
          }
          last.current = now as Record<string, string>;
          for (const k of changed) qc.invalidateQueries({ queryKey: [k] });
        } catch { /* offline or signed out: try again on the next tick */ }
      }
      if (!stopped) timer = setTimeout(tick, EVERY_MS);
    };
    tick();
    // Coming back to the tab checks at once instead of waiting for the next tick.
    const onVisible = () => { if (document.visibilityState === "visible") { clearTimeout(timer); tick(); } };
    document.addEventListener("visibilitychange", onVisible);
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [domainId, qc]);
}
