import { Mascot, type MascotMood } from "@/components/mascot";
import { cn } from "@/lib/utils";

/**
 * The frame around every sign-in page: a plain white page with a faint dot
 * grid. Sesi sits above the sign-in card, follows the pointer and reacts to the form (listening
 * while you type, working while a code is sent, cheering when it lands, upset when it fails).
 */
export function LoginShell({ mood = "idle", children }: { mood?: MascotMood; children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-white px-4 py-16">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0 opacity-60 [background-image:radial-gradient(rgba(16,24,60,0.12)_1px,transparent_1px)] [background-size:26px_26px] [mask-image:radial-gradient(70%_60%_at_50%_45%,black,transparent)]" />
      </div>

      <Floaters />

      <div className="relative z-10 w-full max-w-[400px]">
        <div className="mb-6 flex justify-center">
          <Mascot size={105} followPointer state={mood} className="drop-shadow-[0_10px_16px_rgba(40,60,160,0.22)]" />
        </div>
        {/* The sign-in form itself is unchanged; it only gets rounder corners and a soft shadow. */}
        <div className="[&>.frame]:rounded-[20px] [&>.frame]:shadow-[0_24px_60px_-20px_rgba(16,24,60,0.22)]">
          {children}
        </div>
        <p className="mt-6 text-center text-[12.5px] text-muted-foreground">
          <span className="font-semibold text-foreground">OpenSES</span> · your email, sent from your own Amazon SES
        </p>
      </div>
    </div>
  );
}

/** Small round cousins of Sesi drifting around the form, as on the website hero (wide screens only). */
function Floaters() {
  const items = [
    { tone: "ink", size: 44, state: "curious", cls: "left-[calc(50%-330px)] top-[18%]", delay: "0s" },
    { tone: "ink", size: 40, state: "happy", cls: "left-[calc(50%+270px)] top-[24%]", delay: "-2s" },
    { tone: "grey", size: 40, state: "idle", cls: "left-[calc(50%-390px)] top-[56%]", delay: "-4s" },
    { tone: "ink", size: 42, state: "listening", cls: "left-[calc(50%+330px)] top-[60%]", delay: "-1s" },
    { tone: "grey", size: 38, state: "reading", cls: "left-[calc(50%-260px)] top-[80%]", delay: "-3s" },
  ] as const;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 hidden lg:block">
      {items.map((m, i) => (
        <span key={i} className={cn("login-floaty absolute", m.cls)} style={{ animationDelay: m.delay }}>
          <Mascot tone={m.tone} size={m.size} state={m.state} />
        </span>
      ))}
    </div>
  );
}
