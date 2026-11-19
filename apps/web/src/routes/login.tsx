import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ext } from "@/lib/extensions";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { auth } from "@/lib/api";
import { HttpError, localPath } from "@/lib/http";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Mark } from "@/components/shell";

export const Route = createFileRoute("/login")({
  validateSearch: (s: Record<string, unknown>) => ({
    next: typeof s.next === "string" ? s.next : undefined,
    mode: s.mode === "register" ? ("register" as const) : undefined,
    error: typeof s.error === "string" ? s.error : undefined,
    invite: typeof s.invite === "string" ? s.invite : undefined,
  }),
  component: LoginPage,
});

/**
 * Sign-in with email and password. The first person to arrive creates the account; everyone
 * else arrives with an invitation link (`?invite=…`) and chooses a password. An add-on may
 * replace the whole page (see lib/extensions.tsx).
 */
function LoginPage() {
  const search = Route.useSearch();
  const Replacement = ext.LoginPage;
  if (Replacement && !search.invite) return <Replacement next={search.next} mode={search.mode} error={search.error} />;
  return <PasswordLogin {...search} />;
}

function PasswordLogin({ next, error, invite }: { next?: string; error?: string; invite?: string }) {
  const navigate = useNavigate();
  const methods = useQuery({ queryKey: ["loginMethods"], queryFn: auth.methods, staleTime: Infinity });
  const invitation = useQuery({ queryKey: ["invitation", invite], queryFn: () => auth.invitation(invite!), enabled: !!invite, retry: false, staleTime: Infinity });
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (error) toast.error(error); }, [error]);

  const m = methods.data;
  // Nobody has signed up yet: this visit sets the instance up.
  const first = !!m?.signup && !invite;
  const go = (setupCompleted: boolean) => {
    // A `next` with a query string (the OAuth consent page) is followed as a URL; the router only takes paths.
    const path = localPath(next);
    if (setupCompleted && path?.includes("?")) return window.location.assign(path);
    return navigate({ to: setupCompleted ? ((path as "/" | null) ?? "/") : "/setup" });
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      if (invite) go((await auth.join({ token: invite, name, password })).setupCompleted);
      else if (first) { await auth.register({ name, email, password }); go(false); }
      else { await auth.login(email, password); go(true); }
    } catch (err) { toast.error(err instanceof HttpError ? err.message : "Something went wrong"); } finally { setBusy(false); }
  };

  const inv = invitation.data;
  const title = invite ? (inv ? `Join ${inv.account}` : "Invitation") : first ? "Set up OpenSES" : "Log in";
  const lead = invite
    ? (inv ? `You were invited as ${inv.role === "admin" ? "an admin" : "a member"}. Choose a password for ${inv.email}.` : "")
    : first ? "Create the first login. It owns this instance; you connect AWS in the next step." : "Welcome back.";

  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-[380px]">
        <div className="mb-8 flex items-center gap-2.5">
          <Mark className="h-8 w-8 rounded-lg" />
          <span className="text-[16px] font-semibold tracking-tight">OpenSES</span>
        </div>
        <div className="frame p-7 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          {methods.isError ? (
            <div className="space-y-3 text-center">
              <p className="text-[13.5px] text-muted-foreground">Sign-in is unavailable right now. {methods.error.message}</p>
              <Button type="button" variant="outline" className="h-9" onClick={() => void methods.refetch()}>Try again</Button>
            </div>
          ) : !m || (invite && invitation.isLoading) ? <div className="h-40 animate-pulse rounded-lg bg-muted" /> : invite && !inv ? (
            <div className="space-y-3">
              <h1 className="text-[20px] font-semibold tracking-[-0.02em]">This link no longer works</h1>
              <p className="text-[13.5px] text-muted-foreground">Invitation links work once and expire after two weeks. Ask whoever invited you for a new one.</p>
              <Button type="button" variant="outline" className="h-9" onClick={() => navigate({ to: "/login", search: {} as never })}>Go to log in</Button>
            </div>
          ) : (
            <>
              <h1 className="text-[20px] font-semibold tracking-[-0.02em]">{title}</h1>
              <p className="mt-1 text-[13.5px] text-muted-foreground">{lead}</p>
              <form onSubmit={submit} className="mt-6 space-y-3">
                {(first || invite) && (
                  <div className="space-y-1.5">
                    <Label htmlFor="name" className="text-[12.5px]">Your name</Label>
                    <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Jane Doe" className="h-10" autoFocus required />
                  </div>
                )}
                {!invite && (
                  <div className="space-y-1.5">
                    <Label htmlFor="email" className="text-[12.5px]">Email</Label>
                    <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" className="h-10" autoFocus={!first} required />
                  </div>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="password" className="text-[12.5px]">Password</Label>
                  <Input id="password" type="password" autoComplete={first || invite ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={first || invite ? "At least 8 characters" : "••••••••"} className="h-10" required minLength={8} />
                </div>
                <Button type="submit" className="h-10 w-full" disabled={busy}>{busy && <Loader2 size={14} className="animate-spin" />} {invite ? "Join" : first ? "Create account" : "Log in"}</Button>
              </form>
              {!first && !invite && <p className="mt-4 text-center text-[12.5px] text-muted-foreground">New here? Ask the owner of this instance for an invitation link.</p>}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
