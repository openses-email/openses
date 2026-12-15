// A person's avatar: their Google profile picture when they signed in with Google, otherwise a
// DiceBear "Lorelei" face (design CC0, Lisa Wischofsky) picked from their id, so it stays the same
// everywhere. The style is loaded on first use, out of the main bundle.
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

const BG = ["c7d2fe", "bbf7d0", "fde68a", "fecaca", "bae6fd", "e9d5ff", "fed7aa", "a5f3fc"];

type Make = (seed: string) => string;
let make: Promise<Make> | undefined;
const cache = new Map<string, string>();

function loadMaker(): Promise<Make> {
  make ??= Promise.all([import("@dicebear/core"), import("@dicebear/lorelei")]).then(([core, lorelei]) => (seed: string) =>
    core.createAvatar(lorelei, { seed, backgroundColor: BG, backgroundType: ["solid"] }).toDataUri());
  return make;
}

export function DefaultAvatar({ seed, className }: { seed: string; className?: string }) {
  const [src, setSrc] = useState(() => cache.get(seed));
  useEffect(() => {
    if (cache.has(seed)) { setSrc(cache.get(seed)); return; }
    let live = true;
    loadMaker().then((m) => { const uri = m(seed || "?"); cache.set(seed, uri); if (live) setSrc(uri); });
    return () => { live = false; };
  }, [seed]);
  // Until the style has loaded, a plain circle holds the space.
  return src ? <img src={src} alt="" className={cn("rounded-full", className)} /> : <span className={cn("rounded-full bg-muted", className)} />;
}

export function Avatar({ user, className }: { user: { id: string; avatarUrl?: string | null } | undefined; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (user?.avatarUrl && !broken) {
    // No referrer: Google's image host refuses some requests that carry one.
    return <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className={cn("rounded-full object-cover", className)} />;
  }
  return <DefaultAvatar seed={user?.id ?? ""} className={className} />;
}

/** A person in a list: their avatar (the same face everywhere, from their email), name and email. */
export function Person({ name, email, sub, size = "md", className }: { name?: string | null; email: string; sub?: React.ReactNode; size?: "sm" | "md" | "lg"; className?: string }) {
  const box = size === "sm" ? "h-6 w-6" : size === "lg" ? "h-12 w-12" : "h-8 w-8";
  const shown = name?.trim() || email;
  return (
    <span className={cn("flex min-w-0 items-center gap-2.5", className)}>
      <DefaultAvatar seed={email.toLowerCase()} className={cn("shrink-0 bg-muted", box)} />
      <span className="min-w-0">
        <span className={cn("block truncate font-medium text-foreground", size === "lg" ? "text-[17px]" : "text-[13.5px]")}>{shown}</span>
        {(shown !== email || sub) && <span className="block truncate text-[12px] text-muted-foreground">{shown !== email ? email : null}{shown !== email && sub ? " · " : null}{sub}</span>}
      </span>
    </span>
  );
}
