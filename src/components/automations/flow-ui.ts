// The flow editor's words: what the editor gets from the server, and each card as one sentence
import {
  Activity, Bell, BotMessageSquare, Dices, Equal, Mail, Speech, WandSparkles, Boxes, CalendarDays, CirclePower, Clock, Cpu, Gauge, Globe, Group, Hand, Layers, Hourglass, House, Link2, MailOpen, MapPin, Merge, MessageSquareText, OctagonX, Palette, Play, Power, Repeat, Repeat2, Send, Sparkles, Split, Sun, SunMoon, Timer,
  ToggleRight, TriangleAlert, UserRound, Variable,
} from "lucide-react";
import { ANY_AI } from "@/lib/integrations/types";
import { formatCalendarDate, formatTimeOfDay, type DateTimePrefs } from "@/lib/datetime";
import { MONTH_NAMES, type Calendar } from "@/lib/automations/calendar";
import { expandedCard } from "@/lib/automations/device-groups";
import { DAY_NAMES, PARAMS, isSum, newKey, numberOf, partName, spanText, toText, valueText, type CardKind, type CardType, type Catalog, type DeviceValue, type FlowCard, type Other, type Part } from "@/lib/automations/flow-types";

export const KIND_STYLE: Record<CardKind, { title: string; badge: string; tint: string; ring: string; dot: string }> = {
  when: { title: "When", badge: "bg-amber-500 text-white", tint: "bg-amber-500/15 text-amber-700 dark:text-amber-400", ring: "border-amber-500/60", dot: "!bg-amber-500" },
  and: { title: "And", badge: "bg-sky-600 text-white", tint: "bg-sky-600/15 text-sky-700 dark:text-sky-400", ring: "border-sky-600/60", dot: "!bg-sky-600" },
  then: { title: "Then", badge: "bg-emerald-600 text-white", tint: "bg-emerald-600/15 text-emerald-700 dark:text-emerald-400", ring: "border-emerald-600/60", dot: "!bg-emerald-600" },
};

// The frames around what runs at the same time, one after the other. None of the colours a card or a wire has
export const TASK_STYLE = [
  "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300", "border-cyan-500/40 bg-cyan-500/10 text-cyan-800 dark:text-cyan-300",
  "border-pink-500/40 bg-pink-500/10 text-pink-700 dark:text-pink-300", "border-slate-500/40 bg-slate-500/10 text-slate-700 dark:text-slate-300",
];

export const CARD_ICONS: Record<CardType, React.ElementType> = {
  device_changes: Activity, group_changes: Layers, time: Clock, interval: Repeat, sun: Sun, person_moves: MapPin, variable_changes: Variable, manual: Hand, flow_fails: TriangleAlert, starts: CirclePower, webhook: Link2, mqtt_message: MailOpen,
  device_is: Cpu, group_is: Boxes, choose: Split, time_between: Clock, days: CalendarDays, sun_is: SunMoon, person_is: UserRound, variable_is: Variable, limit: Gauge, answer_is: Equal, chance: Dices, ai_is: BotMessageSquare,
  device_set: ToggleRight, area_power: House, group_set: Group, scene: Palette, delay: Timer, wait_until: Hourglass, repeat: Repeat2, join: Merge, variable_set: Variable,
  flow_run: Play, flow_stop: OctagonX, flow_enable: Power, notify: Bell, ai_notify: Sparkles, ai_do: WandSparkles, say: Speech, email: Mail, sms: MessageSquareText, web_request: Globe, mqtt_send: Send,
};

// A new card's settings: filled in where there is an obvious choice
export function defaultParams(type: CardType): Record<string, unknown> {
  switch (type) {
    case "time": return { at: 7 * 60, days: [] };
    case "interval": return { minutes: 15 };
    case "sun": return { event: "sunset", offset: 0 };
    case "time_between": return { from: 22 * 60, to: 7 * 60 };
    case "days": return { days: [0, 1, 2, 3, 4] };
    case "sun_is": return { is: "down" };
    case "person_moves": return { person: 0, event: "arrives" };
    case "person_is": return { person: 0, is: "in" };
    case "variable_changes": return { op: "becomes", value: "on" };
    case "variable_is": return { op: "is", value: "on" };
    case "flow_fails": case "flow_stop": return { flow: 0 };
    case "webhook": return { key: newKey() };
    case "choose": return { cases: [] };
    case "limit": return { times: 1, seconds: 3600 };
    case "delay": return { seconds: 60, again: "restart" };
    case "wait_until": return WAIT_FOR.device;
    case "repeat": return { times: 3 };
    case "variable_set": return { how: "set", value: "on" };
    case "web_request": return { method: "POST", url: "", body: "" };
    case "sms": return { to: [], message: "" };
    case "flow_enable": return { flow: 0, enabled: false };
    case "mqtt_send": return { payload: "" };
    case "notify": return { title: "", message: "" };
    case "ai_notify": return { title: "", instructions: "", ai: 0 };
    case "ai_do": return { instructions: "", ai: 0 };
    case "ai_is": return { question: "", ai: 0 };
    case "answer_is": return { op: "is", value: "" };
    case "chance": return { percent: 50 };
    case "say": return { speakers: [], message: "" };
    case "email": return { to: [], subject: "", message: "" };
    case "area_power": return { area: 0, what: "lights", on: false };
    case "group_set": return {};
    case "device_changes": return { op: "becomes" };
    case "device_is": return { op: "is", value: "" };
    case "group_changes": case "group_is": return { match: "any" };
    default: return {};
  }
}

// What "Wait until" can wait for, each with its first settings
export const WAIT_FOR = {
  device: { what: "device", op: "is", value: "", again: "restart" },
  group: { what: "group", match: "all", again: "restart" },
  variable: { what: "variable", op: "is", value: "on", again: "restart" },
  time: { what: "time", at: 7 * 60, again: "restart" },
  sun: { what: "sun", event: "sunset", offset: 0, again: "restart" },
  person: { what: "person", person: 0, is: "in", again: "restart" },
} as const;

// What "Control a device" can set: controls, not readings
export const canSet = (v: DeviceValue) => v.kind !== "text" && v.kind !== "online" && !(v.kind === "number" && v.scale === undefined);

// Ready to run: its settings, and the value they need (stored flows are read without this check, so an older unfinished
// card stays on its canvas). With the catalog known, a value to set must be in the control's range
export function isComplete(card: Pick<FlowCard, "type" | "params">, catalog: Catalog | null): boolean {
  if (!PARAMS[card.type].safeParse(card.params).success) return false;
  if (catalog && card.params.group !== undefined && !catalog.groups.some(g => g.id === card.params.group)) return false;
  const c = expandedCard(card, catalog);
  const p = c.params;
  if (c.type === "answer_is") return p.op !== "above" && p.op !== "below" || numberOf(p.value) !== null;
  const compared = (x: { op?: unknown; value?: unknown; other?: unknown }) => x.op === "changes" || !!x.other || (x.op === "above" || x.op === "below" ? numberOf(x.value) !== null : !!String(x.value ?? "").trim());
  if (c.type === "choose") return (p.cases as { op: string; value: string }[]).every(compared);
  if (p.op) return compared(p);
  if (c.type === "device_set") {
    const v = catalog?.devices.find(d => d.ref === p.device)?.values.find(x => x.key === p.key);
    if (!v || v.kind === "button" || p.other || p.by || p.back) return true;
    if (v.kind === "number") return typeof p.value === "number" && p.value >= (v.min ?? -Infinity) && p.value <= (v.max ?? Infinity);
    return p.value !== undefined;
  }
  if (c.type === "group_set" && p.do === "set") return p.value !== undefined || !!p.other || !!p.by || !!catalog?.devices.find(d => d.ref === (p.parts as Part[] | undefined)?.[0]?.device)?.values.some(v => v.key === (p.parts as Part[])[0].key && v.kind === "button");
  return true;
}

const days = (list: unknown) => {
  const d = (list as number[] | undefined) ?? [];
  if (!d.length || d.length === 7) return "every day";
  if (d.length === 5 && [0, 1, 2, 3, 4].every(x => d.includes(x))) return "on weekdays";
  if (d.length === 2 && d.includes(5) && d.includes(6)) return "at weekends";
  return `on ${[...d].sort().map(x => DAY_NAMES[x]).join(", ")}`;
};

// Which days: "on Mon, on the 1st or last, in Jan, Dec, in odd weeks"
function when(c: Calendar, prefs: DateTimePrefs): string {
  if (c.on !== undefined) { const [y, m, d] = c.on.split("-").map(Number); return c.on ? `on ${formatCalendarDate({ y, m, d }, prefs)}` : "on …"; }
  const nth = (d: number) => !d ? "last" : `${d}${d % 100 > 10 && d % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][d % 10] ?? "th"}`, dates = [...c.dates ?? []].sort((a, b) => (a || 32) - (b || 32));
  const more = [dates.length && `on the ${dates.map(nth).join(" or ")}`, c.months?.length && `in ${[...c.months].sort((a, b) => a - b).map(m => MONTH_NAMES[m - 1].slice(0, 3)).join(", ")}`, c.weeks && `in ${c.weeks} weeks`].filter(Boolean) as string[], named = days(c.days);
  return (named === "every day" && dates.length ? more : [named, ...more]).join(", ");
}

// A long text on a card: its start, so the card stays a card
const short = (text: string) => text.length > 90 ? `${text.slice(0, 89).trimEnd()}…` : text;

// The value taken from elsewhere, in words: "Hall: Temperature + 2"
function otherText(c: Catalog | null, o: Other): string {
  const d = c?.devices.find(x => x.ref === o.device), what = o.answer ? "the answer" : o.variable ? o.variable : d ? `${d.name}: ${d.values.find(v => v.key === o.key)?.label ?? o.key}` : c ? "a removed device" : "…";
  return `${what}${o.plus ? ` ${o.plus < 0 ? "−" : "+"} ${Math.abs(o.plus)}` : ""}`;
}

// The devices of a group in words: its name, else the first of them
function partsText(c: Catalog | null, name: unknown, parts: Part[]): string {
  const names = [...new Set(parts.map(x => { const d = c?.devices.find(y => y.ref === x.device); return d ? partName(d, x.key) : c ? "a removed device" : "…"; }))], n = names.length;
  return name ? `${name} (${n} device${n === 1 ? "" : "s"})` : `${names.slice(0, 3).join(", ")}${n > 3 ? ` and ${n - 3} more` : ""}`;
}

const OP_WORDS: Record<string, string> = { becomes: "becomes", changes: "changes", above: "is above", below: "is below", is: "is", is_not: "is not", contains: "contains" };

// The card as a sentence ("Hall light: Power becomes on"); unfinished settings show what is missing
export function describe(card: Pick<FlowCard, "type" | "params">, catalog: Catalog | null, prefs: DateTimePrefs): string {
  const c = expandedCard(card, catalog), p = c.params as Record<string, unknown>;
  const device = catalog?.devices.find(d => d.ref === p.device);
  const value = device?.values.find(v => v.key === p.key);
  const READING = "Reading…";   // the names come a moment after the page
  const deviceText = () => {
    if (!p.device) return "Choose a device";
    if (!catalog) return READING;
    if (!device && catalog.unread.includes(Number(String(p.device).split(":")[0]))) return "Its integration isn't answering now";
    if (!device) return "A removed device";
    if (!p.key) return `${device.name}: choose what`;
    return { name: device.name, label: value?.label ?? String(p.key) };
  };
  const compares = (label: string) => {
    const op = String(p.op), number = op === "above" || op === "below";
    const wanted = p.other ? otherText(catalog, p.other as Other) : op === "changes" ? p.by ? `by ${p.by} or more` : "" : value && !number ? valueText(value, p.value) || "…" : String(p.value || "…");
    return `${label} ${number && c.type.endsWith("_changes") ? `goes ${op}` : OP_WORDS[op] ?? op}${wanted ? ` ${wanted}` : ""}${(number || p.by) && !p.other && value?.unit ? ` ${value.unit}` : ""}${p.stays || p.been ? ` for ${spanText(Number(p.stays ?? p.been))}` : ""}`;
  };
  const sun = () => {
    const o = Number(p.offset ?? 0);
    return `${o ? `${Math.abs(o)} min ${o < 0 ? "before" : "after"} ` : ""}${p.event}${catalog && !catalog.home ? " (set Home in Zones)" : ""}`;
  };
  const variable = (then: (name: string) => string) => p.name ? then(String(p.name)) : "Choose a variable";
  const named = (what: "area" | "scene" | "flow", id: unknown) => !id ? `Choose ${what === "area" ? "an" : "a"} ${what}` : catalog ? `A removed ${what}` : READING;
  switch (c.type) {
    case "device_changes": case "device_is": {
      const t = deviceText();
      if (typeof t === "string") return t;
      return compares(`${t.name}: ${t.label}`);
    }
    case "device_set": {
      const t = deviceText();
      if (typeof t === "string") return t;
      if (value?.kind === "button") return `${t.name}: press ${t.label}`;
      if (p.back) return `${t.name}: put ${t.label} back as it was`;
      if (p.by) return `${t.name}: ${t.label} ${Number(p.by) > 0 ? "up" : "down"} by ${Math.abs(Number(p.by))}${value?.unit ? ` ${value.unit}` : ""}`;
      if (p.other) return `${t.name}: set ${t.label} to ${otherText(catalog, p.other as Other)}`;
      if (value?.kind === "switch") return `${t.name}: ${p.value === "toggle" ? "toggle" : `turn ${p.value ? "on" : "off"}`} ${t.label}`;
      return `${t.name}: set ${t.label} to ${value ? valueText(value, p.value) || "…" : String(p.value ?? "…")}`;
    }
    case "group_changes": case "group_is": {
      const parts = (p.parts as Part[] | undefined) ?? [], area = catalog?.areas.find(a => a.id === p.lights)?.name;
      if (p.gone) return "A removed group";
      if (p.group !== undefined) return READING;
      if (p.lights === undefined && !parts.length) return p.name ? `${p.name}: choose what` : "Choose a group";
      if (p.lights && !area) return named("area", p.lights);
      const who = p.lights === undefined ? partsText(catalog, p.name, parts) : area ? `The lights of ${area}` : "The lights of the home";
      const v = catalog?.devices.find(d => d.ref === parts[0]?.device)?.values.find(x => x.key === parts[0].key), number = p.op === "above" || p.op === "below", all = p.match === "all" || p.match === "least", starts = c.type === "group_changes" && p.match === "any";
      const verb = starts && !number ? (p.op === "is" ? "becomes" : "is no longer") : `${starts ? "goes" : all ? "are" : "is"}${p.op === "is" ? "" : p.op === "is_not" ? " not" : ` ${p.op}`}`;
      if (p.op === "changes") return `${who}: any changes`;
      const wanted = p.other ? otherText(catalog, p.other as Other) : v && !number ? valueText(v, p.value) || "…" : `${p.value || "…"}${number && v?.unit ? ` ${v.unit}` : ""}`;
      return `${who}: ${p.match === "least" ? `at least ${p.least ?? "…"}` : isSum(p.match) ? `the ${p.match}` : p.match} ${verb} ${wanted}${p.stays || p.been ? ` for ${spanText(Number(p.stays ?? p.been))}` : ""}`;
    }
    case "time": return `At ${formatTimeOfDay(Number(p.at ?? 0), prefs)} ${when(p, prefs)}`;
    case "interval": return `Every ${p.minutes ?? "…"} minute${p.minutes === 1 ? "" : "s"}`;
    case "sun": return `${p.offset ? "" : "At "}${sun()}`;
    case "variable_changes": case "variable_is": return variable(compares);
    case "flow_fails": return p.flow ? `${catalog?.flows.find(f => f.id === p.flow)?.name ?? named("flow", p.flow)} fails` : "Any other flow fails";
    case "starts": return "When Tiberius has started";
    case "webhook": return "When its web address is opened";
    case "choose": {
      if (p.name) return String(p.name);
      const t = deviceText();
      return typeof t === "string" ? t : `${t.name}: ${t.label}`;
    }
    case "limit": return `At most ${p.times ?? "…"} time${p.times === 1 ? "" : "s"} ${p.seconds === 0 ? "a day" : `in ${p.seconds ? spanText(Number(p.seconds)) : "…"}`}`;
    case "wait_until": {
      if (p.what === "variable") return variable(n => `Until ${compares(n)}`);
      if (p.what === "time") return `Until ${p.at === undefined ? "…" : formatTimeOfDay(Number(p.at), prefs)}`;
      if (p.what === "sun") return `Until ${sun()}`;
      const what = p.what === "group" ? describe({ type: "group_is", params: p }, catalog, prefs) : p.what === "person" ? describe({ type: "person_is", params: p }, catalog, prefs) : describe({ type: "device_is", params: p }, catalog, prefs);
      return /^(Choose|Reading|Its integration)/.test(what) ? what : `Until ${what.replace(/^(Anyone|Nobody|The)\b/, w => w.toLowerCase())}${p.what === "person" && p.stays ? ` for ${spanText(Number(p.stays))}` : ""}`;
    }
    case "repeat": return `${p.times ?? "…"} times`;
    case "join": return "Until every way here is done";
    case "variable_set": return variable(n => p.how === "toggle" ? `Turn ${n} on or off` : p.other ? `${n}: ${p.how === "add" ? "add" : "set to"} ${otherText(catalog, p.other as Other)}` : p.how === "add" ? `${n}: ${(numberOf(p.value) ?? 0) < 0 ? "take away" : "add"} ${String(p.value ?? "…").replace(/^-/, "") || "…"}` : `${n} is ${p.value || "…"}`);
    case "flow_stop": return p.flow ? `Stop ${catalog?.flows.find(f => f.id === p.flow)?.name ?? named("flow", p.flow)}` : "Stop this flow's other runs";
    case "sms": {
      const to = (p.to as string[] | undefined) ?? [];
      return to.length ? short(`Text ${to.map(x => x.startsWith("p:") ? catalog ? catalog.sms?.find(s => s.id === x)?.name ?? "someone removed" : READING : x).join(", ")}: ${p.message || "…"}`) : "Choose who gets it";
    }
    case "web_request": if (p.service) {
      const s = catalog?.services.find(x => x.id === p.service);
      return !catalog ? READING : !s ? "A removed service" : p.request ? `${s.name}: ${s.requests.find(r => r.id === p.request)?.name ?? "a removed request"}` : p.method ? short(`${s.name}: ${p.method} ${p.url || "/"}`) : "Choose the request";
    }
    return p.url ? short(`${p.method} ${String(p.url).replace(/^https?:\/\//i, "")}`) : "Write the address";
    case "manual": return "When Test or another flow starts it";
    case "time_between": return `Between ${formatTimeOfDay(Number(p.from ?? 0), prefs)} and ${formatTimeOfDay(Number(p.to ?? 0), prefs)}`;
    case "days": return `Today is ${when(p, prefs).replace(/^on /, "")}`;
    case "sun_is": return `The sun is ${p.is}`;
    case "person_moves": case "person_is": {
      if (!p.zone) return "Choose a zone";
      const zone = catalog?.zones.find(z => z.id === p.zone)?.name ?? (catalog ? "a removed zone" : READING);
      const who = catalog?.people.find(x => x.id === p.person)?.name ?? (!catalog ? READING : "A removed person");
      if (c.type === "person_moves") return `${p.person ? who : "Anyone"} ${p.event === "leaves" ? "leaves" : "arrives at"} ${zone}`;
      return p.person ? `${who} is ${p.is === "in" ? "at" : "not at"} ${zone}` : `${p.is === "in" ? "Anyone" : "Nobody"} is at ${zone}`;
    }
    case "area_power": {
      const only = p.only ? ", only those found" : "", turn = p.on === "toggle" ? "on or off" : p.on ? `on${p.level ? ` at ${p.level} %` : ""}` : "off";
      if (p.area === 0) return `Turn all the lights of the home ${turn}${only}`;
      const area = catalog?.areas.find(a => a.id === p.area);
      return area ? `${area.name}: turn ${p.what === "lights" ? "the lights" : p.what === "switches" ? "switches and plugs" : "everything"} ${turn}${only}` : named("area", p.area);
    }
    case "group_set": {
      const members = [...((p.devices as string[] | undefined) ?? []).map(device => ({ device, key: "" })), ...(p.parts as Part[] | undefined) ?? []];
      if (p.gone) return "A removed group";
      if (p.group !== undefined) return READING;
      if (!members.length) return p.name ? `${p.name}: choose what to do` : "Choose a group";
      const first = catalog?.devices.find(d => d.ref === members[0].device)?.values.find(v => v.key === members[0].key);
      const what = p.do === "set" ? (first?.kind === "button" ? `press ${first.label}` : p.by ? `${first?.label ?? "it"} ${Number(p.by) > 0 ? "up" : "down"} by ${Math.abs(Number(p.by))}${first?.unit ? ` ${first.unit}` : ""}` : `set ${first?.label ?? "it"} to ${p.other ? otherText(catalog, p.other as Other) : first ? valueText(first, p.value) || "…" : String(p.value ?? "…")}`)
        : p.do === "back" ? "put back as before" : p.do === "open" ? "open" : p.do === "close" ? "close" : p.do === "toggle" ? "turn on or off" : p.do === "on" ? `turn on${p.level ? ` at ${p.level} %` : ""}` : "turn off";
      return `${partsText(catalog, p.name, members)}: ${what}${p.only ? ", only those found" : ""}`;
    }
    case "scene": return catalog?.scenes.find(s => s.id === p.scene)?.name ?? named("scene", p.scene);
    case "delay": return p.seconds === undefined ? "Wait …" : p.upTo ? `Wait ${spanText(Number(p.seconds))} to ${spanText(Number(p.upTo))}` : `Wait ${spanText(Number(p.seconds))}`;
    case "flow_enable": {
      const name = !p.flow ? "This flow" : catalog?.flows.find(f => f.id === p.flow)?.name ?? named("flow", p.flow);
      return `${name}: turn ${p.enabled ? "on" : "off"}`;
    }
    case "flow_run": return catalog?.flows.find(f => f.id === p.flow)?.name ? `Start ${catalog.flows.find(f => f.id === p.flow)!.name}${p.wait ? " and wait for it" : ""}` : named("flow", p.flow);
    case "mqtt_message": case "mqtt_send": {
      if (!p.topic) return "Write the topic";
      const text = String(p.payload ?? "");
      return c.type === "mqtt_send" ? `Send ${text ? `“${text}”` : "an empty message"} to ${p.topic}` : `${text ? `“${text}”` : "Any message"} on ${p.topic}`;
    }
    case "notify": return p.message ? `To ${toText(catalog, p.to)}: ${short(String(p.message))}` : "Write the message";
    case "answer_is": return `${p.take || "The answer"} ${OP_WORDS[String(p.op)] ?? p.op} ${p.value || "…"}`;
    case "chance": return `${p.percent ?? "…"} times in a hundred`;
    case "ai_is": return p.question ? short(String(p.question)) : "Write the question";
    case "ai_do": return p.instructions ? short(String(p.instructions)) : "Say what it should do";
    case "say": {
      const on = ((p.speakers as string[] | undefined) ?? []).map(x => catalog?.speakers?.find(s => s.id === x)?.name ?? (catalog ? "a speaker that isn't there now" : "…"));
      return on.length ? short(`On ${on.join(", ")}: ${p.message || "…"}`) : "Choose the speakers";
    }
    case "email": return (p.to as string[] | undefined)?.length ? short(`To ${(p.to as string[]).join(", ")}: ${p.subject || "…"}`) : "Write who gets it";
    case "ai_notify": return p.instructions ? `To ${toText(catalog, p.to)}: ${short(String(p.instructions))}` : "Say what it should tell you";
  }
}

// What a card with an AI says without one
export const AI_NEEDED = `No AI is connected yet: add ${ANY_AI} in Integrations.`;

// What the chat on the Flows page and in a flow is for (read out by screen readers)
export const FLOW_HINT = "Say what the flow should do";

// What a card needs that isn't there yet
export function missing(type: CardType, c: Catalog | null): string | null {
  if (!c) return null;
  if (type.startsWith("ai_") && !c.ais.length) return "No AI is connected yet";
  if (type === "say" && !c.speakers?.length) return "None of your speakers can speak by itself";
  if (type === "email" && !c.email) return "No email server is set up yet";
  if (type === "sms" && !c.sms) return "Needs SMS.to, in Integrations";
  if (type.startsWith("mqtt_") && !c.brokers.length) return "Needs MQTT, in Integrations";
  if ((type === "sun" || type === "sun_is") && !c.home) return "Set Home in Location → Zones first";
  if (type.startsWith("person_") && !c.zones.length) return "Needs a zone, in Location → Zones";
  if (type === "scene" && !c.scenes.length) return "No scenes yet";
  return null;
}
