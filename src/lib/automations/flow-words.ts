// What a device does or should do, as a person would say it: "Entrance Door opens", "Hall Sensor detects motion", "Washer power
// is below 5 W", "Turn on Kitchen Lights". The cards, the flows' list, voice and the runs all say it with this. It goes by what
// a value is and can say (Tiberius's own words, which every integration turns its maker's into), never by a maker's name for it
import { compare, isSum, partName, valueText, type DeviceValue, type Part } from "./flow-types";
import { saysOf } from "./meanings";

export interface Spoken { name: string; kind?: string; values: DeviceValue[] }   // a device
// is: how it is now (a check); when: the moment it becomes so; was: that moment, afterwards
export type Tense = "is" | "when" | "was";

// The words that have a verb of their own. Any other word is said as it is: "Robot is docked"
interface Word { is: string; not: string; when: string; was: string }
const WORDS: Record<string, Word> = {
  open: { is: "is open", not: "isn't open", when: "opens", was: "opened" }, closed: { is: "is closed", not: "isn't closed", when: "closes", was: "closed" },
  on: { is: "is on", not: "isn't on", when: "turns on", was: "turned on" }, off: { is: "is off", not: "isn't off", when: "turns off", was: "turned off" },
  online: { is: "is online", not: "isn't online", when: "comes online", was: "came online" }, offline: { is: "is offline", not: "isn't offline", when: "goes offline", was: "went offline" },
  connected: { is: "is connected", not: "isn't connected", when: "connects", was: "connected" }, "not connected": { is: "isn't connected", not: "is connected", when: "disconnects", was: "disconnected" },
  playing: { is: "is playing", not: "isn't playing", when: "starts playing", was: "started playing" }, "not playing": { is: "isn't playing", not: "is playing", when: "stops playing", was: "stopped playing" },
  pressed: { is: "is pressed", not: "isn't pressed", when: "is pressed", was: "was pressed" }, "not pressed": { is: "isn't pressed", not: "is pressed", when: "is released", was: "was released" },
};
const DETECTS: Record<string, Word> = {
  detected: { is: "detects", not: "detects no", when: "detects", was: "detected" }, clear: { is: "detects no", not: "detects", when: "no longer detects", was: "no longer detected" },
};
const many = (verb: string) => verb.replace(/^is\b/, "are").replace(/^isn't/, "aren't").replace(/^(detect|turn|change|go|come|become)(e?)s\b/, "$1");
// "Kitchen Lights turn on": a lamp's name is often of several
const several = (d: Spoken, v: DeviceValue) => d.kind === "light" && !!v.power && /[^su'’]s$/.test(subject(d, v, true));

// "Temperature" → "temperature" within a sentence; a name or an abbreviation stays: "Wi-Fi signal", "CO₂", "Garden Pump"
export function within(label: string): string {
  const [first, ...rest] = label.split(" ");
  return /^\p{Lu}[\p{Ll}/-]*$/u.test(first) && !rest.some(w => /^\p{Lu}|\d/u.test(w)) ? label[0].toLowerCase() + label.slice(1) : label;
}
const startsBig = (s: string) => s[0].toUpperCase() + s.slice(1);

// What a value is called in words: what it was judged to mean is plainer than a maker's name, unless the device has two of it
const calledOf = (d: Spoken, v: DeviceValue) => v.same && !v.same.key.startsWith("says:") && !d.values.some(o => o.key !== v.key && o.same?.key === v.same!.key) ? v.same.label : v.label;

// A device and one of its values: "Washer power", or the device alone where the value is what it is about
function subject(d: Spoken, v: DeviceValue, alone: boolean): string {
  if (v.power) { const part = partName({ name: d.name, kind: "other", values: d.values }, v.key); return part === d.name || part === v.label ? part : joined(d.name, v.label); }
  return alone || v.kind === "online" ? d.name : joined(d.name, calledOf(d, v));
}
function joined(name: string, label: string): string {
  const n = name.toLowerCase(), l = label.toLowerCase();
  return n === l || n.endsWith(` ${l}`) ? name : l.startsWith(`${n} `) ? label : label.split(" ").length > 2 ? `${name}: ${within(label)}` : `${name} ${within(label)}`;
}
export const valueName = (d: Spoken, v: DeviceValue) => v.kind === "online" ? d.name : subject(d, v, false);

// The word wanted, as the value says it: a flow from before may have "on" for Open
const wordOf = (v: DeviceValue, wanted: string) => v.kind === "text" ? v.options?.find(o => compare({ ...v, value: o.value }, "is", wanted))?.value ?? wanted : valueText(v, wanted);
// Yes of what? Without its name such a word says nothing
const bare = (word: string) => ["yes", "no", "up", "down"].includes(word.toLowerCase());

interface Says { op: string; wanted: string; tense: Tense; by?: number; given?: boolean }   // given: wanted is already in words, taken from elsewhere
function predicate(v: DeviceValue, called: string, { op, wanted, tense, by, given }: Says, plural = false): string {
  const to = (verb: string) => plural ? many(verb) : verb, number = op === "above" || op === "below";
  if (op === "changes") return `${tense === "was" ? "changed" : "changes"}${by ? ` by ${by}${v.unit ? ` ${v.unit}` : ""} or more` : tense === "was" && wanted ? ` to ${wanted}` : ""}`;
  if (number) return `${tense === "was" ? "went" : tense === "when" ? "goes" : to("is")} ${op} ${wanted || "…"}${!given && wanted && v.unit ? ` ${v.unit}` : ""}`;
  if (op === "contains") return `contains ${wanted || "…"}`;
  const word = given ? wanted : wanted ? wordOf(v, wanted) : "…", not = op === "is_not", what = given ? undefined : DETECTS[word.toLowerCase()], own = given ? undefined : WORDS[word.toLowerCase()];
  if (what && v.kind === "text") return `${to(not ? tense === "is" ? what.not : tense === "when" ? "no longer detects" : "no longer detected" : what[tense])} ${within(called)}`;
  if (own) return not ? tense === "is" ? to(own.not) : `${tense === "was" ? "was" : to("is")} no longer ${word.toLowerCase()}` : to(own[tense]);
  return `${tense === "is" ? to(not ? "isn't" : "is") : not ? `${tense === "was" ? "was" : to("is")} no longer` : tense === "when" ? plural ? "become" : "becomes" : "became"} ${v.kind === "text" && v.options ? within(word) : word}`;
}

// Whether its words are enough without the value's name: what the device is mostly about, or the only such thing a sensor has
function alone(d: Spoken, v: DeviceValue, { op, wanted, given }: Says): boolean {
  if (v.kind !== "text" || op === "contains") return false;
  const word = given || !wanted ? "" : wordOf(v, wanted).toLowerCase(), says = saysOf(v)?.key;
  if (DETECTS[word]) return true;   // what, comes after the verb
  if (bare(word) || (v.options?.some(o => bare(o.value)) && !word)) return false;
  return (!!v.main || (!!says && d.kind === "sensor")) && !(says && d.values.some(o => o.key !== v.key && saysOf(o)?.key === says));
}

// "Entrance Door is open", "Hall Sensor detects motion", "Washer power goes below 5 W"
export function stateText(d: Spoken, v: DeviceValue, says: Says): string {
  const words = v.options?.map(o => o.value.toLowerCase()) ?? [], changes = says.op === "changes" && says.tense !== "was" && alone(d, v, says);
  if (changes && words.includes("open") && words.includes("closed")) return `${d.name} opens or closes`;
  if (says.op === "changes" && v.kind === "text" && words.includes("detected")) return `${joined(d.name, calledOf(d, v))} ${predicate(v, "", says)}`;
  const verb = says.op === "changes" && says.tense !== "was" && v.kind === "switch" ? "turns on or off" : predicate(v, calledOf(d, v), says);
  return `${subject(d, v, alone(d, v, says))} ${several(d, v) ? many(verb) : verb}`;
}

// What else a card looks at in its group: a value as one of its devices has it, and its condition
export interface Look { v: DeviceValue; op: string; wanted: string }
export function looksOf(parts: Part[], valueOf: (x: Part) => DeviceValue | undefined): Look[] {
  const found = new Map<number, Look>();
  for (const x of parts) if (x.also !== undefined && !found.has(x.also)) { const v = valueOf(x); if (v) found.set(x.also, { v, op: String(x.op), wanted: x.op === "changes" ? "" : String(x.value ?? "") }); }
  return [...found.values()];
}

// The same of several: "Any of Doors opens", "All of Doors are closed", "The average temperature of Rooms is above 21 °C". also: "Any
// of Alarm sensors opens, turns on or detects motion"
export function groupText(who: string, v: DeviceValue | undefined, says: Says & { match: string; least?: number; also?: Look[] }): string {
  const any: DeviceValue = v ?? { key: "", label: "", kind: "text", value: null }, called = v ? calledOf({ name: who, values: [] }, v) : "";
  if (isSum(says.match)) return `The ${says.match}${called ? ` ${within(called)}` : ""} of ${who} ${predicate(any, called, says)}`;
  const how = says.match === "least" ? `At least ${says.least ?? "…"}` : startsBig(says.match), plural = says.match === "all" || says.match === "least";
  // Together they are so or not; one by one they become so
  const tense = says.tense === "when" && says.match !== "any" ? "is" : says.tense, all = tense === "was" && says.match !== "any" ? "is" : tense;
  if (!says.also?.length) return `${how} of ${who}${any.kind === "number" && called ? `: ${within(called)}` : ""} ${predicate(any, called, { ...says, tense: all }, plural && any.kind !== "number")}`;
  // A number, and what only changes, are said with their name: nothing else tells which they are
  const one = (x: DeviceValue, s: Says) => {
    const name = calledOf({ name: who, values: [] }, x), number = x.kind === "number", named = number || s.op === "changes";
    return `${named && name ? `${within(name)} ` : ""}${predicate(x, name, s, plural && !named)}`;
  };
  const said = [...new Set([one(any, { ...says, tense: all }), ...says.also.map(l => one(l.v, { op: l.op, wanted: l.wanted, tense: all }))])];
  return `${how} of ${who} ${new Intl.ListFormat("en-GB", { type: says.match === "all" ? "conjunction" : "disjunction" }).format(said)}`;
}

// What is done: "Turn on Kitchen Lights", "Press Dim 20 on Remote", "Set Heater mode to Cool"; done: afterwards
export interface Does { to?: string; on?: boolean | "toggle"; by?: number; back?: boolean; done?: boolean }
export function actionText(d: Spoken, v: DeviceValue, { to, on, by, back, done }: Does): string {
  const long = !v.power && v.label.split(" ").length > 2, name = long ? within(v.label) : v.power ? subject(d, v, true) : joined(d.name, v.label), at = long ? ` on ${d.name}` : "";
  if (v.kind === "button") return d.kind === "cover" && /^(open|close|stop)$/i.test(v.label) ? `${done ? `${v.label.replace(/p$/i, "pp").replace(/e$/i, "")}ed` : v.label} ${d.name}` : `${done ? "Pressed" : "Press"} ${v.label} on ${d.name}`;
  if (back) return `Put ${name}${at} back as it was`;
  if (by) return `${by > 0 ? done ? "Raised" : "Raise" : done ? "Lowered" : "Lower"} ${name}${at} by ${Math.abs(by)}${v.unit ? ` ${v.unit}` : ""}`;
  if (v.kind === "switch" && on !== undefined) return `${done ? "Turned" : "Turn"} ${on === "toggle" ? `${name}${at} on or off` : `${on ? "on" : "off"} ${name}${at}`}`;
  if (v.speakers) return `Set the speakers of ${d.name} to ${to || "…"}`;
  return `Set ${name} to ${to || "…"}${at}`;
}
