import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, Smartphone } from "lucide-react";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/http";
import { Button } from "@/components/ui/button";

/** The URL scheme the OpenSES iOS app registers; the app opens this page in a sign-in sheet. */
const APP_SCHEME = "openses";

type Search = { state?: string };

/**
 * Signs the iOS app in with the web session, whatever sign-in method made it. The app opens this
 * page (after the usual login) with a random `state`; one tap hands it a fresh session token
 * through `openses://auth`. Nothing is handed over without that tap.
 */
export const Route = createFileRoute("/_app/mobile")({
  validateSearch: (s: Record<string, unknown>): Search => ({ state: typeof s.state === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(s.state) ? s.state : undefined }),
  component: MobileSignIn,
});

function MobileSignIn() {
  const { state } = Route.useSearch();
  const me = useQuery({ queryKey: ["me"], queryFn: api.me });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    setBusy(true); setError(null);
    try {
      const { token } = await api.mobileToken();
      const url = new URL(`${APP_SCHEME}://auth`);
      url.searchParams.set("token", token);
      if (state) url.searchParams.set("state", state);
      window.location.href = url.toString();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="w-full max-w-[380px] rounded-xl border border-border bg-white p-6 text-center">
        <span className="mx-auto mb-3 inline-flex h-10 w-10 items-center justify-center rounded-full bg-muted"><Smartphone size={18} /></span>
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Sign in to the OpenSES app</h1>
        <p className="mt-1.5 text-[13px] text-muted-foreground">
          {state ? <>Continue as <span className="font-medium text-foreground">{me.data?.user.email}</span> in the app on this device.</> : <>Open the OpenSES app on your iPhone and choose “Sign in with the web”. It brings you back here.</>}
        </p>
        {state && <Button className="mt-4 w-full" onClick={open} disabled={busy}>{busy && <Loader2 size={13} className="animate-spin" />} Open the app</Button>}
        {error && <p className="mt-3 text-[12.5px] text-rose">{error}</p>}
      </div>
    </div>
  );
}
