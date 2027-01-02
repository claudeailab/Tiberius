// Shared by the server and the pages (no Node imports): a flow is cards on a canvas joined by wires.
// When cards start it, And cards check something (a Yes and a No output), Then cards do something and pass on when done.
import { PAIRS, judged, type Same } from "./meanings";
import { MAX_VALUE, optionLabel } from "@/lib/integrations/media";
import { VERBS } from "@/lib/integrations/rest-types";
import { SMS_LONGEST, smsTo } from "@/lib/integrations/sms-types";
import type { SpeakerSet } from "@/lib/integrations/types";
import type { DeviceGroup } from "./device-groups";
import { z } from "zod";
import { isNetworkClient, partsOf, powerSwitchesOf } from "@/lib/integrations/state";
import type { Device, DeviceKind } from "@/lib/integrations/types";

export type CardKind = "when" | "and" | "then";

// What each card does (its params are checked by its own schema below), in the order they are offered. words: it is found
// by these too, among them what Node-RED calls it
export const CARD_TYPES = {
  // When
  device_changes: { kind: "when", label: "A device changes", hint: "Turns on, crosses a number, goes offline", words: "sensor motion door button state trigger event stays for" },
  group_changes: { kind: "when", label: "A group changes", hint: "One of them changes, or the last one does", words: "several many any all every none last devices lights doors windows sensors speakers plugs" },
  time: { kind: "when", label: "At a time", hint: "Every day, or on chosen days", words: "clock schedule daily inject cron" },
  interval: { kind: "when", label: "Every few minutes", hint: "Repeats while the flow is on", words: "repeat inject cron hourly" },
  sun: { kind: "when", label: "Sunrise or sunset", hint: "Or some minutes before or after", words: "dawn dusk evening morning" },
  person_moves: { kind: "when", label: "Someone arrives or leaves", hint: "A phone enters or leaves a zone", words: "presence location home away zone" },
  variable_changes: { kind: "when", label: "A variable changes", hint: "A value your flows keep: Guest mode", words: "context mode helper change" },
  manual: { kind: "when", label: "This flow is started", hint: "By Test, voice or another flow", words: "test button link in" },
  flow_fails: { kind: "when", label: "A flow fails", hint: "A device didn't answer, for example", words: "catch error problem" },
  starts: { kind: "when", label: "Tiberius starts", hint: "After an update or a power cut", words: "boot restart once inject" },
  webhook: { kind: "when", label: "A web address is opened", hint: "For other systems and shortcuts", words: "webhook http in url api" },
  mqtt_message: { kind: "when", label: "An MQTT message arrives", hint: "On a topic of your broker", words: "mqtt in" },
  // And
  device_is: { kind: "and", label: "A device is", hint: "On, open, above or below a number", words: "sensor state switch current" },
  group_is: { kind: "and", label: "A group is", hint: "Any of them is on, all are closed", words: "several many any all every none devices lights doors windows speakers plugs left on open" },
  choose: { kind: "and", label: "Choose by value", hint: "A way of its own for each value", words: "switch case branch router otherwise" },
  time_between: { kind: "and", label: "The time is between", hint: "Two times of day (across midnight too)", words: "clock range night" },
  days: { kind: "and", label: "Today is", hint: "Days of the week, dates or months", words: "weekday weekend" },
  sun_is: { kind: "and", label: "The sun is", hint: "Up or down at Home's location", words: "dark light day night" },
  person_is: { kind: "and", label: "Someone is there", hint: "A person, anyone or nobody is in a zone", words: "presence location home away" },
  variable_is: { kind: "and", label: "A variable is", hint: "A value your flows keep: Guest mode", words: "context mode helper" },
  answer_is: { kind: "and", label: "The answer is", hint: "What a web request, message or AI brought", words: "payload body json response contains text http mqtt" },
  chance: { kind: "and", label: "By chance", hint: "Yes only so many times in a hundred", words: "random percent probability holiday away" },
  ai_is: { kind: "and", label: "AI answers yes or no", hint: "Any question, also about a camera's picture. Needs a connected AI", words: "claude chatgpt deepseek decide camera picture see question" },
  limit: { kind: "and", label: "Not too often", hint: "Only so many times an hour or a day", words: "limit rate once throttle delay filter rbe" },
  // Then
  device_set: { kind: "then", label: "Control a device", hint: "Turn on or off, set, choose, press", words: "light switch action call service" },
  group_set: { kind: "then", label: "Control a group", hint: "Your own group of devices, all at once", words: "several many all devices speakers lights plugs blinds curtains switches open close volume temperature" },
  area_power: { kind: "then", label: "Turn an area on or off", hint: "A room, or all the lights of the home", words: "room lights whole house everywhere" },
  scene: { kind: "then", label: "Set a scene", hint: "Every device in the scene at once", words: "" },
  delay: { kind: "then", label: "Wait", hint: "A set or a random time", words: "delay pause timer trigger random" },
  wait_until: { kind: "then", label: "Wait until", hint: "A door is closed, it is 07:00…", words: "wait for trigger timeout" },
  repeat: { kind: "then", label: "Repeat", hint: "What follows, several times", words: "loop times blink" },
  join: { kind: "then", label: "Wait for all", hint: "Goes on when every way here is done", words: "join combine merge parallel" },
  variable_set: { kind: "then", label: "Set a variable", hint: "Keep a value for later, or count", words: "context change counter mode helper" },
  flow_run: { kind: "then", label: "Start a flow", hint: "Runs it from its first card", words: "link call run" },
  flow_stop: { kind: "then", label: "Stop a flow", hint: "Ends what it is doing. It stays on", words: "reset cancel" },
  flow_enable: { kind: "then", label: "Turn a flow on or off", hint: "Another flow, or this one", words: "enable disable" },
  notify: { kind: "then", label: "Send a notification", hint: "To everyone, or to who you choose", words: "message push alert" },
  ai_notify: { kind: "then", label: "AI writes a notification", hint: "New words each time. Needs a connected AI", words: "claude chatgpt deepseek message push" },
  ai_do: { kind: "then", label: "AI does something", hint: "Whatever you ask of it, in words. Needs a connected AI", words: "claude chatgpt deepseek act decide agent" },
  say: { kind: "then", label: "Say something", hint: "On a speaker that can speak by itself", words: "speak announce voice tts read aloud talk speaker" },
  email: { kind: "then", label: "Send an email", hint: "To any address", words: "mail smtp message" },
  sms: { kind: "then", label: "Send a text message", hint: "An SMS to any phone", words: "sms text message phone number send" },
  web_request: { kind: "then", label: "Send a web request", hint: "To a REST service, or any address", words: "http https rest request webhook url api get post put" },
  mqtt_send: { kind: "then", label: "Send an MQTT message", hint: "To a topic of your broker", words: "mqtt out publish" },
} as const satisfies Record<string, { kind: CardKind; label: string; hint: string; words: string }>;
export type CardType = keyof typeof CARD_TYPES;

const deviceRef = z.string().regex(/^\d+:.{1,100}$/);   // "integrationId:deviceId"
const key = z.string().min(1).max(100);
const minutes = z.number().int().min(0).max(1439);
const days = z.array(z.number().int().min(0).max(6)).max(7);   // 0 Monday … 6 Sunday; none: every day
const text = z.string().max(MAX_VALUE);

// A device's value is compared as on/off (switch, "online"), a word (option, state) or a number (with unit)
export const COMPARE = ["is", "is_not", "above", "below"] as const;
export const MAX_CASES = 8;
// least: at least so many of them. average, total: of their numbers
export const MATCH = ["any", "all", "none", "least", "average", "total"] as const;
export const CHANGE = ["becomes", "changes", "above", "below"] as const;

export const WEEK = 604_800;
const lasts = (max: number) => z.number().min(0.001).max(max).multipleOf(0.001);   // how long, in seconds, down to a millisecond
const stays = lasts(86_400).optional();   // it must stay so
const again = z.enum(["each", "restart", "ignore"]).optional();  // the flow gets to a card that is waiting: both wait (the default), the new wait takes its place, or the first goes on alone
const limit = lasts(WEEK).optional();      // none: as long as it takes
const variable = z.string().trim().min(1).max(50).regex(/^[^{}]+$/);
const until = { limit, again };
// Instead of a value written on the card: what another device or a variable is when the card runs, and so much more (plus)
// Or, with answer, what the last web request, message or AI brought
const other = z.object({ device: deviceRef.optional(), key: key.optional(), variable: variable.optional(), answer: z.literal(true).optional(), plus: z.number().finite().optional() }).refine(o => o.answer ? !o.device && !o.key && !o.variable : o.variable ? !o.device && !o.key : o.device && o.key, "device and key, variable, or answer").optional();
export type Other = NonNullable<z.infer<typeof other>>;
const been = lasts(90 * 86_400).optional();   // it has been so for at least this long already (its history says so)
const by = z.number().finite().refine(n => n !== 0, "not 0").optional();   // up or down from what it is now
// Which days: all of those given must fit. dates: of the month, 0 the last one. weeks: by their number in the year. on: this one day only
const calendar = { months: z.array(z.number().int().min(1).max(12)).max(12).optional(), dates: z.array(z.number().int().min(0).max(31)).max(32).optional(), weeks: z.enum(["even", "odd"]).optional(), on: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/).optional() };
// Several devices together: a group (device-groups.ts), and what of its devices is meant (of). Flows from before there were groups have
// them written on the card: parts, one value of each, or the lights of an area (0: the whole home)
const ofGroup = { group: z.number().int().positive().optional(), of: z.string().max(300).optional() };
const part = z.object({ device: deviceRef, key });
// also, op, value: this one is there by the card's `also` (which of them), with a condition of its own
export type Part = z.infer<typeof part> & { also?: number; op?: string; value?: string };
// What else of the group's devices is looked at, each with its own condition: a door that opens, a switch turned on, movement
export const MAX_ALSO = 10;
const also = z.array(z.object({ of: z.string().min(1).max(300), op: z.enum([...COMPARE, "changes"]), value: text.optional() })).min(1).max(MAX_ALSO).optional();
export type Also = NonNullable<z.infer<typeof also>>[number];
const parts = z.array(part).min(1).max(200).optional();
const group = { ...ofGroup, also, name: z.string().trim().max(100).optional(), parts, lights: z.number().int().nonnegative().optional(), match: z.enum(MATCH), least: z.number().int().min(1).max(200).optional(), op: z.enum(COMPARE), value: text.optional() };
const oneGroup = (p: { group?: number; of?: string; parts?: unknown; lights?: number }) => [p.group && p.of, p.parts, p.lights !== undefined].filter(Boolean).length === 1;
const ONE_GROUP = "group, and of: what of its devices";
// More than one thing is looked at only in a group, one by one; "changes" is a moment, which only the start of a flow knows
const several = (p: { group?: number; also?: Also[]; match: string; stays?: number }, starts = false) => !p.also || (!!p.group && !isSum(p.match) && (!p.also.some(a => a.op === "changes") || (starts && p.match === "any" && !p.stays)));
const SEVERAL = 'also: with a group, and not with match "average" or "total"; its op "changes" only in group_changes with match "any", without stays';
const counts = (p: { match: string; least?: number }) => (p.match === "least") === (p.least !== undefined), COUNTS = 'least: how many, with match "least" only';
const only = z.literal("found").optional();   // of the devices, only those the last look before this card found, or that started the flow
// What stands for {name} in a text: a device's value or a variable, as it is when the card runs
const to = z.array(z.string().regex(/^(user|phone):\d{1,10}$/)).max(100).optional();   // who gets a notification (push.ts flowPhones); none: everyone
const values = z.array(z.object({ name: z.string().min(1).max(200), device: deviceRef.optional(), key: key.optional(), variable: variable.optional() })
  .refine(v => v.variable ? !v.device : v.device && v.key, "a device and its key, or a variable")).max(20).optional();

export const PARAMS = {
  device_changes: z.object({ device: deviceRef, key, op: z.enum(CHANGE), value: text.optional(), by: z.number().positive().optional(), stays }),   // by: "changes" of a number, by at least so much. stays: not with "changes"
  group_changes: z.object({ ...group, op: z.enum([...COMPARE, "changes"]), stays }).refine(oneGroup, ONE_GROUP).refine(counts, COUNTS).refine(p => p.op !== "changes" || (p.match === "any" && !p.stays), 'op "changes" goes with match "any", without stays').refine(p => several(p, true), SEVERAL),   // any: each time one of them becomes so. all, none: when the last one does
  time: z.object({ at: minutes, days, ...calendar }),
  interval: z.object({ minutes: z.number().int().min(1).max(1440) }),
  sun: z.object({ event: z.enum(["sunrise", "sunset"]), offset: z.number().int().min(-720).max(720) }),
  person_moves: z.object({ person: z.number().int().nonnegative(), zone: z.number().int().positive(), event: z.enum(["arrives", "leaves"]) }),   // person 0: anyone
  variable_changes: z.object({ name: variable, op: z.enum(CHANGE), value: text.optional() }),
  manual: z.object({}),
  flow_fails: z.object({ flow: z.number().int().nonnegative() }),   // 0: any other flow
  starts: z.object({}),
  webhook: z.object({ key: z.string().regex(/^[0-9a-f]{32}$/) }),
  mqtt_message: z.object({ broker: z.number().int().positive(), topic: z.string().trim().min(1).max(500).regex(/^([^+#]|(^|\/)\+(?=\/|$)|(^|\/)#$)+$/), payload: z.string().max(1000).optional() }),   // payload: only this text (empty: any)
  device_is: z.object({ device: deviceRef, key, op: z.enum(COMPARE), value: text.optional(), other, been }),
  group_is: z.object({ ...group, other, been }).refine(oneGroup, ONE_GROUP).refine(counts, COUNTS).refine(p => several(p), SEVERAL),
  // The first case that is so; each has its output, named by its id
  choose: z.object({ device: deviceRef.optional(), key: key.optional(), name: variable.optional(), cases: z.array(z.object({ id: z.string().regex(/^[a-z0-9]{1,8}$/).refine(x => x !== "else"), op: z.enum(COMPARE), value: text.min(1) })).min(1).max(MAX_CASES) })
    .refine(p => p.name ? !p.device : p.device && p.key, "a device and its key, or a variable's name").refine(p => new Set(p.cases.map(c => c.id)).size === p.cases.length, "each case needs its own id"),
  time_between: z.object({ from: minutes, to: minutes }),
  days: z.object({ days, ...calendar }),
  sun_is: z.object({ is: z.enum(["up", "down"]) }),
  person_is: z.object({ person: z.number().int().nonnegative(), zone: z.number().int().positive(), is: z.enum(["in", "out"]) }),   // person 0: in = anyone, out = nobody
  variable_is: z.object({ name: variable, op: z.enum(COMPARE), value: text.optional(), other }),
  answer_is: z.object({ take: z.string().trim().max(200).optional(), op: z.enum([...COMPARE, "contains"]), value: text.min(1) }),   // take: one value of it, when it is JSON
  chance: z.object({ percent: z.number().int().min(1).max(99) }),
  // see: cameras whose picture it is shown
  ai_is: z.object({ question: z.string().trim().min(1).max(2000), see: z.array(deviceRef).max(4).optional(), ai: z.number().int().nonnegative() }),
  limit: z.object({ times: z.number().int().min(1).max(100), seconds: z.union([z.literal(0), lasts(WEEK)]) }),   // seconds 0: a calendar day
  device_set: z.object({ device: deviceRef, key, value: z.union([z.boolean(), z.literal("toggle"), z.string().min(1).max(MAX_VALUE), z.number().finite()]).optional(), other, by, back: z.literal(true).optional() }),   // back: as it was before this run changed it
  // Without a group: devices, whole ones; parts, single switches of a device that has several, and what "set" gives a value. toggle: off when one of them is on. level: brightness, with on
  group_set: z.object({ ...ofGroup, name: z.string().trim().max(100).optional(), devices: z.array(deviceRef).max(200).optional(), parts, do: z.enum(["on", "off", "toggle", "open", "close", "set", "back"]), level: z.number().int().min(1).max(100).optional(), value: z.union([z.boolean(), z.string().min(1).max(MAX_VALUE), z.number().finite()]).optional(), other, by, only })
    .refine(p => p.group ? p.do !== "set" || !!p.of : p.devices?.length || p.parts, "group, and for do \"set\" also of: what is set").refine(p => !p.only || p.group, "only goes with a group"),
  area_power: z.object({ area: z.number().int().nonnegative(), what: z.enum(["lights", "switches", "all"]), on: z.union([z.boolean(), z.literal("toggle")]), level: z.number().int().min(1).max(100).optional(), only })
    .refine(p => p.area || p.what === "lights", "area 0, the whole home, is for its lights only: its plugs may be a fridge or the internet"),
  scene: z.object({ scene: z.number().int().positive() }),
  delay: z.object({ seconds: lasts(86_400), upTo: lasts(86_400).optional(), again }),   // upTo: a random time between the two
  wait_until: z.discriminatedUnion("what", [
    z.object({ what: z.literal("device"), device: deviceRef, key, op: z.enum(COMPARE), value: text.optional(), other, stays, ...until }),
    z.object({ what: z.literal("group"), ...group, other, stays, ...until }).refine(oneGroup, ONE_GROUP).refine(counts, COUNTS).refine(p => several(p), SEVERAL),
    z.object({ what: z.literal("variable"), name: variable, op: z.enum(COMPARE), value: text.optional(), other, stays, ...until }),
    z.object({ what: z.literal("time"), at: minutes, ...until }),
    z.object({ what: z.literal("sun"), event: z.enum(["sunrise", "sunset"]), offset: z.number().int().min(-720).max(720), ...until }),
    z.object({ what: z.literal("person"), person: z.number().int().nonnegative(), zone: z.number().int().positive(), is: z.enum(["in", "out"]), stays, ...until }),
  ]),
  repeat: z.object({ times: z.number().int().min(2).max(100) }),
  join: z.object({}),
  variable_set: z.object({ name: variable, how: z.enum(["set", "add", "toggle"]), value: z.string().max(255).optional(), other, values })   // toggle: on or off. values: the value is a text that names them
    .refine(p => p.how === "toggle" || p.other || (p.how === "add" ? numberOf(p.value) !== null : !!p.value?.trim()), "value: what to set, or the number to add"),
  flow_run: z.object({ flow: z.number().int().positive(), wait: z.boolean().optional() }),   // wait: goes on when that flow is done
  flow_stop: z.object({ flow: z.number().int().nonnegative() }),      // 0: this flow, but not the run that says so
  flow_enable: z.object({ flow: z.number().int().nonnegative(), enabled: z.boolean() }),   // 0: this flow
  notify: z.object({ to, title: z.string().max(100), message: z.string().min(1).max(500), values }),
  ai_notify: z.object({ to, title: z.string().max(100), instructions: z.string().trim().min(1).max(2000), ai: z.number().int().nonnegative() }),   // ai 0: the first account
  ai_do: z.object({ instructions: z.string().trim().min(1).max(4000), ai: z.number().int().nonnegative() }),
  say: z.object({ speakers: z.array(deviceRef).min(1).max(50), message: z.string().trim().min(1).max(600), values }),
  email: z.object({ to: z.array(z.email()).min(1).max(20), subject: z.string().trim().min(1).max(200), message: z.string().trim().min(1).max(5000), values }),
  sms: z.object({ to: smsTo, message: z.string().trim().min(1).max(SMS_LONGEST), values }),
  // service: a REST integration, with one of its requests, or a method and url: what follows its address. Without one url is the whole address. take: the value of a JSON answer that {The answer} is
  web_request: z.object({ service: z.number().int().positive().optional(), request: z.string().max(12).optional(), method: z.enum(VERBS).optional(), url: z.string().trim().max(2000).optional(), body: z.string().max(5000).optional(), take: z.string().trim().max(200).optional(), values })
    .refine(p => p.service ? p.request || (p.method && p.url !== undefined) : p.method && /^https?:\/\/[^\s/]+/i.test(p.url ?? ""), "service with request, or method and url"),
  mqtt_send: z.object({ broker: z.number().int().positive(), topic: z.string().trim().min(1).max(500).regex(/^[^+#]+$/), payload: z.string().max(5000), retain: z.boolean().optional(), values }),
} satisfies Record<CardType, z.ZodType>;

export interface FlowCard { id: string; type: CardType; params: Record<string, unknown>; x: number; y: number }
// branch: which of the card's outputs it leaves from (outputsOf); none for a card with a single one
export interface Wire { from: string; to: string; branch?: string }
export const BRANCH = z.string().regex(/^[a-z0-9]{1,8}$/);
// auto: its cards are laid out for each screen it is opened on (flow-layout.ts); false: somebody moved one since, they stay where they
// are; not there: made before v0.1.329, also its wires leave from the side
export interface FlowGraph { cards: FlowCard[]; wires: Wire[]; auto?: boolean }

// Where a flow begins when somebody or something runs it (Test, voice, a Stream Deck, another flow): its "This flow is started"
// cards, else every When card, of those that lead anywhere; else the first card of each group no When card leads to
export function startsOf({ cards, wires }: FlowGraph): string[] {
  const isWhen = (c: FlowCard) => CARD_TYPES[c.type].kind === "when", joined = cards.filter(c => isWhen(c) && wires.some(w => w.from === c.id));
  const manual = joined.filter(c => c.type === "manual"), begin = manual.length ? manual : joined;
  return (begin.length ? begin : cards.filter(c => !isWhen(c) && !wires.some(w => w.to === c.id))).map(c => c.id);
}

// A card's outputs, from top to bottom; none: the single one every card has. The card may be unfinished
export interface Output { id: string; label: string; tone: "yes" | "no" | "other" }
export function outputsOf({ type, params: p }: Pick<FlowCard, "type" | "params">): Output[] {
  if (type === "choose") return [
    ...(Array.isArray(p.cases) ? p.cases as { id: string; op: string; value: string }[] : []).map(c => ({ id: String(c.id), label: c.op === "is" ? c.value : `${c.op === "is_not" ? "not" : c.op} ${c.value}`, tone: "yes" as const })),
    { id: "else", label: "Otherwise", tone: "no" },
  ];
  if (type === "repeat") return [{ id: "each", label: "Each time", tone: "other" }, { id: "done", label: "Afterwards", tone: "yes" }];
  if (type === "wait_until") return [{ id: "yes", label: "In time", tone: "yes" }, ...(p.limit ? [{ id: "no", label: `After ${spanText(Number(p.limit))}`, tone: "no" as const }] : [])];
  return CARD_TYPES[type].kind === "and" ? [{ id: "yes", label: "Yes", tone: "yes" }, { id: "no", label: "No", tone: "no" }] : [];
}
export const hasOutput = (c: Pick<FlowCard, "type" | "params">, branch: string | undefined) => { const outs = outputsOf(c); return outs.length ? outs.some(o => o.id === branch) : !branch; };

// The secret in a web address that starts a flow
export const newKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");

const cardSchema = z.object({
  id: z.string().min(1).max(40),
  type: z.enum(Object.keys(CARD_TYPES) as [CardType, ...CardType[]]),
  params: z.record(z.string(), z.unknown()),
  x: z.number().finite(),
  y: z.number().finite(),
}).superRefine((c, ctx) => {
  const r = PARAMS[c.type].safeParse(c.params);
  if (!r.success) ctx.addIssue({ code: "custom", message: `${CARD_TYPES[c.type].label}: finish its settings` });
});

export const graphSchema = z.object({
  cards: z.array(cardSchema).max(200),
  wires: z.array(z.object({ from: z.string(), to: z.string(), branch: BRANCH.optional() })).max(500),
  auto: z.boolean().optional(),
}).superRefine((g, ctx) => {
  const cards = new Map(g.cards.map(c => [c.id, c]));
  for (const w of g.wires) {
    const from = cards.get(w.from), to = cards.get(w.to);
    if (!from || !to) ctx.addIssue({ code: "custom", message: "A wire joins a card that isn't there" });
    else if (CARD_TYPES[to.type].kind === "when") ctx.addIssue({ code: "custom", message: "Nothing can lead into a When card" });
    else if (!hasOutput(from, w.branch)) ctx.addIssue({ code: "custom", message: `${CARD_TYPES[from.type].label}: a wire leaves an output it doesn't have` });
  }
});

// A saved flow as it can still run: a card this version doesn't have (any more), or whose settings it can't read, is left out with
// its wires, never the whole flow. The way through it ends there: nothing after it runs unchecked
export function readable(graph: unknown): { graph: FlowGraph; lost: number } {
  const whole = graphSchema.safeParse(graph);
  if (whole.success) return { graph: whole.data as FlowGraph, lost: 0 };
  const g = (graph ?? {}) as { cards?: unknown; wires?: unknown; auto?: unknown }, all = Array.isArray(g.cards) ? g.cards : [], cards = all.filter(c => cardSchema.safeParse(c).success) as FlowCard[];
  const by = new Map(cards.map(c => [c.id, c])), wires = (Array.isArray(g.wires) ? g.wires as Wire[] : []).filter(w => by.has(w?.from) && by.has(w.to) && hasOutput(by.get(w.from)!, w.branch));
  const kept = graphSchema.safeParse({ cards, wires, ...(typeof g.auto === "boolean" ? { auto: g.auto } : {}) });
  return kept.success ? { graph: kept.data as FlowGraph, lost: all.length - cards.length } : { graph: { cards: [], wires: [] }, lost: all.length };
}

export const flowInput = z.object({
  name: z.string().trim().min(1).max(100),
  enabled: z.boolean(),
  graph: graphSchema,
});

export interface FlowSummary {
  id: number; number: number; name: string; enabled: boolean; graph: FlowGraph;
  lost?: number;   // cards it had that are no longer there (readable)
  lastRunAt: string | null;   // ISO instant
  lastResult: string | null;  // ok, failed, stopped
}
export interface FlowRun { id: number; trigger: string; result: "ok" | "failed" | "stopped"; detail: string; at: string }

export const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// What a flow can use: every device with its values, the scenes, areas and flows, and whether Home is set
export interface CatalogDevice { ref: string; name: string; integration: string; kind: DeviceKind; online: boolean; values: DeviceValue[]; area?: string; client?: string }   // client: a network client, "Connected" or not
export interface Catalog {
  devices: CatalogDevice[];
  scenes: { id: number; name: string }[];
  areas: { id: number; name: string }[];
  groups: DeviceGroup[];
  flows: { id: number; name: string }[];
  zones: { id: number; name: string }[];
  people: { id: number; name: string }[];
  recipients: { id: string; name: string; phones: { id: string; name: string }[] }[];   // who a notification can go to: users with an iPhone
  brokers: { id: number; name: string }[];   // MQTT integrations
  services: { id: number; name: string; url: string; requests: { id: string; name: string }[] }[];   // REST integrations
  speakers?: { id: string; name: string }[];   // those that can say something by themselves
  email?: boolean;                              // an email can be sent (Connect → Email)
  sms: { id: string; name: string }[] | null;   // who a text message can go to; null: no SMS.to
  ais: { id: number; name: string }[];       // the connected AIs, the first account first
  variables: { name: string; value: string; words: string[] }[];   // words: what the flows set them to and look for. value "": never set
  home: boolean;
  unread: number[];   // integrations that don't answer now: their devices may be missing here
}

// Who a notification goes to, in words
export function toText(c: Pick<Catalog, "recipients"> | null, to: unknown): string {
  const chosen = Array.isArray(to) ? to as string[] : [];
  if (!chosen.length) return "everyone";
  const all = c?.recipients.flatMap(r => [{ id: r.id, name: r.name }, ...r.phones.map(p => ({ id: p.id, name: `${r.name}'s ${p.name}` }))]) ?? [];
  return chosen.map(id => all.find(x => x.id === id)?.name ?? "someone removed").join(", ");
}

// A time in words: "5 min", "1 h 30 min", "1.5 s", "500 ms"
export function spanText(seconds: number): string {
  const ms = Math.round(seconds * 1000);
  if (ms > 0 && ms < 1000) return `${ms} ms`;
  const parts = ([[86_400, "days"], [3600, "h"], [60, "min"], [1, "s"]] as const).flatMap(([size, unit], i, all) => {
    const left = i ? ms % (all[i - 1][0] * 1000) : ms, n = size === 1 ? left / 1000 : Math.floor(left / (size * 1000));
    return n ? [`${n} ${unit === "days" && n === 1 ? "day" : unit}`] : [];
  });
  return parts.join(" ") || "0 s";
}

// ── Variables: values the flows keep ──────────────────────────────────────────

// Known by their names in the cards, whatever the capitals: nothing else lists them. A variable no flow names is forgotten
export const variableKey = (name: string) => name.trim().toLowerCase();
export const variableNow = (name: string, stored: string | undefined): DeviceValue => ({ key: name, label: name, kind: "text", value: stored ?? "", ...(stored === undefined ? { unset: true as const } : {}) });

// Every variable some cards name, with the words they are set to and compared with
export function variablesIn(cards: Pick<FlowCard, "type" | "params">[]): { name: string; words: string[] }[] {
  const found = new Map<string, { name: string; words: Set<string> }>();
  const add = (name: unknown, ...words: unknown[]) => {
    if (typeof name !== "string" || !name.trim()) return;
    const id = variableKey(name), v = found.get(id) ?? { name: name.trim(), words: new Set<string>() };
    found.set(id, v);
    for (const w of words) if (typeof w === "string" && w.trim()) v.words.add(w.trim());
  };
  for (const { type, params: p } of cards) {
    const exact = p.op === "is" || p.op === "is_not" || p.op === "becomes" || p.how === "set";
    if (type === "choose") add(p.name, ...(Array.isArray(p.cases) ? p.cases as { op: string; value: string }[] : []).filter(c => c.op === "is" || c.op === "is_not").map(c => c.value));
    else if (type === "variable_changes" || type === "variable_is" || type === "variable_set" || (type === "wait_until" && p.what === "variable")) add(p.name, exact && !p.values ? p.value : undefined, ...(p.how === "toggle" ? ["on", "off"] : []));
    if (p.other) add((p.other as Other).variable);
    if (Array.isArray(p.values)) for (const v of p.values as { variable?: string }[]) add(v.variable);
  }
  return [...found.values()].map(v => ({ name: v.name, words: [...v.words] }));
}

// ── Values in a text: "It is {Kitchen: Temperature}" ──────────────────────────

export interface TextValue { name: string; device?: string; key?: string; variable?: string }
export const TEXT_FACTS = ["What started it", "Which ones", "How many", "The answer", "Time", "Date"] as const;   // always there. Which ones: those the last look at a group found. The answer: of the last web request or AI, or the message that started it
export const fillText = (text: string, known: ReadonlyMap<string, string>, as = (x: string) => x) => text.replace(/\{([^{}]{1,200})\}/g, (all, name: string) => { const v = known.get(name); return v === undefined ? all : as(v); });
export const textUses = (text: string, name: string) => text.includes(`{${name}}`);

// ── A device's values, as flows see them ──────────────────────────────────────

export type ValueKind = "switch" | "option" | "number" | "text" | "online" | "button";
export interface DeviceValue {
  key: string; label: string; kind: ValueKind;
  value: string | number | boolean | null;  // now (null: a button)
  options?: { value: string; label: string }[];
  speakers?: SpeakerSet;   // options that can be chosen together
  unit?: string; min?: number; max?: number; step?: number; scale?: number;
  unset?: true;   // a variable never set: off, and 0
  power?: true;   // turns the device, or a part of it, on and off: not a setting of it
  part?: "relay" | "light"; named?: true;   // power of a relay or lamp in a device that is something else (partsOf)
  own?: true;    // …which the device was turned on and off by as a whole
  kept?: true;   // its changes are in the device's history
  same?: Same;   // what it means, as other makers call it too (meanings.ts); not there: nobody judged it
  main?: true;   // what the device is mostly about (its power, a vacuum's or a door's state): chosen with the device
}

// Leading number of a reading ("21.5 °C" → 21.5); null when it isn't a number
export function numberOf(v: unknown): number | null {
  if (typeof v === "number") return v;
  if (typeof v !== "string") return null;
  const m = v.replace(",", ".").match(/^-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

// Every value a flow can watch, check or set on a device: its controls, its readings, and whether it is online
export function deviceValues(d: Device): DeviceValue[] {
  const out: DeviceValue[] = [], about = d.readings.filter(r => r.group !== "diagnostic");
  const power = powerSwitchesOf(d), parts = partsOf(d), main = power[0]?.key ?? (about.find(r => r.track) ?? about[0])?.key;
  for (const c of d.controls) {
    if (c.type === "switch") out.push({ key: c.key, label: c.label, kind: "switch", value: c.on, ...(power.includes(c) || parts.includes(c) ? { power: true as const } : {}), ...(parts.includes(c) ? { part: c.part, ...(c.named ? { named: true as const } : {}), ...(power.includes(c) ? { own: true as const } : {}) } : {}) });
    else if (c.type === "select") out.push({ key: c.key, label: c.label, kind: "option", value: c.value, options: c.options, ...(c.speakers ? { speakers: c.speakers } : {}) });
    else if (c.type === "number") {
      const scale = c.scale ?? 0;
      out.push({ key: c.key, label: c.label, kind: "number", value: c.value === null ? null : c.value / 10 ** scale, unit: c.unit, min: c.min / 10 ** scale, max: c.max / 10 ** scale, step: c.step / 10 ** scale, scale });
    } else out.push({ key: c.key, label: c.label, kind: "button", value: null });
  }
  for (const r of d.readings) {
    if (out.some(v => v.key === r.key)) continue;
    // "21.5 °C", "-65 dBm", "3": a number with its unit; anything else is a word ("Open", "Docked")
    const m = r.value.trim().match(/^(-?\d+(?:[.,]\d+)?)\s*([^\d\s][^\d]{0,9})?$/);
    if (m) out.push({ key: r.key, label: r.label, kind: "number", value: Number(m[1].replace(",", ".")), unit: m[2]?.trim() || undefined });
    else {
      const words = r.words ?? (d.kind === "cover" ? undefined : PAIRS.find(w => w.includes(r.value)));   // a blind has more states than two
      out.push({ key: r.key, label: r.label, kind: "text", value: r.value, ...(words ? { options: (words.includes(r.value) ? words : [r.value, ...words]).map(w => ({ value: w, label: w })) } : {}) });
    }
  }
  // Something on the network that left is "Not connected", never offline: no second value that would never change
  if (!isNetworkClient(d)) out.push({ key: "online", label: "Online", kind: "online", value: d.online });
  if (d.power !== undefined && !out.some(v => v.key === "power")) out.push({ key: "power", label: "Power", kind: "number", value: d.power, unit: "W" });
  const kept = (v: DeviceValue) => v.kind === "online" || (v.kind !== "button" && (d.controls.some(c => c.key === v.key) || d.readings.some(r => r.key === v.key && r.track)));
  const same = (v: DeviceValue) => v.kind === "text" || (v.kind === "number" && v.scale === undefined) ? judged(v) : undefined;
  return out.map(v => ({ ...v, ...(same(v) ? { same: same(v) } : {}), ...(kept(v) ? { kept: true as const } : {}), ...(v.key === main ? { main: true as const } : {}) }));
}

// The words a text value can be: those the device was seen to say (the latest first), then the others it is known to have
export function wordsOf(v: DeviceValue, said: Record<string, string[]> = {}): string[] {
  return [...new Set([...said[v.label] ?? [], ...v.options?.map(o => o.value) ?? [], ...typeof v.value === "string" && v.value ? [v.value] : []])];
}

// One value of a device, as people know it in a group: the device, or the lamp or socket that is a part of it
export function partName(d: { name: string; kind: DeviceKind; values: Pick<DeviceValue, "key" | "label" | "power" | "part" | "named">[] }, key: string): string {
  const v = d.values.find(x => x.key === key);
  if (!v?.power || (!v.part && d.values.filter(x => x.power && !x.part).length < 2)) return d.name;
  return v.part && v.named ? v.label : `${d.name}: ${v.label}`;
}

// A value in words: "on", "Open", "21.5 °C"
export function valueText(v: Pick<DeviceValue, "kind" | "options" | "speakers" | "unit">, value: unknown): string {
  if (v.kind === "switch") return value === true || value === "on" ? "on" : value === "toggle" ? "toggled" : "off";
  if (v.kind === "online") return value === true || value === "online" ? "online" : "offline";
  if (v.kind === "option") return optionLabel(v, value) ?? String(value);
  if (v.kind === "number" && typeof value === "number") return `${value}${v.unit ? ` ${v.unit}` : ""}`;
  return String(value ?? "");
}

// Motion said On and Off before v0.1.202, doors and windows before v0.1.211: a flow saved then means these
const MEANS: Record<string, string> = { detected: "on", clear: "off", open: "on", closed: "off" };

// Does a value match "is / is not / above / below" a wanted one (wanted as typed in the card)?
export function compare(v: DeviceValue, op: (typeof COMPARE)[number], wanted: string): boolean {
  if (op === "above" || op === "below") {
    const n = v.unset ? 0 : numberOf(v.value), w = numberOf(wanted);
    if (n === null || w === null) return false;
    return op === "above" ? n > w : n < w;
  }
  const now = v.unset ? "off" : v.kind === "switch" ? (v.value ? "on" : "off") : v.kind === "online" ? (v.value ? "online" : "offline") : String(v.value ?? "");
  const same = now.toLowerCase() === wanted.toLowerCase() || MEANS[now.toLowerCase()] === wanted.toLowerCase() || (v.kind === "option" && valueText(v, v.value).toLowerCase() === wanted.toLowerCase());
  return op === "is" ? same : !same;
}

// How many of several are so. least: with match "least"
export function matches(found: boolean[], match: (typeof MATCH)[number], least = 1): boolean {
  const n = found.filter(Boolean).length;
  return match === "any" ? n > 0 : match === "none" ? n === 0 : match === "least" ? n >= least : found.length > 0 && n === found.length;
}
// The average or total of their numbers, as one value; what has none now is left out. null: none has
export function together(all: (DeviceValue | undefined)[], match: "average" | "total"): DeviceValue | null {
  const found = all.flatMap(v => { const n = v ? numberOf(v.value) : null; return n === null ? [] : [{ v: v!, n }]; }), sum = found.reduce((a, x) => a + x.n, 0);
  return found.length ? { ...found[0].v, kind: "number", value: Number((match === "total" ? sum : sum / found.length).toFixed(3)) } : null;
}
export const isSum = (match: unknown): match is "average" | "total" => match === "average" || match === "total";
