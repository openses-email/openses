import { createFileRoute, redirect } from "@tanstack/react-router";
import { flushJourney, journey } from "@/lib/journey";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { auth, type Me } from "@/lib/api";
import { http, errorMessage } from "@/lib/http";
import type { KeyAccess } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/form";
import { Mark } from "@/components/shell";
import { Mascot } from "@/components/mascot";

const str = (v: unknown) => (typeof v === "string" ? v : "");
const ALL = "all";
const ACCESS: { id: KeyAccess; label: string; hint: string }[] = [
  { id: "full", label: "Full access", hint: "Send and reply, read mail, manage contacts, automations and templates." },
  { id: "send", label: "Send only", hint: "Send email. Nothing can be read." },
  { id: "read", label: "Read only", hint: "Read emails, inbox, contacts and domain status. Nothing can be sent or changed." },
];

export const Route = createFileRoute("/oauth/consent")({
  validateSearch: (s: Record<string, unknown>) => ({ client_id: str(s.client_id), redirect_uri: str(s.redirect_uri), code_challenge: str(s.code_challenge), state: str(s.state) || undefined }),
  beforeLoad: async ({ location }) => {
    const me = await auth.check();
    if (!me) throw redirect({ to: "/login", search: { next: location.href, mode: undefined, error: undefined, invite: undefined } });
    if (!me.account.setupCompleted) throw redirect({ to: "/setup" });
    return { me };
  },
  component: ConsentPage,
});

/**
 * Where an MCP client (Claude, Cursor, …) sends the user to ask for access. Approving creates an
 * API key for that client with the access chosen here; the client never sees anything else.
 */
function ConsentPage() {
  const { client_id, redirect_uri, code_challenge, state } = Route.useSearch();
  const { me } = Route.useRouteContext() as { me: Me };
  const request = useQuery({
    queryKey: ["oauthRequest", client_id, redirect_uri],
    queryFn: () => http.get<{ client: string; denyUrl: string }>("/oauth/request", { clientId: client_id, redirectUri: redirect_uri, state }),
    retry: false,
  });
  // Which MCP client asks, as a fixed token (never the client's raw name).
  const mcpSource = (() => { const n = (request.data?.client ?? "").toLowerCase(); return /chatgpt|openai/.test(n) ? "chatgpt" : /claude|anthropic/.test(n) ? "claude" : /cursor/.test(n) ? "cursor" : /n8n/.test(n) ? "n8n" : "other"; })();
  useEffect(() => { if (request.data) journey("track", "mcp_consent_viewed", { source: mcpSource }); }, [request.data, mcpSource]);
  const [access, setAccess] = useState<KeyAccess>("full");
  const [domainId, setDomainId] = useState(ALL);
  const [busy, setBusy] = useState(false);

  const approve = async () => {
    setBusy(true);
    try {
      const r = await http.post<{ redirectTo: string }>("/oauth/approve", { clientId: client_id, redirectUri: redirect_uri, codeChallenge: code_challenge, state, access, domainId: domainId === ALL ? null : domainId });
      journey("track", "mcp_authorized", { source: mcpSource });
      await flushJourney(800);
      window.location.assign(r.redirectTo);
    } catch (err) {
      toast.error(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-[420px]">
        <div className="mb-8 flex items-center gap-2.5">
          <Mascot size={32} startPose fallback={<Mark className="h-8 w-8 p-[2px]" />} />
          <span className="text-[16px] font-semibold tracking-tight">OpenSES</span>
        </div>
        <div className="frame p-7 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          {request.isPending ? <div className="h-40 animate-pulse rounded-lg bg-muted" /> : request.isError ? (
            <>
              <h1 className="text-[20px] font-semibold tracking-[-0.02em]">This link is not valid</h1>
              <p className="mt-1 text-[13.5px] text-muted-foreground">{request.error.message}. Start again from the app that sent you here.</p>
            </>
          ) : (
            <>
              <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Connect {request.data.client}?</h1>
              <p className="mt-1 text-[13.5px] text-muted-foreground">
                {request.data.client} wants to use <span className="font-medium text-foreground">{me.account.name}</span> through the MCP server. It gets its own API key, which you can revoke under API &amp; MCP.
              </p>
              <div className="mt-6 space-y-4">
                <Field label="Access" hint={ACCESS.find((a) => a.id === access)?.hint}>
                  <Select value={access} onValueChange={(v) => setAccess(v as KeyAccess)}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>{ACCESS.map((a) => <SelectItem key={a.id} value={a.id}>{a.label}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                {me.domains.length > 1 && (
                  <Field label="Domains">
                    <Select value={domainId} onValueChange={setDomainId}>
                      <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL}>All domains</SelectItem>
                        {me.domains.map((d) => <SelectItem key={d.id} value={d.id}>Only {d.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </Field>
                )}
              </div>
              <div className="mt-6 flex gap-2">
                <Button variant="outline" className="h-10 flex-1" disabled={busy} onClick={async () => { journey("track", "mcp_denied", { source: mcpSource }); await flushJourney(800); window.location.assign(request.data!.denyUrl); }}>Cancel</Button>
                <Button className="h-10 flex-1" disabled={busy || !code_challenge} onClick={() => void approve()}>{busy && <Loader2 size={14} className="animate-spin" />} Allow</Button>
              </div>
              <p className="mt-4 text-center text-[12px] text-muted-foreground">Signed in as {me.user.email}. You will return to <span className="mono">{new URL(redirect_uri).host || new URL(redirect_uri).protocol}</span></p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
