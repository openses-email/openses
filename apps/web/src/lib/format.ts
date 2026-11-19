const NOW = () => Date.now();

export const num = (n: number) => new Intl.NumberFormat("en-US").format(n);
export const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
export const pct = (n: number, digits = 1) => `${(n * 100).toFixed(digits)}%`;

export function relative(iso: string) {
  const diff = NOW() - new Date(iso).getTime();
  const future = diff < 0;
  const a = Math.abs(diff);
  const s = Math.round(a / 1000), m = Math.round(s / 60), h = Math.round(m / 60), d = Math.round(h / 24);
  const v = s < 45 ? "just now" : m < 60 ? `${m}m` : h < 24 ? `${h}h` : d < 14 ? `${d}d` : new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  if (v === "just now") return v;
  return future ? `in ${v}` : d < 14 ? `${v} ago` : v;
}

export function dateTime(iso: string) {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}
export function dateOnly(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
export function time(iso: string) {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}
export const initials = (name: string) => name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();
