import assert from "node:assert/strict";
import { test } from "node:test";
import { isOn, weekOf } from "@/lib/automations/calendar";
import { onlyFound, type DeviceGroup } from "@/lib/automations/device-groups";
import { buildFlow } from "@/lib/automations/flow-build";
import { deviceValues, matches, together, type Catalog, type DeviceValue } from "@/lib/automations/flow-types";
import { backSends, movedBy, noteBefore, sendOf, type Before } from "@/lib/automations/group";
import { buildDashboard, describe } from "@/lib/dashboards/build";
import { card, type Layout } from "@/lib/dashboards/types";
import { sinceIn } from "@/lib/integrations/history";
import type { Device } from "@/lib/integrations/types";

const lamp = (id: string, on: boolean, level = 40): Device => ({ id, name: `Lamp ${id}`, kind: "light", online: true, details: [], readings: [], controls: [
  { type: "switch", key: "on", label: "Light", on }, { type: "number", key: "brightness", label: "Brightness", value: level, min: 0, max: 100, step: 1, unit: "%" },
] }) as unknown as Device;
const double = { id: "d", name: "Double", kind: "switch", online: true, details: [], readings: [], controls: [{ type: "switch", key: "a", label: "Left", on: true }, { type: "switch", key: "b", label: "Right", on: false }] } as unknown as Device;
const camera = { id: "c", name: "Door Camera", kind: "camera", online: true, details: [], readings: [], controls: [] } as unknown as Device;
const all = new Map([["1:a", lamp("a", true)], ["1:b", lamp("b", false)], ["1:d", double], ["1:c", camera]]);
const look = (ref: string) => { const d = all.get(ref); return d && { kind: d.kind, values: deviceValues(d) }; };
const groups: DeviceGroup[] = [{ id: 1, name: "Lights", members: [{ device: "1:a" }, { device: "1:b" }, { device: "1:d" }] }];
const catalog: Catalog = {
  devices: [...all].map(([ref, d]) => ({ ref, name: d.name, integration: "Home", kind: d.kind, online: true, values: deviceValues(d) })), groups,
  scenes: [], areas: [{ id: 3, name: "Hall" }], flows: [], zones: [], people: [], recipients: [], brokers: [], services: [], sms: null, ais: [{ id: 5, name: "AI" }], speakers: [{ id: "1:s", name: "Hall Speaker" }], email: true, home: true, unread: [], variables: [],
};
const build = (cards: { id: string; type: string; params?: object }[]) => buildFlow({ name: "T", cards: [{ id: "w", type: "time", params: { at: 0, days: [] } }, ...cards], wires: cards.map((c, i) => ({ from: i ? cards[i - 1].id : "w", to: c.id, ...(i && /_is$/.test(cards[i - 1].type) ? { branch: "yes" } : {}) })) }, catalog);
const wrong = (cards: Parameters<typeof build>[0], says: RegExp) => { const b = build(cards); assert.ok(!b.ok && b.errors.some(e => says.test(e)), JSON.stringify(b)); };
const fine = (cards: Parameters<typeof build>[0]) => { const b = build(cards); assert.ok(b.ok, JSON.stringify(b)); return b.graph; };
const LEFT_ON = { id: "g", type: "group_is", params: { group: 1, of: "power", match: "any", op: "is", value: "on" } };

test("only the lights that were found are meant, also one of a double switch", () => {
  assert.deepEqual(onlyFound(groups[0].members, [{ device: "1:a", key: "on" }, { device: "1:d", key: "a" }], look), [{ device: "1:a" }, { device: "1:d", key: "a" }]);
  assert.deepEqual(onlyFound(groups[0].members, [], look), []);
  assert.deepEqual(onlyFound([{ device: "1:d", key: "b" }], [{ device: "1:d", key: "a" }], look), []);
  assert.deepEqual(onlyFound(groups[0].members, [{ device: "1:b", key: "online" }], look), [{ device: "1:b" }], "found by something else than its power: the device");
});

test("the builder takes “tell me and turn those off”, and wants something that finds them", () => {
  fine([LEFT_ON, { id: "o", type: "group_set", params: { group: 1, do: "off", only: "found" } }]);
  fine([LEFT_ON, { id: "o", type: "area_power", params: { area: 3, what: "lights", on: false, only: "found" } }]);
  wrong([{ id: "o", type: "group_set", params: { group: 1, do: "off", only: "found" } }], /needs a card before it that finds/);
});

test("what a flow changed goes back as it was", () => {
  const on = lamp("a", true, 40), off = lamp("b", false, 70), was: Before = new Map(), wasOff: Before = new Map();
  noteBefore(was, on, ["brightness"]); noteBefore(wasOff, off, ["brightness"]);
  noteBefore(was, lamp("a", false, 5), ["on", "brightness"]);   // later: the first counts
  assert.deepEqual(backSends(on, was).map(s => [s.control.key, s.value]), [["on", true], ["brightness", 40]]);
  assert.deepEqual(backSends(off, wasOff).map(s => [s.control.key, s.value]), [["on", false]], "its brightness would light it");
  assert.deepEqual(backSends(on, new Map()), []);
});

test("up or down from what it is now, never past its range", () => {
  assert.equal(movedBy(lamp("a", true, 40), "brightness", -15).value, 25);
  assert.equal(movedBy(lamp("a", true, 95), "brightness", 20).value, 100);
  assert.throws(() => movedBy(lamp("a", true), "on", 1), /isn't a number/);
  fine([{ id: "s", type: "device_set", params: { device: "1:a", key: "brightness", by: -10 } }]);
  wrong([{ id: "s", type: "device_set", params: { device: "1:a", key: "on", by: 1 } }], /needs a number/);
});

test("at least so many, their average and their total", () => {
  assert.ok(matches([true, true, false], "least", 2) && !matches([true, false], "least", 2) && !matches([], "all") && matches([], "none"));
  const n = (value: number | null) => ({ key: "t", label: "T", kind: "number", value, unit: "W" }) as DeviceValue;
  assert.equal(together([n(10), n(null), undefined, n(20)], "average")!.value, 15);
  assert.equal(together([n(10), n(20)], "total")!.value, 30);
  assert.equal(together([n(null)], "total"), null);
  fine([{ id: "g", type: "group_is", params: { group: 1, of: "number:Brightness", match: "average", op: "above", value: "30" } }]);
  wrong([{ id: "g", type: "group_is", params: { group: 1, of: "power", match: "average", op: "is", value: "on" } }], /above/);
  wrong([{ id: "g", type: "group_is", params: { group: 1, of: "power", match: "least", op: "is", value: "on" } }], /least/);
});

test("how long something has been so, by its history", () => {
  const at = (m: number) => new Date(1_000_000 - m * 60_000), says = (w: string) => w === "on";
  assert.deepEqual(sinceIn([{ text: "Light turned on", at: at(12) }, { text: "Light turned off", at: at(50) }], "Light", says), at(12));
  assert.deepEqual(sinceIn([{ text: "Brightness set to 4 %", at: at(1) }, { text: "Light turned on", at: at(5) }, { text: "Light turned on", at: at(12) }, { text: "Light turned off", at: at(50) }], "Light", says), at(12), "said again isn't a change");
  assert.equal(sinceIn([{ text: "Light turned on", at: at(12) }], "Light", says), null, "never seen off");
  assert.ok(Date.now() - sinceIn([{ text: "Light turned off", at: at(12) }], "Light", says)!.getTime() < 1000, "not written down yet: just now");
  assert.deepEqual(sinceIn([{ text: "Went offline", at: at(3) }, { text: "Came back online", at: at(9) }], "Online", w => w === "offline"), at(3));
  fine([{ id: "d", type: "device_is", params: { device: "1:a", key: "on", op: "is", value: "on", been: 600 } }]);
});

test("months, dates, weeks and one single day", () => {
  const thursday = { y: 2026, m: 12, d: 31 };
  assert.deepEqual([weekOf(thursday), weekOf({ y: 2027, m: 1, d: 3 }), weekOf({ y: 2027, m: 1, d: 4 }), weekOf({ y: 2024, m: 12, d: 30 })], [53, 53, 1, 1]);
  assert.ok(isOn({}, thursday, 3) && isOn({ days: [3], months: [12], dates: [0], weeks: "odd" }, thursday, 3) && isOn({ on: "2026-12-31", days: [0] }, thursday, 3));
  assert.ok(!isOn({ days: [2] }, thursday, 3) && !isOn({ months: [1] }, thursday, 3) && !isOn({ dates: [30] }, thursday, 3) && !isOn({ weeks: "even" }, thursday, 3) && !isOn({ on: "2027-12-31" }, thursday, 3));
  assert.ok(isOn({ dates: [0] }, { y: 2028, m: 2, d: 29 }, 1) && !isOn({ dates: [0] }, { y: 2028, m: 2, d: 28 }, 0));
  const once = (on: string) => buildFlow({ name: "T", cards: [{ id: "w", type: "time", params: { at: 0, days: [], on } }, { id: "d", type: "delay", params: { seconds: 1 } }], wires: [{ from: "w", to: "d" }] }, catalog).ok;
  assert.ok(once("2027-02-28") && !once("2027-02-30"));
});

test("an answer can decide and be set, once something has brought one", () => {
  const ai = { id: "a", type: "ai_is", params: { question: "Is it warm?", ai: 0 } };
  fine([ai, { id: "s", type: "device_set", params: { device: "1:a", key: "brightness", other: { answer: true } } }, { id: "x", type: "answer_is", params: { op: "contains", value: "warm" } }]);
  wrong([{ id: "x", type: "answer_is", params: { op: "is", value: "1" } }], /brings an answer/);
  const { value } = sendOf(lamp("a", false), "on", "TRUE");
  assert.equal(value, true);
  assert.throws(() => sendOf(lamp("a", false), "on", "maybe"), /on or off/);
});

test("the AI's cards, speaking and email are checked against what is there", () => {
  fine([{ id: "a", type: "ai_is", params: { question: "A parcel?", see: ["1:c"], ai: 5 } }, { id: "d", type: "ai_do", params: { instructions: "Dim the lamp", ai: 0 } }]);
  wrong([{ id: "a", type: "ai_is", params: { question: "A parcel?", see: ["1:a"], ai: 0 } }], /isn't a camera/);
  wrong([{ id: "d", type: "ai_do", params: { instructions: "Dim the lamp", ai: 9 } }], /no AI 9/);
  fine([{ id: "s", type: "say", params: { speakers: ["1:s"], message: "Dinner: {Time}" } }, { id: "e", type: "email", params: { to: ["alex@example.com"], subject: "Home", message: "{Which ones}" } }]);
  wrong([{ id: "s", type: "say", params: { speakers: ["1:a"], message: "Hi" } }], /can speak by itself/);
  wrong([{ id: "e", type: "email", params: { to: ["alex@example.com"], subject: "Home", message: "{Nothing}" } }], /isn't in values/);
});

// What a dashboard's card can have and the AI says by another name. A new field of a card is added here once the AI can set it
const SAID: Record<string, string> = { id: "id", type: "type", entity: "ref", entities: "values", look: "show", action: "show", graph: "show", face: "show", view: "show", show: "show", size: "type", sceneId: "scene", planId: "floorplan", imageId: "picture", badges: "on_it", current: "measured", graphOf: "graph_of", bands: "warn" };
test("the AI can set everything a card of a dashboard has", async () => {
  const { dashboardTold } = await import("@/lib/dashboards/assistant");
  const fields = Object.keys((dashboardTold.tools[1].schema as { properties: { pages: { items: { properties: { cards: { items: { properties: object } } } } } } }).properties.pages.items.properties.cards.items.properties);
  const inner = (card as unknown as { _zod: { def: { out: { shape: object } } } })._zod.def.out.shape;
  for (const f of Object.keys(inner)) assert.ok(fields.includes(SAID[f] ?? f), `${f}: the AI can't set it (dashboards/build.ts, assistant.ts)`);
});

test("the AI puts a card exactly where it was asked, with the parts it was asked for", () => {
  const devices = Object.fromEntries([...all].map(([ref, device]) => [ref, { integration: { id: 1, name: "Home", provider: "shelly" }, device }])) as never;
  let n = 0;
  const now: Layout = { pages: [{ id: "p", name: "Home", cards: [{ id: "pic", type: "picture", alert: "auto", x: 0, y: 0, w: 6, h: 6, imageId: 7 }] }] };
  const made = (cards: object[], more: object = {}) => buildDashboard({ name: "Hall", ...more, pages: [{ id: "p", name: "Home", button: { wide: 200 }, cards }] }, now, devices, [], [], () => `n${++n}`);
  const b = made([{ id: "pic", on_it: [{ ref: "1:a", x: 20, y: 30 }] }, { ref: "1:a", show: "Slider", parts: ["slider", "presets"], x: 18, y: 0, w: 6, h: 4, align: "center" }, { type: "clock" }], { page_buttons: false });
  assert.ok(b.ok, JSON.stringify(b));
  const [slider, pic] = ["tile", "picture"].map(t => b.layout.pages[0].cards.find(c => c.type === t)!);
  assert.deepEqual([slider.x, slider.y, slider.w, slider.parts, slider.align], [18, 0, 6, ["slider", "presets"], "center"]);
  assert.deepEqual([pic.badges?.[0].x, b.layout.bar, b.layout.pages[0].wide], [20, false, 200]);
  const cs = b.layout.pages[0].cards;
  for (const c of cs) for (const o of cs) assert.ok(c === o || c.x >= o.x + o.w || o.x >= c.x + c.w || c.y >= o.y + o.h || o.y >= c.y + c.h, "none lies over another");
  assert.equal((describe("Hall", b.layout, devices).pages[0].cards.find(c => c.id === "pic") as { on_it: { ref: string }[] }).on_it[0].ref, "1:a");
  assert.ok(!made([{ type: "clock", x: 0, y: 0 }, { type: "map", x: 2, y: 1 }]).ok);
  assert.ok(!made([{ type: "picture", picture: 99 }]).ok);
});
