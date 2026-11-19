/**
 * DNS lookups over HTTPS, so they work from Lambda and from a laptop alike and a cached
 * resolver on the user's machine never hides a missing record.
 */
const RESOLVER = "https://cloudflare-dns.com/dns-query";

type RecordType = "TXT" | "MX" | "CNAME";

interface DohAnswer {
  name: string;
  type: number;
  data: string;
}

export async function resolve(name: string, type: RecordType): Promise<string[]> {
  const url = `${RESOLVER}?name=${encodeURIComponent(name)}&type=${type}`;
  const res = await fetch(url, { headers: { accept: "application/dns-json" } });
  if (!res.ok) throw new Error(`DNS lookup failed: ${res.status}`);
  const body = (await res.json()) as { Answer?: DohAnswer[] };
  return (body.Answer ?? []).map((a) => a.data);
}

/** TXT answers come quoted and possibly split into 255-byte strings; join them back. */
export async function resolveTxt(name: string): Promise<string[]> {
  const answers = await resolve(name, "TXT");
  return answers.map((a) => a.replace(/"\s*"/g, "").replace(/^"|"$/g, ""));
}

/** MX answers come as `priority host.`; return lowercase hosts without the trailing dot. */
export async function resolveMx(name: string): Promise<string[]> {
  const answers = await resolve(name, "MX");
  return answers.map((a) => a.split(/\s+/).pop()!.replace(/\.$/, "").toLowerCase());
}

/** Compares two record values ignoring whitespace, case and a trailing dot, as DNS providers normalise them. */
export function sameValue(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase().replace(/\.$/, "");
  return norm(a) === norm(b);
}
