import { Component, lazy, Suspense, forwardRef, useEffect, useState, type ComponentType, type LazyExoticComponent, type ReactNode } from "react";
import type { AvatarHandle } from "@bible-strong/avatar-react";
import { cn } from "@/lib/utils";

/**
 * Sesi, the OpenSES mascot: the logo cube with eyes, animated by @bible-strong/avatar-react (MIT).
 * The renderer loads in its own chunk the first time a mascot is shown.
 *
 * Use only states that keep the cube on screen. The library's spinner states (thinking, searching,
 * waiting, sending, receiving, writing, progress, ...) replace it with a dot.
 */
export type MascotMood = "idle" | "sleeping" | "approving" | "celebrate" | "failed" | "curious" | "listening" | "working" | "notifying" | "reading" | "happy" | "waking";

/** `brand` is Sesi as in the logo. `ink` and `grey` are its round, one-colour cousins used as decoration (as on the website hero). */
export type MascotTone = "brand" | "ink" | "grey";
const TONES: Record<Exclude<MascotTone, "brand">, string> = { ink: "#151515", grey: "#8f948f" };
type AvatarComponent = ComponentType<Record<string, unknown>>;
/** The brand mascot wears a small green status dot; `dot` turns it red (errors) or removes it. */
export type MascotDot = "green" | "red" | "none";
const avatars: Record<string, LazyExoticComponent<AvatarComponent>> = {};
function avatarFor(tone: MascotTone, dot: MascotDot) {
  return (avatars[`${tone}:${dot}`] ??= lazy(async () => {
    const [{ createAvatar }, file] = await Promise.all([import("@bible-strong/avatar-react"), import("@/lib/sesi.avatar.json")]);
    const base = file.default;
    const brand = dot === "green" ? base : { ...base, body: { ...base.body, nodes: dot === "none" ? [] : base.body.nodes.map((n) => ({ ...n, color: "#ef4444" })) } };
    const character = tone === "brand" ? brand : { ...base, name: `Sesi ${tone}`, body: { primary: { ...base.body.primary, roundness: 1 }, nodes: [] }, colors: { body: TONES[tone], eyes: "#ffffff" } };
    return { default: createAvatar(character as typeof base) as unknown as AvatarComponent };
  }));
}

/** Under 48px the library plays a reduced "compact" set of clips, so a small mascot is drawn at 48 and scaled down. */
const FULL = 48;

/** A mascot that fails to load or draw hides itself instead of taking the page down. */
class Quiet extends Component<{ children: ReactNode; fallback?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { console.warn("Mascot hidden:", error); }
  render() { return this.state.failed ? this.props.fallback ?? null : this.props.children; }
}

/** The header mascot rests in the logo's pose: the same one as the still mark and favicon. */
export const LOGO_POSE = { rotation: [-35, 30, -20] as [number, number, number] };

/**
 * The header mascot never leaves the logo's pose: it holds it, then keeps looking around from it,
 * turning a little to a new spot every few seconds. (Letting go of the pose sent it face-on.)
 */
function useLogoPose(on: boolean) {
  const [rotation, setRotation] = useState(LOGO_POSE.rotation);
  useEffect(() => {
    if (!on || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let from = LOGO_POSE.rotation, frame = 0, timer: ReturnType<typeof setTimeout>;
    const look = () => {
      const home = Math.random() < 0.3;
      const [x, y, z] = LOGO_POSE.rotation;
      const to: [number, number, number] = home ? [x, y, z] : [x + (Math.random() * 22 - 8), y + (Math.random() * 46 - 28), z + (Math.random() * 14 - 5)];
      const start = performance.now(), a = from;
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / 750), e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        from = [a[0] + (to[0] - a[0]) * e, a[1] + (to[1] - a[1]) * e, a[2] + (to[2] - a[2]) * e];
        setRotation(from);
        if (t < 1) frame = requestAnimationFrame(step); else timer = setTimeout(look, 1800 + Math.random() * 2600);
      };
      frame = requestAnimationFrame(step);
    };
    timer = setTimeout(look, 2200);
    return () => { clearTimeout(timer); cancelAnimationFrame(frame); };
  }, [on]);
  return on ? { rotation } : undefined;
}

/** While the renderer loads: a small brand dot in the middle, which the mascot then pops out of. */
function Dot({ size, tone }: { size: number; tone: MascotTone }) {
  const d = Math.max(6, Math.round(size * 0.2));
  return <span className="flex h-full w-full items-center justify-center"><span className={cn("mascot-dot rounded-full", tone === "brand" ? "bg-brand" : tone === "ink" ? "bg-[#151515]" : "bg-[#8f948f]")} style={{ width: d, height: d }} /></span>;
}

/** `fallback` replaces the dot while the renderer loads and if it fails: the header passes the still logo. */
type Props = { state?: MascotMood; size?: number; followPointer?: boolean; className?: string; fallback?: ReactNode; startPose?: boolean; tone?: MascotTone; dot?: MascotDot };

export const Mascot = forwardRef<AvatarHandle, Props>(function Mascot({ state = "idle", size = 64, followPointer, className, fallback, startPose = false, tone = "brand", dot = "green" }, ref) {
  const pose = useLogoPose(startPose);
  const Avatar = avatarFor(tone, dot);
  return (
    <span className={cn("inline-flex shrink-0", className)} style={{ width: size, height: size }}>
      <Quiet fallback={fallback ?? null}>
        <Suspense fallback={fallback ?? <Dot size={size} tone={tone} />}>
          <span className={cn("inline-flex", fallback === undefined && "mascot-pop")}>
          <span style={size < FULL ? { display: "inline-flex", width: FULL, height: FULL, flexShrink: 0, transform: `scale(${size / FULL})`, transformOrigin: "top left" } : { display: "inline-flex" }}>
            <Avatar ref={ref} state={state} size={Math.max(size, FULL)} followPointer={followPointer} pose={pose} ariaLabel="OpenSES mascot" />
          </span>
          </span>
        </Suspense>
      </Quiet>
    </span>
  );
});
