import { inspect } from "util";
import { shared } from "@/lib/shared";

// The last lines of Tiberius's own log, as docker logs has them: an administrator's AI reads them to find out what is wrong
const LINES = 1000, LONG = 2000;
const kept = shared("server log", () => ({ on: false, lines: [] as { at: Date; level: string; text: string }[] }));

export function keepLog() {
  if (kept.on) return;
  kept.on = true;
  for (const level of ["log", "warn", "error"] as const) {
    const write = console[level].bind(console);
    console[level] = (...said: unknown[]) => {
      write(...said);
      kept.lines.push({ at: new Date(), level, text: said.map(s => typeof s === "string" ? s : inspect(s, { depth: 2 })).join(" ").slice(0, LONG) });
      if (kept.lines.length > LINES) kept.lines.splice(0, kept.lines.length - LINES);
    };
  }
}

// Newest last. find: only the lines with these words
export function logLines(find?: string | null, most = 300) {
  const words = find?.trim().toLowerCase();
  return kept.lines.filter(l => !words || l.text.toLowerCase().includes(words)).slice(-most);
}
