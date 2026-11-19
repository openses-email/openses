/**
 * Splits a plain-text message into what the sender wrote and the earlier mail quoted below it,
 * so a conversation shows each message once. The dashboard has the same function in
 * apps/web/src/lib/quoted.ts; keep the two alike.
 */
export function splitQuoted(text: string): { body: string; quoted: string } {
  const lines = text.split(/\r?\n/);
  const cut = quoteStart(lines);
  if (cut <= 0) return { body: text, quoted: "" };
  const body = lines.slice(0, cut).join("\n").trimEnd();
  // A message that is nothing but a quote (a bare forward) is shown as it is.
  if (!body.trim()) return { body: text, quoted: "" };
  return { body, quoted: lines.slice(cut).join("\n").trim() };
}

const isQuote = (line: string) => line.trimStart().startsWith(">");

function quoteStart(lines: string[]): number {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    // "On Tue, Nov 10, 2026 at 3:10 PM Ada <ada@example.com> wrote:", which clients wrap over up to three lines.
    if (/^On\b/.test(line)) {
      for (let n = 1; n <= 3; n++) if (/^On\b.{8,}\bwrote:$/.test(lines.slice(i, i + n).join(" ").trim())) return i;
    }
    if (/^-{2,}\s*(Original|Forwarded) Message\s*-{2,}$/i.test(line)) return i;
    // Outlook: a "From:" header block repeated above the earlier message.
    if (/^From:\s/.test(line) && lines.slice(i + 1, i + 4).some((l) => /^(Sent|Date):\s/.test(l.trim()))) return i;
    // Any other client or language: a block of ">" lines that runs to the end, with its "… wrote:" line.
    if (isQuote(line) && lines.slice(i).every((l) => !l.trim() || isQuote(l))) {
      let start = i;
      while (start > 0 && !lines[start - 1]!.trim()) start--;
      return start > 0 && lines[start - 1]!.trim().endsWith(":") ? start - 1 : i;
    }
  }
  return -1;
}
