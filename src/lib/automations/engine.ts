// Runs the flows: started once from instrumentation. "A device changes" cards listen to the device hub, which hands over
// each change as the platform pushes it (or as its polling sees it; integrations a flow watches are polled at the
// faster pace). Times, sun and intervals run on a minute tick.
import { describeError } from "@/lib/errors";
import { calendarDateIn, clockIn, formatCalendarDate, formatTimeOfDay } from "@/lib/datetime";
import { getDateTimePrefs } from "@/lib/datetime-server";
import { getIntegration } from "@/lib/integrations/store";
import { isRest, refusal, sendRest } from "@/lib/integrations/rest";
import { pickFrom, type RestRequest } from "@/lib/integrations/rest-types";
import { SMS_LONGEST } from "@/lib/integrations/sms-types";
import { NO_SMS, findSms, sendSms } from "@/lib/integrations/smsto";
import { webRequest, type Answered } from "@/lib/web-request";
import { loadAllDevices, loadDevices } from "@/lib/integrations";
import { devices as hubDevices, subscribe, watch } from "@/lib/integrations/hub";
import { onMqttMessage, sendMqtt, topicMatches, wantMqttTopics } from "@/lib/integrations/mqtt";
import { controlDevice } from "@/lib/integrations/control";
import { isNetworkClient, isOn } from "@/lib/integrations/state";
import type { Device } from "@/lib/integrations/types";
import { getScene, runScene } from "./scenes";
import { listAreas } from "@/lib/location/areas";
import { isIn, onMoved } from "@/lib/location/people";
import { flowPhones, notifyFlow } from "@/lib/notifications/push";
import { writeNotification } from "./ai-notify";
import { aiActs, aiDecides } from "./ai-act";
import { isOn as isDay } from "./calendar";
import { isDue } from "./due";
import { expandGroup, onlyFound, type DeviceGroup } from "./device-groups";
import { listDeviceGroups } from "./device-groups-store";
import { areaSends, backSends, groupSends, lightsOf, movedBy, noteBefore, sendOf, type Before, type GroupDo, type Send } from "./group";
import { homeSun } from "@/lib/integrations/weather";
import { esphomeSays } from "@/lib/integrations/esphome";
import { soSince } from "@/lib/integrations/history";
import { NO_EARS, findEars, speak } from "@/lib/integrations/speech";
import { sendMail } from "@/lib/mail";
import { keepSound } from "@/lib/voice/sounds";
import { getFlow, listFlows, recordRun, setFlowEnabled } from "./flows";
import { keep, tidyMemory, variable } from "./memory";
import {
  CARD_TYPES, compare, deviceValues, fillText, isSum, matches, numberOf, outputsOf, partName, spanText, startsOf, textUses, together, valueText, variableKey, variableNow,
  type COMPARE, type DeviceValue, type FlowCard, type FlowRun, type FlowSummary, type MATCH, type Other, type Part, type TextValue,
} from "./flow-types";
import { actionText, groupText, looksOf, stateText, valueName, type Does, type Spoken } from "./flow-words";

const MAX_STEPS = 500;
const MAX_DEPTH = 5;   // flows starting flows
// A flow whose own action (or another flow's) starts it again: a few times is fine, more than this in a minute is a loop
const ECHO = 10_000, ECHOES = 20;
const MAX_WAITS = 50;              // runs waiting at one card
const SETTLED = 15_000;            // after the start, until the integrations have connected
export const HOOK = "/api/automations/hook/";

// A run that is held up at a card. look: something it may wait for has changed. minute: a minute has begun
interface Wait { run: Run; card: string; refs: string[]; look: () => void; minute: (minute: number) => void; end: (why: string) => void }

interface EngineState {
  started: boolean;
  flows: FlowSummary[];                                  // enabled ones
  seen: Map<string, Map<string, DeviceValue>>;           // "integrationId:deviceId" → its values as last seen
  unwatch: () => void;                                   // the hub's faster pace for the integrations flows watch
  minute?: number;                                       // the last one the tick handled
  ticking: boolean;
  touched: Map<string, number>;                          // what flows last acted on (a device, an MQTT topic), and when
  echoes: Map<number, { at: number[]; told: boolean }>;  // by flow: when it was started by such an action
  begun: boolean;                                        // "Tiberius starts" had its turn
  runs: Set<Run>;                                        // under way
  waits: Set<Wait>;
  steady: Map<string, NodeJS.Timeout>;                   // a card's change that must stay so for a while
  groups: DeviceGroup[];                                 // Configure → Groups
  lamps: Map<number, string[]>;                          // the devices of the areas whose lights a card looks at (0: the whole home)
  moved: Map<string, number>;                            // "changes by at least": the number it last started at, by card
}
// Shared by every server chunk (instrumentation, route handlers): one engine per process
const g: EngineState = ((globalThis as { __tiberiusFlows?: EngineState }).__tiberiusFlows ??= {
  started: false, flows: [], seen: new Map(), unwatch: () => {}, ticking: false, touched: new Map(), echoes: new Map(),
  begun: false, runs: new Set(), waits: new Set(), steady: new Map(), groups: [], lamps: new Map(), moved: new Map(),
});

const splitRef = (ref: string) => { const i = ref.indexOf(":"); return { integrationId: Number(ref.slice(0, i)), deviceId: ref.slice(i + 1) }; };

export async function reloadFlows() {
  const [all, groups] = await Promise.all([listFlows(), listDeviceGroups()]);
  g.groups = groups;
  g.flows = all.filter(f => f.enabled);
  // Turned off or removed: what it was doing ends. Not a Test, and not one that turned itself off (it may turn itself on again)
  endRuns(r => !r.test && !r.turnedOff && !g.flows.some(f => f.id === r.flow.id), "Stopped: the flow was turned off or removed");
  await tidyMemory(all);
  // The messages the flows wait for
  const topics = new Map<number, Set<string>>();
  for (const f of g.flows) for (const c of f.graph.cards) if (c.type === "mqtt_message") topics.set(c.params.broker as number, (topics.get(c.params.broker as number) ?? new Set()).add(String(c.params.topic)));
  wantMqttTopics(topics);
  await learnLamps().catch(lost);
  rewatch();
  if (!g.begun) {
    g.begun = true;
    setTimeout(() => startAll("starts", () => true, "Tiberius started"), SETTLED);
  }
}

// Every flow with such a card that is on
function startAll(type: FlowCard["type"], fits: (p: Record<string, unknown>, f: FlowSummary) => boolean, trigger: string, depth = 0, about?: string, answer?: string): number {
  let started = 0;
  for (const f of g.flows) for (const c of f.graph.cards) if (c.type === type && fits(c.params, f)) { start(f, [c.id], trigger, depth, about, { answer: answer?.slice(0, ANSWER_KEPT) }); started++; }
  return started;
}

// Devices no longer watched are forgotten; a new watch starts from the device as the hub has it now
function rewatch() {
  const refs = watchedRefs();
  for (const ref of g.seen.keys()) if (!refs.has(ref)) g.seen.delete(ref);
  for (const ref of refs) {
    if (g.seen.has(ref)) continue;
    const { integrationId, deviceId } = splitRef(ref);
    const d = hubDevices(integrationId)?.devices.find(x => x.id === deviceId);
    if (d) g.seen.set(ref, new Map(deviceValues(d).map(v => [v.key, v])));
  }
  g.unwatch();
  g.unwatch = refs.size ? watch("flows", [...new Set([...refs].map(r => splitRef(r).integrationId))]) : () => {};
}

// The same, tried again until it works: with the database away for a moment the flows would stay as they were, or all off
export async function reloadFlowsSurely(): Promise<void> {
  await reloadFlows().catch(err => {
    console.error(`[flows] not loaded, tried again in 10 s: ${describeError(err)}`);
    setTimeout(reloadFlowsSurely, 10_000);
  });
}

export function startFlows() {
  if (g.started) return;
  g.started = true;
  reloadFlowsSurely();
  subscribe(c => {
    for (const d of c.changed) {
      const ref = `${c.integrationId}:${d.id}`;
      if (g.seen.has(ref) || watchedRefs().has(ref)) noticed(ref, d);
      for (const w of g.waits) if (w.refs.includes(ref)) w.look();
    }
  });
  onMoved(m => {
    startAll("person_moves", p => p.zone === m.zone && p.event === m.event && (!p.person || p.person === m.userId), `${m.name} ${m.event === "arrives" ? "arrived at" : "left"} ${m.zoneName}`);
    for (const w of g.waits) w.look();
  });
  onMqttMessage(m => {
    startAll("mqtt_message", p => p.broker === m.integrationId && topicMatches(String(p.topic), m.topic) && (!p.payload || p.payload === m.payload), `Message on ${m.topic}: ${m.payload.slice(0, 80)}`, 0, topicKey(m.integrationId, m.topic), m.payload);
  });
  // The minute tick, a second after each minute starts; without the database again every 10 s, until it caught up
  const tick = async () => {
    let done = true;
    try { await minuteTick(); } catch (err) { done = false; console.error(`[flows] minute tick: ${describeError(err)}`); }
    const next = 61_000 - (Date.now() % 60_000);
    setTimeout(tick, done ? next : Math.min(next, 10_000));
  };
  setTimeout(tick, 61_000 - (Date.now() % 60_000));
  console.log("[flows] started");
}

// ── Devices ──────────────────────────────────────────────────────────────────

function watchedRefs() {
  const refs = new Set<string>();
  for (const f of g.flows) for (const c of f.graph.cards) {
    if (c.type === "device_changes") refs.add(String(c.params.device));
    if (c.type === "group_changes") for (const ref of refsOf(c.params)) refs.add(ref);
  }
  for (const w of g.waits) for (const ref of w.refs) refs.add(ref);
  return refs;
}

// A card's settings with the devices of its group, as they are now
const heldAt = (ref: string) => { const { integrationId, deviceId } = splitRef(ref), d = hubDevices(integrationId)?.devices.find(x => x.id === deviceId); return d && { kind: d.kind, values: deviceValues(d) }; };
const withDevices = (p: Record<string, unknown>) => expandGroup(p, g.groups, heldAt);

// The devices a card's group is made of
const refsOf = (p: Record<string, unknown>): string[] => p.group !== undefined ? [...new Set(g.groups.find(x => x.id === p.group)?.members.map(m => m.device))] : p.lights === undefined ? [...new Set((p.parts as Part[] | undefined)?.map(x => x.device))] : g.lamps.get(Number(p.lights)) ?? [];

// Which devices are in the areas whose lights a flow looks at: someone can add one, or move it to another room
async function lampsIn(area: number): Promise<string[]> {
  const all = new Map((await loadAllDevices()).flatMap(x => x.devices.map(d => [`${x.integration.id}:${d.id}`, d] as const))) as Map<string, Device>;
  const there = area ? (await listAreas()).find(a => a.id === area)?.devices ?? [] : [...all.keys()];
  return there.filter(ref => { const d = all.get(ref); return d && lightsOf(d).length > 0; });
}
const lost = (err: unknown) => { console.error(`[flows] the lights of areas: ${describeError(err)}`); return false; };
async function learnLamps(): Promise<boolean> {
  const areas = new Set(g.flows.flatMap(f => f.graph.cards.filter(c => c.type === "group_changes" && c.params.lights !== undefined).map(c => Number(c.params.lights)))), was = JSON.stringify([...g.lamps]);
  for (const area of g.lamps.keys()) if (!areas.has(area)) g.lamps.delete(area);
  for (const area of areas) g.lamps.set(area, await lampsIn(area));
  return JSON.stringify([...g.lamps]) !== was;
}

// A device as it is now: as the hub has it (kept current by pushes and polling), else read (once per integration per run)
async function deviceNow(ref: string, cache: Map<number, Promise<Device[] | null>>): Promise<Device | null> {
  const { integrationId, deviceId } = splitRef(ref);
  const held = hubDevices(integrationId);
  if (held && !held.error) return held.devices.find(d => d.id === deviceId) ?? null;
  if (!cache.has(integrationId)) {
    cache.set(integrationId, getIntegration(integrationId).then(async i => {
      const r = i ? await loadDevices(i) : null;
      return r && !r.error ? r.devices : null;
    }));
  }
  return (await cache.get(integrationId))?.find(d => d.id === deviceId) ?? null;
}

// Compares a device with how it was last seen and starts the flows whose card matches the change
function noticed(ref: string, d: Device) {
  const now = new Map(deviceValues(d).map(v => [v.key, v]));
  const before = g.seen.get(ref);
  // An offline device can come without its values: the last ones are kept, so a change while it was away still counts
  g.seen.set(ref, new Map([...(before ?? []), ...now]));
  if (!before) return;   // the first look only learns the device
  for (const f of g.flows) {
    for (const c of f.graph.cards) {
      if (c.type === "group_changes") { groupChanged(f, c, ref, d, before); continue; }
      if (c.type !== "device_changes" || c.params.device !== ref) continue;
      const key = String(c.params.key), was = before.get(key), is = now.get(key);
      if (!was || !is) continue;
      const wanted = String(c.params.value ?? "");
      const op = c.params.op as string;
      const card = `${f.id}:${c.id}:${JSON.stringify(c.params)}`, by = Number(c.params.by ?? 0), stays = Number(c.params.stays ?? 0);
      let fired = changed(was, is, op, wanted);
      if (op === "changes" && by) {
        // Counted from where it last started the flow, so that a slow change counts too
        const n = numberOf(is.value), from = g.moved.get(card) ?? numberOf(was.value);
        fired = n !== null && from !== null && Math.abs(n - from) >= by - 1e-9;
        if (n !== null) g.moved.set(card, fired || from === null ? n : from);
      }
      const trigger = becameText({ ...d, values: [...now.values()] }, is, op, wanted);
      if (op === "changes") { if (fired) start(f, [c.id], trigger, 0, ref, { names: [d.name], parts: [{ device: ref, key }] }); continue; }
      lasting(f, c, card, fired, compare(is, op === "becomes" ? "is" : op as "above", wanted), stays, trigger, ref, { names: [d.name], parts: [{ device: ref, key }] });
    }
  }
}

// Starts a flow at such a change: at once, or once it has stayed so
function lasting(f: FlowSummary, c: FlowCard, id: string, fired: boolean, so: boolean, stays: number, trigger: string, ref: string, begun: Found) {
  if (!stays) { if (fired) start(f, [c.id], trigger, 0, ref, begun); return; }
  if (!so) { clearTimeout(g.steady.get(id)); g.steady.delete(id); }
  else if (fired && !g.steady.has(id)) g.steady.set(id, setTimeout(() => {
    g.steady.delete(id);
    const now = g.flows.find(x => x.id === f.id), same = now?.graph.cards.find(x => x.id === c.id);
    if (now && same && JSON.stringify(same.params) === JSON.stringify(c.params)) start(now, [c.id], `${trigger} for ${spanText(stays)}`, 0, ref, begun);
  }, stays * 1000));
}

// A device of a card's group changed. any: each one that becomes so counts by itself; all, none: when the group as a whole
// becomes so. before: how this device was
function groupChanged(f: FlowSummary, c: FlowCard, ref: string, d: Device, before: Map<string, DeviceValue>) {
  if (!refsOf(c.params).includes(ref)) return;
  const p = withDevices(c.params), refs = refsOf(p);
  const wanted = String(p.value ?? ""), stays = Number(p.stays ?? 0), match = p.match as Match, card = `${f.id}:${c.id}:${JSON.stringify(c.params)}`, name = groupName(p);
  if (match === "any") {
    for (const x of p.parts ? (p.parts as Part[]).filter(x => x.device === ref) : lightsOf(d).map((s): Part => ({ device: ref, key: s.key }))) {
      const { key } = x, op = (x.op ?? p.op) as "is", wanted = String(x.value ?? p.value ?? "");
      const was = before.get(key), is = g.seen.get(ref)?.get(key);
      if (!was || !is) continue;
      const one = partName({ ...d, values: deviceValues(d) }, key), any = String(op) === "changes", so = any || compare(is, op, wanted), fired = any ? changed(was, is, "changes", "") : so && !compare(was, op, wanted) && (was.unset || was.value !== null);
      lasting(f, c, `${card}:${ref}:${key}:${x.also ?? ""}`, fired, so, stays, becameText({ ...d, values: deviceValues(d) }, is, any ? "changes" : op, wanted), ref, { names: [one], parts: [{ device: ref, key }] });
    }
    return;
  }
  const whole = (seen: (ref: string) => Map<string, DeviceValue> | undefined) => judged(p, wanted, refs.flatMap((x): Item[] => {
    const values = seen(x), { integrationId, deviceId } = splitRef(x), there = hubDevices(integrationId)?.devices.find(y => y.id === deviceId);
    return (p.parts ? (p.parts as Part[]).filter(y => y.device === x) : there ? lightsOf(there).map((s): Part => ({ device: x, key: s.key })) : []).map(part => {
      const { key } = part, v = values?.get(key);
      return { ...part, name: there ? partName({ ...there, values: deviceValues(there) }, key) : "", v: v && powered(v, values?.get("online")?.value !== false) };
    });
  }));
  const now = whole(x => g.seen.get(x));
  lasting(f, c, card, now.so && !whole(x => x === ref ? before : g.seen.get(x)).so, now.so, stays, matchText(name, now.items, p, wanted), ref, foundOf(now.items.filter(i => i.so && i.name)));
}

// Whether a group is what a card says, and which of its devices are so
interface Item extends Part { name: string; v?: DeviceValue }
function judged<I extends Item>(p: Record<string, unknown>, wanted: string, all: I[]): { so: boolean; items: (I & { so: boolean })[]; sum: DeviceValue | null } {
  const op = p.op as "is", match = p.match as Match, items = all.map(i => ({ ...i, so: !!i.v && compare(i.v, (i.op ?? op) as "is", i.value ?? wanted) })), sum = isSum(match) ? together(all.map(i => i.v), match) : null;
  return { items, sum, so: isSum(match) ? !!sum && compare(sum, op, wanted) : matches(items.map(i => i.so), match, p.least as number | undefined) };
}
const foundOf = (items: Item[]): Found => ({ names: [...new Set(items.map(i => i.name))], parts: items.map(({ device, key }) => ({ device, key })) });

// A lamp without its power (the wall switch is off) says what it was: it isn't on
const powered = (v: DeviceValue, online: boolean): DeviceValue => v.power ? { ...v, value: !!v.value && online } : v;

type Match = (typeof MATCH)[number];
const groupName = (p: Record<string, unknown>) => String(p.name ?? "") || (p.lights === undefined ? "Group" : "Lights");
const matchText = (name: string, items: Item[], p: Record<string, unknown>, wanted: string) =>
  `${groupText(name === "Lights" ? "the lights" : name, items.find(i => i.v && i.also === undefined)?.v, { op: String(p.op), wanted, tense: "is", match: String(p.match), least: p.least as number | undefined, also: looksOf(items, i => (i as Item).v) })}${p.been ? ` for ${spanText(Number(p.been))}` : ""}`;

function changed(was: DeviceValue, is: DeviceValue, op: string, wanted: string): boolean {
  if (op === "changes") return JSON.stringify(was.value) !== JSON.stringify(is.value);
  if (op === "becomes") return compare(is, "is", wanted) && !compare(was, "is", wanted);
  return compare(is, op as "above", wanted) && !compare(was, op as "above", wanted) && (was.unset || numberOf(was.value) !== null);
}
// What a change was, in words: "Entrance Door opened"
const becameText = (d: Spoken, is: DeviceValue, op: string, wanted: string) => stateText(d, is, { op: op === "becomes" ? "is" : op, wanted: op === "changes" ? valueText(is, is.value) : wanted, tense: "was" });

// ── Variables, web addresses ─────────────────────────────────────────────────

// Also from its page (Configure → Variables)
export async function setVariable(name: string, how: string, value: string): Promise<string> {
  const about = `variable:${variableKey(name)}`;
  touch(about);
  const kept = await keep(0, variableKey(name), stored => {
    const now = variableNow(name, stored);
    if (how === "toggle") return compare(now, "is", "on") ? "off" : "on";
    return how === "add" ? String(Number(((numberOf(now.value) ?? 0) + (numberOf(value) ?? 0)).toFixed(6))) : value.trim();
  });
  const was = variableNow(name, kept.was), is = variableNow(name, kept.value);
  for (const f of g.flows) for (const c of f.graph.cards) {
    const p = c.params, op = String(p.op), wanted = String(p.value ?? "");
    if (c.type === "variable_changes" && variableKey(String(p.name)) === variableKey(name) && changed(was, is, op, wanted)) start(f, [c.id], becameText({ name, values: [] }, { ...is, label: name }, op, wanted), 0, about);
  }
  for (const w of g.waits) w.look();
  return String(is.value);
}

// Whether a flow is started by this address
export const addressOpened = (key: string, said: string) => startAll("webhook", p => p.key === key, `Its web address was opened${said ? `: ${said.slice(0, 200)}` : ""}`, 0, `hook:${key}`, said || undefined) > 0;

// ── Time ─────────────────────────────────────────────────────────────────────

// The minutes since the last tick, once each: a late tick catches up, a clock set back a little doesn't repeat one
async function minuteTick() {
  if (g.ticking) return;
  g.ticking = true;
  try { await catchUp(); } finally { g.ticking = false; }
}
async function catchUp() {
  const minute = Math.floor(Date.now() / 60_000), last = g.minute ?? minute - 1;
  if (minute <= last && last - minute < 5) return;
  if (!g.flows.length && !g.waits.size) { g.minute = minute; return; }
  const { timezone } = await getDateTimePrefs();
  const sun = g.flows.some(f => f.graph.cards.some(c => c.type === "sun")) ? await homeSun() : null;
  if (await learnLamps().catch(lost)) rewatch();   // times go on without it
  g.minute = minute;   // only now: had the database failed above, the next tick catches these up
  for (let m = minute - last > 5 || minute < last ? minute : last + 1; m <= minute; m++) {
    for (const f of g.flows) for (const c of f.graph.cards) {
      if (isDue(c, m, timezone, sun)) start(f, [c.id], c.type === "time" ? "The time" : c.type === "interval" ? `Every ${c.params.minutes} minutes` : c.params.event === "sunrise" ? "Sunrise" : "Sunset");
    }
    for (const w of g.waits) w.minute(m);
  }
}

// ── Running a flow ───────────────────────────────────────────────────────────

// What a look found: the devices by name, and which of their values
interface Found { names?: string[]; parts?: Part[]; answer?: string }
interface Run {
  flow: FlowSummary; by: string; trigger: string; log: string[]; depth: number; test: boolean; device: DeviceGet;
  begun: Found;                    // what started it
  found: Map<string, Found>;       // by card: what it found, and what it brought ({The answer})
  before: Map<string, Before>;     // the devices it changed, as they were
  turnedOff: boolean;              // by itself, so it goes on
  ended?: string;                  // why it stops at its next card
}
// Of the cards that lead to this one, the last that found or brought something: ways beside it don't mix
function lastOf<K extends keyof Found>(run: Run, card: string, what: K): Found[K] {
  const been = new Set([card]), queue = [card];
  for (const id of queue) for (const w of run.flow.graph.wires) if (w.to === id && !been.has(w.from)) {
    const has = run.found.get(w.from)?.[what];
    if (has !== undefined) return has;
    been.add(w.from);
    queue.push(w.from);
  }
  return run.begun[what];
}
const brings = (run: Run, card: string, found: Found) => { run.found.set(card, { ...run.found.get(card), ...found }); };
// A device before this run changes it
const changing = (run: Pick<Run, "before">, ref: string, d: Device, keys: string[]) => { let was = run.before.get(ref); if (!was) run.before.set(ref, was = new Map()); noteBefore(was, d, keys); };

class Stopped extends Error {}

const NO_HOME = "Set Home in Location → Zones first";
const topicKey = (broker: number, topic: string) => `mqtt:${broker}:${topic}`;
const touch = (key: string) => { g.touched.set(key, Date.now()); };

// Whether this start is one too many of those the flows cause themselves (a flow that waits for a message and sends it,
// or two that switch each other's device). It can start again once it has been quiet for a minute
function loops(f: FlowSummary, key: string, trigger: string): boolean {
  const now = Date.now();
  if (now - (g.touched.get(key) ?? 0) > ECHO) return false;
  const e = g.echoes.get(f.id) ?? { at: [], told: false };
  g.echoes.set(f.id, e);
  e.at = e.at.filter(t => now - t < 60_000);
  if (!e.at.length) e.told = false;
  if (e.at.length < ECHOES) { e.at.push(now); return false; }
  if (!e.told) {
    e.told = true;
    console.error(`[flows] ${f.name}: stopped, its own actions keep starting it`);
    recordRun(f.id, trigger, "stopped", `Stopped: what flows do keeps starting this flow (${ECHOES} times in a minute). Change what starts it, or what it does`, new Date()).catch(() => {});
  }
  return true;
}

// What some runs are doing ends: at once where they wait, else at their next card
function endRuns(which: (r: Run) => boolean, why: string): number {
  const ending = [...g.runs].filter(which);
  for (const r of ending) r.ended ??= why;
  for (const w of [...g.waits]) if (ending.includes(w.run)) w.end(why);
  return ending.length;
}

// Holds a run up at a card. true: what it waited for is so (now), or came with a minute (due); false: `patience` is over
interface Hold { refs?: string[]; now?: () => Promise<boolean>; stays?: number; due?: (minute: number) => Promise<boolean>; patience?: number }
async function hold(run: Run, c: FlowCard, { refs = [], now, stays = 0, due, patience }: Hold): Promise<boolean> {
  const others = [...g.waits].filter(w => w.run.flow.id === run.flow.id && w.card === c.id), again = c.params.again ?? "each";
  if (again === "ignore" && others.length) throw new Stopped("Stopped: it is waiting here already");
  if (again === "restart") for (const w of others) w.end("Stopped: the flow got here again, so the wait started over");
  else if (others.length >= MAX_WAITS) throw new Stopped(`Stopped: ${MAX_WAITS} are waiting here already`);
  return new Promise((resolve, reject) => {
    let steady: NodeJS.Timeout | undefined, late: NodeJS.Timeout | undefined, looking = false, twice = false, over = false;
    const done = (end: () => void) => {
      if (over) return;
      over = true;
      clearTimeout(steady);
      clearTimeout(late);
      g.waits.delete(w);
      if (refs.some(ref => !watchedRefs().has(ref))) rewatch();
      end();
    };
    const look = async () => {
      if (!now || over) return;
      if (looking) { twice = true; return; }
      looking = true;
      do {
        twice = false;
        const so = await now().catch(() => false);   // can't be read now: not yet
        if (so && !stays) done(() => resolve(true));
        else if (so) steady ??= setTimeout(() => done(() => resolve(true)), stays * 1000);
        else { clearTimeout(steady); steady = undefined; }
      } while (twice);
      looking = false;
    };
    const minute = (m: number) => { if (due) due(m).then(so => { if (so) done(() => resolve(true)); }, () => {}); else look(); };
    const w: Wait = { run, card: c.id, refs, look, minute, end: why => done(() => reject(new Stopped(why))) };
    const known = watchedRefs(), watched = refs.every(ref => known.has(ref));
    g.waits.add(w);
    if (!watched) rewatch();
    if (patience !== undefined) late = setTimeout(() => done(() => resolve(false)), patience);
    if (due) minute(Math.floor(Date.now() / 60_000)); else look();
  });
}

// about: the device or topic that started it, if one did
function start(f: FlowSummary, from: string[], trigger: string, depth = 0, about?: string, begun: Found = {}) {
  if (about && loops(f, about, trigger)) return;
  runFlow(f, from, trigger, { depth, begun }).catch(err => console.error(`[flows] ${f.name}: ${describeError(err)}`));
}

// Follows the wires from the starting cards (a card several of them lead to runs once): a card with several outputs
// chooses one, Then cards act and pass on when done, also when one failed. Every step is written to the run's log
export async function runFlow(f: FlowSummary, from: string[], trigger: string, { depth = 0, test = false, begun = {} as Found } = {}): Promise<{ result: FlowRun["result"]; detail: string }> {
  const startedAt = new Date();
  const cards = new Map(f.graph.cards.map(c => [c.id, c]));
  const log: string[] = [];
  const devices = new Map<number, Promise<Device[] | null>>();
  const repeating = new Set<string>(), joins = new Map<string, number>();   // joins: "Wait for all" cards some ways have reached
  let steps = 0, acted = 0, failed = 0, problem = "";
  const run: Run = {
    flow: f, by: `Flow: ${f.name}`, trigger, log, depth, test, turnedOff: false, begun, found: new Map(), before: new Map(),
    device: async ref => {
      const d = await deviceNow(String(ref), devices);
      if (!d) throw new Error("The device wasn't found (its integration didn't answer, or it was removed)");
      return d;
    },
  };

  async function follow(ids: string[], branch?: string) {
    const next = new Map<FlowCard, number>();
    for (const w of f.graph.wires) if (ids.includes(w.from) && w.branch === branch) { const c = cards.get(w.to); if (c) next.set(c, (next.get(c) ?? 0) + 1); }
    await Promise.all([...next].map(([c, wires]) => visit(c, wires)));
  }
  // Every card the wires lead to from these, up to `end`
  function after(ids: string[], branch?: string, end?: string): Set<string> {
    const found = new Set(branch ? [] : ids), queue = f.graph.wires.filter(w => ids.includes(w.from) && (!branch || w.branch === branch)).map(w => w.to);
    for (const id of queue) if (!found.has(id)) { found.add(id); if (id !== end) queue.push(...f.graph.wires.filter(w => w.from === id).map(w => w.to)); }
    return found;
  }
  // Nothing else is under way: a "Wait for all" that some ways never reached (an And card chose another) goes on
  async function settle(among?: Set<string>) {
    for (let id; (id = [...joins.keys()].find(x => !among || among.has(x))) !== undefined;) { joins.delete(id); await follow([id]); }
  }
  async function visit(c: FlowCard, wires: number) {
    if (run.ended) { if (log.at(-1) !== run.ended) log.push(run.ended); return; }
    if (++steps > MAX_STEPS) { if (steps === MAX_STEPS + 1) log.push("Stopped: too many steps (a loop?)"); return; }
    const label = CARD_TYPES[c.type].label;
    if (c.type === "join") {
      const before = after(from, undefined, c.id), all = f.graph.wires.filter(w => w.to === c.id && before.has(w.from)).length, here = (joins.get(c.id) ?? 0) + wires;
      if (here < all) { joins.set(c.id, here); return; }
      joins.delete(c.id);
      return follow([c.id]);
    }
    if (c.type === "repeat") {
      if (repeating.has(c.id)) return;   // its own end leads back to it: this turn is done
      repeating.add(c.id);
      const times = Number(c.params.times), inside = after([c.id], "each", c.id);
      for (let n = 1; n <= times && !run.ended && steps <= MAX_STEPS; n++) { log.push(`Repeat: ${n} of ${times}`); await follow([c.id], "each"); await settle(inside); }
      repeating.delete(c.id);
      return follow([c.id], "done");
    }
    if (CARD_TYPES[c.type].kind === "and") {
      let way = c.type === "choose" ? "else" : "no";
      const said = () => outputsOf(c).find(o => o.id === way)?.label;
      try {
        const { way: goes, what, now } = c.type === "choose" ? await chosen(c, run) : await check(c, run).then(x => ({ ...x, way: x.so ? "yes" : "no" }));
        way = goes;
        log.push(`${what}: ${said()}${now === undefined ? "" : ` (now ${now})`}`);
      } catch (err) { log.push(`${label}: ${describeError(err)} → ${said()}`); }
      return follow([c.id], way);
    }
    let way = c.type === "wait_until" ? "yes" : undefined;
    try {
      if (c.type === "wait_until") {
        const since = Date.now();
        if (!await waitUntil(c, run)) way = "no";
        const took = (Date.now() - since) / 1000;
        log.push(`${label}: ${way === "no" ? "took too long" : "it is so"} (${spanText(took < 10 ? took : Math.round(took))})`);
      } else log.push(await act(c, run));
      acted++;
    } catch (err) {
      if (err instanceof Stopped) { log.push(err.message); return; }
      failed++;
      const what = `${label}: failed: ${describeError(err)}`;
      problem ||= what;
      log.push(what);
      if (way) way = "no";   // it can't be waited for: not so
    }
    await follow([c.id], way);
  }

  g.runs.add(run);
  const isWhen = (id: string) => CARD_TYPES[cards.get(id)!.type].kind === "when";
  try { await Promise.all([follow(from.filter(isWhen)), ...from.filter(id => !isWhen(id)).map(id => visit(cards.get(id)!, 0))]); await settle(); } finally { g.runs.delete(run); }
  const result: FlowRun["result"] = failed ? "failed" : acted ? "ok" : "stopped";
  const detail = log.join("\n") || "Nothing is joined to the card that started it";
  await recordRun(f.id, trigger, result, detail, startedAt).catch(err => console.error(`[flows] ${f.name}: run not saved: ${describeError(err)}`));
  if (failed && !test && depth < MAX_DEPTH) startAll("flow_fails", (p, other) => other.id !== f.id && (!p.flow || p.flow === f.id), `${f.name} failed: ${problem}`, depth + 1);
  return { result, detail };
}

type DeviceGet = (ref: unknown) => Promise<Device>;

// What a card compares: a device's value or a variable, as it is now
async function valueOf(p: Record<string, unknown>, device: DeviceGet): Promise<DeviceValue> {
  if (typeof p.name === "string") return variableNow(p.name, await variable(p.name));
  const d = await device(p.device), v = deviceValues(d).find(x => x.key === p.key);
  if (!v) throw new Error(`${d.name} has no ${String(p.key)}`);
  return v;
}

// Which case of "Choose by value" it is
async function chosen(c: FlowCard, { device }: Run): Promise<{ way: string; what: string; now?: string }> {
  const v = await valueOf(c.params, device);
  return { way: (c.params.cases as { id: string; op: (typeof COMPARE)[number]; value: string }[]).find(x => compare(v, x.op, x.value))?.id ?? "else", what: c.params.name ? v.label : await device(c.params.device).then(d => valueName({ ...d, values: deviceValues(d) }, v)), now: nowText(v) };
}
const nowText = (v: DeviceValue) => v.unset ? "off" : v.value === null ? "unknown" : valueText(v, v.value);

// What a card sets or compares with: written on it, or what another device or a variable is now
interface At { device: DeviceGet; answer?: string }
const NO_ANSWER = "No web request, message or AI has brought an answer yet";
async function wantedOf(p: Record<string, unknown>, { device, answer }: At): Promise<unknown> {
  const o = p.other as Other | undefined;
  if (!o) return p.value;
  if (o.answer) {
    if (answer === undefined) throw new Error(NO_ANSWER);
    const n = numberOf(answer.trim());
    if (!o.plus) return answer.trim();
    if (n === null) throw new Error("The answer isn't a number");
    return Number((n + o.plus).toFixed(6));
  }
  const v = await valueOf(o.variable ? { name: o.variable } : { device: o.device, key: o.key }, device), is = v.unset ? (o.plus ? 0 : "off") : v.value;
  if (is === null) throw new Error(`${v.label} isn't known now`);
  if (!o.plus) return v.kind === "switch" ? (is ? "on" : "off") : v.kind === "online" ? (is ? "online" : "offline") : is;
  const n = numberOf(is);
  if (n === null) throw new Error(`${v.label} isn't a number`);
  return Number((n + o.plus).toFixed(6));
}

function known(p: Record<string, unknown>) {
  if (p.gone) throw new Error("The group was removed");
  if (!(p.parts as Part[] | undefined)?.length && !(p.devices as string[] | undefined)?.length && p.lights === undefined) throw new Error(`Nothing in ${p.name || "the group"} can do that`);
}

// Whether a value has been so for as long as the card wants, by its device's history
async function longSo(ref: string, v: DeviceValue, op: (typeof COMPARE)[number], wanted: string, seconds: number): Promise<boolean> {
  const { integrationId, deviceId } = splitRef(ref);
  const since = await soSince(integrationId, deviceId, v.label, word => compare({ ...v, value: v.kind === "switch" ? word === "on" : v.kind === "online" ? word === "online" : v.options?.find(o => o.label === word)?.value ?? word }, op, wanted));
  return !since || Date.now() - since.getTime() >= seconds * 1000;
}

// A card's group as it is now. What can't be read isn't so, and is said by its name
async function lookAt(card: Record<string, unknown>, at: At): Promise<{ so: boolean; found: Found; what: string; now: string }> {
  const p = withDevices(card), { device } = at;
  known(p);
  const wanted = String(await wantedOf(p, at) ?? ""), match = p.match as Match, lights = p.lights !== undefined, all: (Item & { online: boolean })[] = [];
  const refs = lights ? await lampsIn(Number(p.lights)) : refsOf(p);
  if (lights && p.lights && !(await listAreas()).some(a => a.id === p.lights)) throw new Error("The area was removed");
  const there = await Promise.all(refs.map(ref => device(ref).catch(() => null)));
  if (refs.length && !there.some(Boolean)) throw new Error("None of the devices answered");
  refs.forEach((ref, i) => {
    const d = there[i], values = d ? deviceValues(d) : [];
    for (const part of lights ? d ? lightsOf(d).map((s): Part => ({ device: ref, key: s.key })) : [] : (p.parts as Part[]).filter(x => x.device === ref)) {
      const { key } = part, v = values.find(x => x.key === key);
      all.push({ ...part, name: d ? partName({ ...d, values }, key) : "a device that didn't answer", v: v && powered(v, d!.online), online: !!d?.online });
    }
  });
  const now = judged(p, wanted, all), op = p.op as "is";
  if (p.been && !isSum(match)) {
    await Promise.all(now.items.map(async i => { if (i.so) i.so = await longSo(i.device, i.v!, (i.op ?? op) as "is", i.value ?? wanted, Number(p.been)); }));
    now.so = matches(now.items.map(i => i.so), match, p.least as number | undefined);
  }
  const found = foundOf(now.items.filter(i => match === "all" && !now.so ? !i.so : i.so)), names = found.names!, few = names.length > 12 ? `${names.slice(0, 12).join(", ")} and ${names.length - 12} more` : names.join(", ");
  return { so: now.so, found, what: matchText(groupName(p), now.items, p, wanted), now: isSum(match) ? now.sum ? nowText(now.sum) : "unknown" : `${match === "all" && !now.so ? "not: " : ""}${few || "none"}` };
}

// What a check looked at and what it found, for the log: "Hall Door is open: No (now Closed)"
const OPS: Record<string, string> = { is: "is", is_not: "is not", above: "is above", below: "is below", contains: "contains" };
async function check(c: FlowCard, run: Run): Promise<{ so: boolean; what: string; now?: string }> {
  const at = { device: run.device, answer: lastOf(run, c.id, "answer") };
  if (c.type === "group_is") { const { found, ...said } = await lookAt(c.params, at); brings(run, c.id, found); return said; }
  if (c.type === "device_is") {
    const p = c.params, v = await valueOf(p, run.device), d = await run.device(p.device), op = p.op as "is", wanted = String(await wantedOf(p, at) ?? "");
    const so = compare(v, op, wanted) && (!p.been || await longSo(String(p.device), v, op, wanted, Number(p.been)));
    return { so, what: `${stateText({ ...d, values: deviceValues(d) }, v, { op, wanted, tense: "is" })}${p.been ? ` for ${spanText(Number(p.been))}` : ""}`, now: nowText(v) };
  }
  if (c.type === "variable_is") {
    const p = c.params, v = await valueOf(p, run.device), op = p.op as "is", wanted = String(await wantedOf(p, at) ?? "");
    return { so: compare(v, op, wanted), what: stateText({ name: v.label, values: [] }, { ...v, unit: undefined }, { op, wanted, tense: "is" }), now: nowText(v) };
  }
  if (c.type === "answer_is") {
    if (at.answer === undefined) throw new Error(NO_ANSWER);
    const { take, op, value } = c.params as { take?: string; op: string; value: string }, took = take ? pickFrom(at.answer, take) : at.answer.trim();
    if (took === null) throw new Error(`The answer has no value ${take}`);
    const so = op === "contains" ? took.toLowerCase().includes(value.toLowerCase()) : compare({ key: "", label: "", kind: "text", value: took }, op as "is", value);
    return { so, what: `${take || "The answer"} ${OPS[op]} ${value}`, now: took.slice(0, 100) };
  }
  if (c.type === "ai_is") {
    const p = c.params as { question: string; see?: string[]; ai: number }, { yes, why } = await aiDecides({ ...p, flow: run.flow.name, trigger: run.trigger, steps: [...run.log], answer: at.answer });
    brings(run, c.id, { answer: why });
    return { so: yes, what: p.question.length > 100 ? `${p.question.slice(0, 99)}…` : p.question, now: why };
  }
  if (c.type === "chance") return { so: Math.random() * 100 < Number(c.params.percent), what: `${c.params.percent} times in 100` };
  return { so: await isSo(c, run), what: CARD_TYPES[c.type].label };
}

async function isSo(c: FlowCard, { flow }: Run): Promise<boolean> {
  const p = c.params as Record<string, unknown>;
  switch (c.type) {
    case "limit": {
      // The times it said Yes, in the last so many seconds or today
      const { timezone } = await getDateTimePrefs(), now = Date.now(), seconds = p.seconds as number, times = p.times as number;
      const day = (t: number) => { const d = calendarDateIn(new Date(t), timezone); return `${d.y}-${d.m}-${d.d}`; };
      let yes = false;
      await keep(flow.id, c.id, was => {
        const said = (JSON.parse(was ?? "[]") as number[]).filter(t => seconds ? now - t < seconds * 1000 : day(t) === day(now));
        yes = said.length < times;
        return yes ? JSON.stringify([...said, now]) : undefined;
      });
      return yes;
    }
    case "time_between": {
      const { timezone } = await getDateTimePrefs();
      const m = clockIn(new Date(), timezone).minutes, from = p.from as number, to = p.to as number;
      if (from === to) return true;   // the whole day
      return from < to ? m >= from && m < to : m >= from || m < to;
    }
    case "days": {
      const { timezone } = await getDateTimePrefs();
      return isDay(p, calendarDateIn(new Date(), timezone), clockIn(new Date(), timezone).weekday);
    }
    case "sun_is": {
      const sun = await homeSun();
      if (!sun) throw new Error(NO_HOME);
      const { timezone } = await getDateTimePrefs();
      const now = new Date();
      const s = sun(calendarDateIn(now, timezone));
      const up = typeof s === "object" ? now >= s.sunrise && now < s.sunset : s === "day";
      return p.is === "up" ? up : !up;
    }
    case "person_is": return await isIn(p.person as number, p.zone as number) === (p.is === "in");
    default: return false;
  }
}

// Until what the card says is so; false: it took too long
async function waitUntil(c: FlowCard, run: Run): Promise<boolean> {
  const p = c.params as Record<string, unknown>, patience = p.limit ? Number(p.limit) * 1000 : undefined, stays = Number(p.stays ?? 0);
  if (p.what === "time" || p.what === "sun") {
    const { timezone } = await getDateTimePrefs(), card = p.what === "time" ? { type: "time", params: { at: p.at, days: [] } } : { type: "sun", params: p };
    if (p.what === "sun" && !await homeSun()) throw new Error(NO_HOME);
    return hold(run, c, { patience, due: async minute => isDue(card, minute, timezone, p.what === "sun" ? await homeSun() : null) });
  }
  if (p.what === "person") return hold(run, c, { patience, stays, now: () => isSo({ ...c, type: "person_is" }, run) });
  // Looked at afresh each time, never as it was when the run started
  const fresh = async (ref: unknown) => { const d = await deviceNow(String(ref), new Map()); if (!d) throw new Error("The device wasn't found"); return d; }, other = (p.other as Other | undefined)?.device;
  const now = async () => {
    const at = { device: fresh, answer: lastOf(run, c.id, "answer") };
    if (p.what !== "group") return compare(await valueOf(p, fresh), p.op as "is", String(await wantedOf(p, at) ?? ""));
    const { so, found } = await lookAt(p, at);
    brings(run, c.id, found);
    return so;
  };
  await now();   // what can't be found won't come
  const refs = p.what === "group" ? p.lights === undefined ? refsOf(p) : await lampsIn(Number(p.lights)) : p.what === "device" ? [String(p.device)] : [];
  return hold(run, c, { patience, stays, now, refs: other ? [...refs, other] : refs });
}

// A card's texts with the values they name, as they are now
// A web request of a card, sent. One that is refused fails
const ANSWER_KEPT = 5000;
async function askWeb(p: Record<string, unknown>, run: Said): Promise<{ answer: Answered; host: string; name: string }> {
  const i = p.service ? await getIntegration(p.service as number) : null;
  if (p.service && (!i || !isRest(i))) throw new Error("The REST service was removed");
  const saved = i && isRest(i) && p.request ? i.config.requests.find(r => r.id === p.request) : undefined;
  if (p.request && !saved) throw new Error(`The request was removed from ${i?.name}`);
  const r = saved ?? { method: p.method as RestRequest["method"], path: String(p.url ?? ""), body: String(p.body ?? "") };
  const known = saved ? new Map<string, string>() : await filled(p, run, [r.path, r.body ?? ""]), path = fillText(r.path, known, encodeURIComponent), body = r.body && fillText(r.body, known);
  if (i && isRest(i)) {
    const { answer, url } = await sendRest(i, { ...r, path, body });
    if (!answer.ok) throw new Error(refusal(url, answer));
    return { answer, host: i.name, name: saved?.name ?? r.method };
  }
  const url = new URL(path);
  if (url.pathname.startsWith(HOOK)) touch(`hook:${url.pathname.slice(HOOK.length)}`);
  const answer = await webRequest({ url, method: r.method, body: r.method === "GET" || !body ? undefined : body });
  if (!answer.ok) throw new Error(`${url.host} answered ${answer.status}`);
  return { answer, host: url.host, name: r.method };
}

// The same from the card's settings, to see what comes back. Nothing started it: its texts say so
export const tryWeb = async (p: Record<string, unknown>) => (await askWeb(p, { trigger: "A try", which: [], answer: undefined, device: async ref => await deviceNow(String(ref), new Map()) ?? Promise.reject(new Error("no such device")) })).answer;

// What a card's texts can name
interface Said extends At { trigger: string; which: string[] }
async function filled(p: Record<string, unknown>, run: Said, texts: string[]): Promise<Map<string, string>> {
  const used = (name: string) => texts.some(t => textUses(t, name)), known = new Map<string, string>();
  if (["What started it", "Time", "Date"].some(used)) {
    const prefs = await getDateTimePrefs(), now = new Date();
    known.set("What started it", run.trigger).set("Time", formatTimeOfDay(clockIn(now, prefs.timezone).minutes, prefs)).set("Date", formatCalendarDate(calendarDateIn(now, prefs.timezone), prefs));
  }
  known.set("Which ones", run.which.join(", ") || "none").set("How many", String(run.which.length)).set("The answer", run.answer ?? "nothing");
  for (const v of (p.values as TextValue[] | undefined) ?? []) if (used(v.name)) {
    const is = await valueOf(v.variable ? { name: v.variable } : { device: v.device, key: v.key }, run.device).catch(() => null);
    known.set(v.name, is ? nowText(is) : "unknown");
  }
  return known;
}

// Several devices at once: what was done, in words. every: each of them was chosen, so one that can't do it is said
async function tellAll(run: Run, refs: string[], sends: (d: Device, ref: string) => Send[], done: string, every = false): Promise<string> {
  const errors: string[] = [], away: string[] = [], { by, device } = run;
  let told = 0;
  await Promise.all(refs.map(async ref => {
    const { integrationId, deviceId } = splitRef(ref), d = await device(ref).catch(() => null), known = d ?? hubDevices(integrationId)?.devices.find(x => x.id === deviceId);
    let what: Send[] = [];
    try { if (known) what = sends(known, ref); } catch (err) { errors.push(describeError(err)); return; }
    if (!what.length) { if (every) errors.push(known ? `${known.name} can't do that` : "a device wasn't found"); return; }
    if (!d?.online) { away.push(known!.name); return; }
    const i = await getIntegration(integrationId);
    if (!i) return;
    touch(ref);
    changing(run, ref, d, what.map(s => s.control.key));
    try {
      for (const s of what) await controlDevice(i, { deviceId: d.id, deviceName: d.name, key: s.control.key, label: s.control.label, value: s.value, valueLabel: s.valueLabel }, by);
      told++;
    } catch (err) { errors.push(`${d.name}: ${describeError(err)}`); }
  }));
  const text = `${told} device${told === 1 ? "" : "s"} ${done}${away.length ? `; not reached: ${away.join(", ")}` : ""}`;
  if (errors.length || (!told && away.length)) throw new Error([...errors, text].join("; "));
  return text;
}

// Something that sets devices by itself (a scene, an AI) is about to change this one
async function willChange(run: Run, ref: string, key?: string) {
  touch(ref);
  const d = await run.device(ref).catch(() => null);
  if (d) changing(run, ref, d, key ? [key] : []);
}

async function act(c: FlowCard, run: Run): Promise<string> {
  const { flow: f, by, device, depth } = run;
  const p = c.params as Record<string, unknown>, at: Said = { device, trigger: run.trigger, which: lastOf(run, c.id, "names") ?? [], answer: lastOf(run, c.id, "answer") };
  const found = lastOf(run, c.id, "parts") ?? [], NONE = "Nothing to do: the check before it found none";
  switch (c.type) {
    case "device_set": {
      const d = await device(p.device);
      const { integrationId } = splitRef(String(p.device));
      const i = await getIntegration(integrationId);
      // Toggle needs the state of now: through the cloud it can be minutes old
      const now = (p.value === "toggle" || p.by) && i && d.via === "cloud" ? (await loadDevices(i)).devices.find(x => x.id === d.id) ?? d : d;
      const control = now.controls.find(x => x.key === p.key);
      if (!i || !control) throw new Error(`${d.name} has no ${String(p.key)}`);
      if (!d.online) throw new Error(`${d.name} is offline`);
      const values = deviceValues(now), set = values.find(v => v.key === control.key)!, said = (does: Does) => actionText({ ...now, values }, set, { ...does, done: true });
      if (p.back) {
        const back = backSends(now, run.before.get(String(p.device)) ?? new Map(), [control.key]);
        if (!back.length) return `${d.name}: nothing to put back, this run hasn't changed it`;
        touch(String(p.device));
        for (const s of back) await controlDevice(i, { deviceId: d.id, deviceName: d.name, key: s.control.key, label: s.control.label, value: s.value, valueLabel: s.valueLabel }, by);
        return said({ back: true });
      }
      const { value, valueLabel } = p.by ? movedBy(now, control.key, Number(p.by)) : sendOf(now, control.key, await wantedOf(p, at));
      touch(String(p.device));
      changing(run, String(p.device), now, [control.key]);
      await controlDevice(i, { deviceId: d.id, deviceName: d.name, key: control.key, label: control.label, value, valueLabel }, by);
      return said(typeof value === "boolean" ? { on: value } : { to: value === undefined ? "" : valueLabel ?? `${value}` });
    }
    case "area_power": {
      const area = p.area ? (await listAreas()).find(a => a.id === p.area) : { name: "Whole home", devices: (await loadAllDevices()).flatMap(g => g.devices.filter(d => !isNetworkClient(d)).map(d => `${g.integration.id}:${d.id}`)) };
      if (!area) throw new Error("The area was removed");
      // On or off: off when one of them is on
      const on = p.on === "toggle" ? !(await Promise.all(area.devices.map(ref => device(ref).catch(() => null)))).some(d => d?.online && areaSends(d, String(p.what), false).some(s => s.control.type === "switch" && s.control.on)) : p.on === true;
      if (p.only && !found.length) return NONE;
      const mine = (ref: string, d: Device, all: Send[]) => {
        const keys = found.filter(x => x.device === ref).map(x => x.key), powers = deviceValues(d).filter(v => v.power).map(v => v.key), lit = keys.filter(k => powers.includes(k));
        return !p.only || !lit.length ? all : all.filter(s => lit.includes(s.control.key) || !powers.includes(s.control.key));
      };
      return `${area.name}: ${await tellAll(run, p.only ? area.devices.filter(ref => found.some(x => x.device === ref)) : area.devices, (d, ref) => mine(ref, d, areaSends(d, String(p.what), on, p.level as number | undefined)), `turned ${on ? "on" : "off"}${on && p.level ? ` at ${p.level} %` : ""}`)}`;
    }
    case "group_set": {
      const p = expandGroup(c.params, c.params.only ? g.groups.map(x => x.id === c.params.group ? { ...x, members: onlyFound(x.members, found, heldAt) } : x) : g.groups, heldAt);
      if (p.only && !p.gone && !(p.parts as Part[] | undefined)?.length && !(p.devices as string[] | undefined)?.length) return `${p.name}: ${NONE.toLowerCase()}`;
      known(p);
      const whole = (p.devices as string[] | undefined) ?? [], parts = (p.parts as Part[] | undefined) ?? [], refs = [...new Set([...whole, ...parts.map(x => x.device)])], keys = (ref: string) => parts.filter(x => x.device === ref).map(x => x.key);
      let to = p.do as GroupDo | "toggle" | "set" | "back";
      if (to === "back") return `${p.name || "Group"}: ${await tellAll(run, refs.filter(ref => run.before.has(ref)), (d, ref) => {
        const was = run.before.get(ref)!, powers = deviceValues(d).filter(v => v.power).map(v => v.key), mine = keys(ref);
        return backSends(d, was, whole.includes(ref) ? undefined : [...mine, ...[...was.keys()].filter(k => !powers.includes(k))]);
      }, "put back as they were")}`;
      if (to === "set" && p.by) return `${p.name || "Group"}: ${await tellAll(run, refs, (d, ref) => keys(ref).map(key => movedBy(d, key, Number(p.by))), `${Number(p.by) > 0 ? "up" : "down"} by ${Math.abs(Number(p.by))}`, true)}`;
      if (to === "set") {
        const wanted = await wantedOf(p, at);
        return `${p.name || "Group"}: ${await tellAll(run, refs, (d, ref) => keys(ref).map(key => sendOf(d, key, wanted)), wanted === undefined ? "pressed" : `set to ${wanted === true ? "on" : wanted === false ? "off" : wanted}`, true)}`;
      }
      if (to === "toggle") to = (await Promise.all(refs.map(async ref => { const d = await device(ref).catch(() => null); return d && (whole.includes(ref) ? isOn(d) : d.online && d.controls.some(x => x.type === "switch" && x.on && keys(ref).includes(x.key))); }))).some(Boolean) ? "off" : "on";
      const act = to, said = act === "on" ? `turned on${p.level ? ` at ${p.level} %` : ""}` : act === "off" ? "turned off" : act === "open" ? "opened" : "closed";
      return `${p.name || "Group"}: ${await tellAll(run, refs, (d, ref) => whole.includes(ref) ? groupSends(d, act, p.level as number | undefined) : keys(ref).map(key => sendOf(d, key, act === "on")), said, true)}`;
    }
    case "scene": {
      const scene = await getScene(p.scene as number);
      if (!scene) throw new Error("The scene was removed");
      for (const a of scene.actions) await willChange(run, `${a.integrationId}:${a.deviceId}`, a.key);
      const failed = await runScene(scene, by);
      if (failed.length) throw new Error(`${scene.name}: ${failed.join("; ")}`);
      return `Scene ${scene.name} set`;
    }
    case "delay": {
      const a = p.seconds as number, b = (p.upTo as number | undefined) ?? a, part = Number.isInteger(a) && Number.isInteger(b) ? 1 : 1000;   // whole seconds stay whole
      const seconds = Math.round((Math.min(a, b) + Math.random() * Math.abs(b - a)) * part) / part;
      await hold(run, c, { patience: seconds * 1000 });
      return `Waited ${spanText(seconds)}`;
    }
    case "variable_set": {
      const text = String(await wantedOf(p, at) ?? "");
      return `${p.name} is now ${await setVariable(String(p.name), String(p.how), p.how === "set" && !p.other ? fillText(text, await filled(p, at, [text])).slice(0, 255) : text)}`;
    }
    case "flow_stop": {
      const id = (p.flow as number) || f.id, target = id === f.id ? f : await getFlow(id);
      if (!target) throw new Error("The flow was removed");
      const ended = endRuns(r => r !== run && r.flow.id === id, `Stopped by the flow ${f.name}`);
      return `Flow ${target.name}: ${ended ? `${ended} run${ended === 1 ? "" : "s"} stopped` : "nothing to stop"}`;
    }
    case "flow_enable": {
      const id = (p.flow as number) || f.id;
      const target = await getFlow(id);
      if (!target) throw new Error("The flow was removed");
      await setFlowEnabled(id, p.enabled as boolean);
      if (id === f.id) run.turnedOff = !p.enabled;
      await reloadFlows();
      return `Flow ${target.name} turned ${p.enabled ? "on" : "off"}`;
    }
    case "flow_run": {
      if (depth >= MAX_DEPTH) throw new Error("Too many flows starting each other");
      const target = await getFlow(p.flow as number);
      if (!target) throw new Error("The flow was removed");
      if (!target.enabled) throw new Error(`Flow ${target.name} is off`);
      const starts = startsOf(target.graph);
      if (!starts.length) throw new Error(`Flow ${target.name} has no action to run`);
      if (p.wait) {
        const { result, detail } = await runFlow(target, starts, `Started by flow ${f.name}`, { depth: depth + 1, begun: { answer: at.answer } });
        if (result === "failed") throw new Error(`Flow ${target.name} failed: ${detail.split("\n").find(l => l.includes("failed")) ?? detail}`);
        return `Flow ${target.name} done`;
      }
      start(target, starts, `Started by flow ${f.name}`, depth + 1, undefined, { answer: at.answer });
      return `Flow ${target.name} started`;
    }
    case "mqtt_send": {
      const i = await getIntegration(p.broker as number);
      if (!i) throw new Error("The MQTT integration was removed");
      touch(topicKey(i.id, String(p.topic)));
      const text = String(p.payload ?? "");
      await sendMqtt(i, String(p.topic), fillText(text, await filled(p, at, [text])), p.retain === true);
      return `Message sent to ${p.topic}`;
    }
    case "notify": {
      const title = String(p.title ?? ""), message = String(p.message), known = await filled(p, at, [title, message]);
      const sent = await notifyFlow(fillText(title, known).slice(0, 100), fillText(message, known).slice(0, 500), p.to as string[] | undefined);
      return `Notification sent to ${sent} device${sent === 1 ? "" : "s"}`;
    }
    case "sms": {
      const i = await findSms(), message = String(p.message);
      if (!i) throw new Error(NO_SMS);
      return `Text message sent to ${(await sendSms(i, p.to as string[], fillText(message, await filled(p, at, [message])).slice(0, SMS_LONGEST))).join(", ")}`;
    }
    case "web_request": {
      const { answer, host, name } = await askWeb(p, at), took = p.take ? pickFrom(answer.text, String(p.take)) : answer.text.trim();
      if (took === null) throw new Error(`${host} answered ${answer.status}, without a value ${p.take}`);
      brings(run, c.id, { answer: took.slice(0, ANSWER_KEPT) });
      return `${name} sent to ${host}: answered ${answer.status}${p.take ? `, ${p.take} is ${took.slice(0, 100)}` : ""}`;
    }
    case "ai_notify": {
      const title = String(p.title ?? ""), to = p.to as string[] | undefined, phones = (n: number) => `${n} device${n === 1 ? "" : "s"}`;
      await flowPhones(to);   // nobody to tell: the AI isn't asked
      let words: string;
      try { words = await writeNotification({ ai: Number(p.ai ?? 0), instructions: String(p.instructions), flow: f.name, trigger: run.trigger, steps: [...run.log], answer: at.answer }); }
      catch (err) {
        // What happened is told all the same, in plain words
        const sent = await notifyFlow(title || f.name, run.trigger, to);
        throw new Error(`the AI didn't write it: ${describeError(err)}. “${run.trigger}” was sent to ${phones(sent)} instead`);
      }
      return `Notification sent to ${phones(await notifyFlow(title, words, to))}: “${words}”`;
    }
    case "ai_do": {
      const said = await aiActs({
        ai: Number(p.ai ?? 0), instructions: String(p.instructions), flow: f.name, trigger: run.trigger, steps: [...run.log], answer: at.answer,
        changing: (ref, key) => willChange(run, ref, key),
        start: id => act({ ...c, type: "flow_run", params: { flow: id } }, run),
      }).catch(err => { throw new Error(`the AI didn't do it: ${describeError(err)}`); });
      brings(run, c.id, { answer: said.slice(0, ANSWER_KEPT) });
      return `AI: ${said.slice(0, 500)}`;
    }
    case "say": {
      const ears = await findEars(), message = String(p.message), refs = p.speakers as string[];
      if (!ears) throw new Error(NO_EARS);
      const text = fillText(message, await filled(p, at, [message])), sound = await speak(ears, text, AbortSignal.timeout(60_000)), errors: string[] = [];
      for (const ref of refs) try { esphomeSays(ref, text, address => `${address}/api/voice/sound/${keepSound(sound.type, sound.file)}`); } catch (err) { errors.push(describeError(err)); }
      const said = `“${text}” said on ${refs.length - errors.length} speaker${refs.length - errors.length === 1 ? "" : "s"}`;
      if (errors.length) throw new Error([...errors, said].join("; "));
      return said;
    }
    case "email": {
      const subject = String(p.subject), message = String(p.message), known = await filled(p, at, [subject, message]), to = p.to as string[];
      for (const x of to) if (!await sendMail(x, fillText(subject, known).replace(/\s+/g, " ").slice(0, 200), fillText(message, known).split("\n"))) throw new Error("No email server is set up");
      return `Email sent to ${to.join(", ")}`;
    }
    default: throw new Error("Not an action");
  }
}

// Test, and a flow started by voice
export async function testFlow(flowId: number, trigger: string) {
  const f = await getFlow(flowId);
  if (!f) return null;
  const starts = startsOf(f.graph), kindOf = (id: string) => CARD_TYPES[f.graph.cards.find(c => c.id === id)!.type].kind;
  if (!starts.length) return { result: "stopped" as const, detail: "It has no action yet. Add a Then card" };
  const done = await runFlow(f, starts, trigger, { test: true });
  // It did what its cards say, but nothing leads to them: said, or it would seem to work
  const alone = kindOf(starts[0]) !== "when" && f.graph.cards.some(c => CARD_TYPES[c.type].kind === "when");
  return alone ? { ...done, detail: `${done.detail}\nThe When card isn't joined to these cards, so it won't start them. Drag a line from its dot` } : done;
}
