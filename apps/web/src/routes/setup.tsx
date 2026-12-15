import { createFileRoute, redirect } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Inbox, Loader2, Megaphone, Receipt, Workflow, Sparkles, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Mascot } from "@/components/mascot";
import { ext } from "@/lib/extensions";
import { Mark } from "@/components/shell";
import { InvitationPrompt } from "@/components/invitation-prompt";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Modules } from "@/lib/types";
import { api, auth } from "@/lib/api";
import { errorMessage } from "@/lib/http";
import { trackOnce } from "@/lib/journey";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/setup")({
  // Setting up the account is not for mailbox users; they go to their inbox.
  beforeLoad: async () => { if ((await auth.check())?.role === "mailbox") throw redirect({ to: "/mailbox", search: { inbox: undefined, unread: undefined, archived: undefined, spam: undefined, q: undefined, page: undefined } }); },
  component: Onboarding,
});

const ALL_MODULES: Modules = { inbox: true, marketing: true, sequences: true };

const GOALS: { id: string; title: string; body: string; icon: LucideIcon }[] = [
  { id: "product", title: "Product emails", body: "Verification codes, receipts, password resets", icon: Receipt },
  { id: "campaigns", title: "Newsletters", body: "Campaigns to your whole list", icon: Megaphone },
  { id: "automations", title: "Automations", body: "Onboarding and win-back drips", icon: Workflow },
  { id: "inbox", title: "Shared inbox", body: "hello@ and support@ for the team", icon: Inbox },
];

type Aws = "ses" | "aws" | "new";
const AWS: { id: Aws; title: string; body: string }[] = [
  { id: "ses", title: "Yes, I already use Amazon SES", body: "Connect it and import your domains in a few clicks." },
  { id: "aws", title: "I have AWS, but not SES yet", body: "We set SES up for you and ask AWS for production access." },
  { id: "new", title: "I'm new to AWS", body: "No problem. Explore the demo first; going live takes about 10 minutes." },
];


function Onboarding() {
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [goals, setGoals] = useState<string[]>(["product", "campaigns"]);
  const [aws, setAws] = useState<Aws | null>(null);
  const [busy, setBusy] = useState<"demo" | "live" | null>(null);

  useEffect(() => {
    api.me().then((me) => { setName((n) => n || (me.account.name === me.user.name ? "" : me.account.name)); trackOnce("onboarding_started", me.user.id); }).catch(() => { window.location.href = "/login?next=/setup"; });
  }, []);

  const toggle = (id: string) => setGoals((g) => (g.includes(id) ? g.filter((x) => x !== id) : [...g, id]));
  /** Saves the account and opens the dashboard: the demo, or straight to connecting SES. */
  const finish = async (to: "demo" | "live") => {
    setBusy(to);
    try {
      await api.updateAccount({ name: name.trim() || undefined, modules: ALL_MODULES, setupCompleted: true });
      try { localStorage.setItem("openses.onboarding", JSON.stringify({ goals, aws })); } catch { /* ignore */ }
      // A full load, so the dashboard starts from the saved account (demo mode until a domain exists).
      window.location.assign(to === "live" ? "/go-live" : "/");
    } catch (err) { toast.error(errorMessage(err)); setBusy(null); }
  };

  const first = name.trim() || "your company";
  return (
    <div className="min-h-dvh bg-canvas">
      <InvitationPrompt />
      <div className="min-h-dvh">
        <div className="mx-auto flex min-h-dvh w-full max-w-[600px] flex-col px-5 py-8 sm:py-12">
          <div className="flex items-center gap-2.5">
            <Mark className="h-6 w-6 p-[1px]" />
            <span className="text-[15px] font-semibold tracking-tight">OpenSES</span>
            <div className="ml-auto flex items-center gap-1.5" aria-label={`Step ${step + 1} of 3`}>
              {[0, 1, 2].map((i) => <span key={i} className={cn("h-1.5 rounded-full transition-all duration-300", i === step ? "w-6 bg-foreground" : i < step ? "w-1.5 bg-brand" : "w-1.5 bg-border")} />)}
              <span className="ml-1.5 text-[12px] tabular-nums text-muted-foreground">{step + 1}/{3}</span>
            </div>
          </div>

          <div className="flex flex-1 flex-col justify-center py-10">
            <Mascot size={44} state={step === 2 ? "celebrate" : step === 1 ? "curious" : "happy"} className="mb-5" />
            <div key={step} className="animate-in fade-in slide-in-from-bottom-2 duration-300">
              {step === 0 && (
                <>
                  <p className="text-[13px] font-medium text-brand">Welcome aboard 👋</p>
                  <h1 className="mt-2 text-[30px] font-semibold leading-[1.15] tracking-[-0.03em] sm:text-[36px]">Let's set up your email,<br />the open-source way.</h1>
                  <p className="mt-3 max-w-[440px] text-[15px] text-muted-foreground">Three quick questions, then you're in the dashboard. No AWS needed to look around.</p>
                  <form className="mt-8 max-w-[420px]" onSubmit={(e) => { e.preventDefault(); if (name.trim()) setStep(1); }}>
                    <label className="text-[13px] font-medium" htmlFor="account-name">What's your company or project called?</label>
                    <Input id="account-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme" className="mt-2 h-12 bg-white text-[16px]" autoFocus />
                    <Button type="submit" size="lg" className="mt-5 h-11 px-5" disabled={!name.trim()}>Continue <ArrowRight size={15} /></Button>
                  </form>
                </>
              )}

              {step === 1 && (
                <>
                  <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em]">What will {first} send?</h1>
                  <p className="mt-2 text-[14.5px] text-muted-foreground">Pick all that fit. Everything is included either way; this shapes your tour.</p>
                  <div className="mt-7 grid max-w-[560px] gap-3 sm:grid-cols-2">
                    {GOALS.map((g) => {
                      const on = goals.includes(g.id);
                      return (
                        <button key={g.id} type="button" onClick={() => toggle(g.id)} aria-pressed={on}
                          className={cn("group relative flex items-start gap-3 rounded-xl border bg-white p-4 text-left transition-all duration-150 hover:-translate-y-px hover:shadow-sm", on ? "border-foreground ring-1 ring-foreground" : "border-border")}>
                          <span className={cn("inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors", on ? "bg-foreground text-white" : "bg-canvas text-foreground")}><g.icon size={17} /></span>
                          <span className="min-w-0"><span className="block text-[14px] font-semibold">{g.title}</span><span className="mt-0.5 block text-[12.5px] text-muted-foreground">{g.body}</span></span>
                          <span className={cn("absolute top-3 right-3 inline-flex h-4.5 w-4.5 items-center justify-center rounded-full transition-opacity", on ? "bg-foreground text-white opacity-100" : "opacity-0")}><Check size={11} /></span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-8 flex items-center gap-3">
                    <Button variant="ghost" onClick={() => setStep(0)}><ArrowLeft size={14} /> Back</Button>
                    <Button size="lg" className="h-11 px-5" onClick={() => setStep(2)} disabled={!goals.length}>Continue <ArrowRight size={15} /></Button>
                  </div>
                </>
              )}

              {step === 2 && (
                <>
                  <h1 className="text-[28px] font-semibold leading-tight tracking-[-0.03em]">Do you use Amazon SES?</h1>
                  <p className="mt-2 text-[14.5px] text-muted-foreground">OpenSES sends through your own SES, at Amazon's price. Try the demo first either way.</p>
                  <div className="mt-6 max-w-[520px] space-y-2">
                    {AWS.map((o) => (
                      <button key={o.id} type="button" onClick={() => setAws(o.id)} aria-pressed={aws === o.id}
                        className={cn("flex w-full items-center gap-3 rounded-xl border bg-white px-4 py-3 text-left transition-all duration-150 hover:shadow-sm", aws === o.id ? "border-foreground ring-1 ring-foreground" : "border-border")}>
                        <span className={cn("inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors", aws === o.id ? "border-foreground bg-foreground" : "border-border")}>{aws === o.id && <span className="h-1.5 w-1.5 rounded-full bg-white" />}</span>
                        <span><span className="block text-[14px] font-semibold">{o.title}</span><span className="block text-[12.5px] text-muted-foreground">{o.body}</span></span>
                      </button>
                    ))}
                  </div>
                  <div className="mt-6 flex flex-wrap items-center gap-3">
                    <Button variant="ghost" onClick={() => setStep(1)}><ArrowLeft size={14} /> Back</Button>
                    {aws === "ses" ? (
                      <>
                        <Button size="lg" className="h-11 px-5" onClick={() => finish("live")} disabled={!!busy}>{busy === "live" ? <Loader2 size={15} className="animate-spin" /> : null} Connect SES now <ArrowRight size={15} /></Button>
                        <Button size="lg" variant="outline" className="h-11 bg-white px-5" onClick={() => finish("demo")} disabled={!!busy}>{busy === "demo" ? <Loader2 size={15} className="animate-spin" /> : null} Explore the demo first</Button>
                      </>
                    ) : (
                      <Button size="lg" className="h-11 px-5" onClick={() => finish("demo")} disabled={!aws || !!busy}>{busy === "demo" ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />} Explore the demo</Button>
                    )}
                  </div>
                  {ext.goLiveNotes ? <p className="mt-4 text-[12.5px] text-muted-foreground">{ext.goLiveNotes.setup}</p> : null}
                </>
              )}
            </div>
          </div>
          <p className="text-[12px] text-muted-foreground">Open source, MIT licensed. Amazon's price: $0.10 per 1,000 emails, no markup.</p>
        </div>

      </div>
    </div>
  );
}
