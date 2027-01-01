import { shared } from "@/lib/shared";
import type { DeviceValue } from "./flow-types";

// What values of devices mean the same, whatever their makers call them ("Window", "Door/window", or a name nobody has thought of
// yet): never by a list of names. What a value can say tells it where its words do (Open, Closed); where they don't (Detected,
// Clear), a connected AI judges the names it hasn't seen, once (meanings-ai.ts), and that is kept in the database. No Node imports

// Words that only answer yes or no: of what, they don't say
const VAGUE = [["On", "Off"], ["Detected", "Clear"], ["Connected", "Not connected"], ["Yes", "No"], ["Online", "Offline"], ["Pressed", "Not pressed"], ["Attached", "Not attached"], ["Playing", "Not playing"], ["Up", "Down"]];
// Two words that go together: with one of them known, both are offered. Longer lists come with the reading (`words`)
export const PAIRS = [["Open", "Closed"], ...VAGUE];

type Named = Pick<DeviceValue, "kind" | "label">;
type About = Named & Pick<DeviceValue, "options" | "same">;
export interface Same { key: string; label: string; names: string[] }

export const nameOf = (v: Named) => `${v.kind}:${v.label}`;
const LIKE = "like:";
export const likeOf = (name: string) => `${LIKE}${name}`;

// By what it can say. Up to three words: two and one of its own beside them ("Error"); a blind has more
export function saysOf(v: Pick<DeviceValue, "kind" | "options">): { key: string; label: string } | null {
  const words = v.options?.map(o => o.value) ?? [];
  if (v.kind !== "text" || words.length < 2 || words.length > 3) return null;
  const pair = PAIRS.find(p => p.every(w => words.includes(w))) ?? (words.length === 2 ? [...words].sort() : null);
  return !pair || VAGUE.includes(pair) ? null : { key: `says:${[...pair].sort().join("/")}`, label: `${pair[0]} or ${pair[1].toLowerCase()}` };
}

// What was judged, by name in small letters. The pages have none of it: there it comes with the values (`same`)
const known = shared("what values mean", () => ({ by: new Map<string, Same>() }));
export const judged = (v: Named): Same | undefined => known.by.get(nameOf(v).toLowerCase());
export function setJudged(rows: { name: string; same: string; label: string }[]) {
  const names = new Map<string, string[]>();
  for (const r of rows) names.set(r.same, [...names.get(r.same) ?? [], r.name]);
  known.by = new Map(rows.map(r => [r.name.toLowerCase(), { key: r.same, label: r.label, names: names.get(r.same)! }]));
}

// What a value is about, the same for all that mean the same
export const meaningOf = (v: About): { key: string; label: string } => v.same ?? saysOf(v) ?? { key: likeOf(nameOf(v)), label: v.label };
// about: such a meaning, also as it was called before more names were known to mean it
export const means = (v: About, about: string) => meaningOf(v).key === about || (about.startsWith(LIKE) && (nameOf(v) === about.slice(LIKE.length) || (!!v.same && v.same.names.some(n => likeOf(n) === about))));
