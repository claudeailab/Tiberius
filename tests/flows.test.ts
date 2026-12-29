import assert from "node:assert/strict";
import { test } from "node:test";
import { asNotification } from "@/lib/automations/ai-notify";
import { GRID, buildFlow, copied, copyName, rowsOf, tidied } from "@/lib/automations/flow-build";
import { PARAMS, compare, deviceValues, startsOf, toText, fillText, graphSchema, spanText, variableNow, variablesIn, wordsOf, type Catalog, type FlowCard, type FlowGraph } from "@/lib/automations/flow-types";
import { areaSends, groupSends } from "@/lib/automations/group";
import { REWRITE } from "@/lib/transfer/file";
import type { Device, Reading } from "@/lib/integrations/types";

const device = (kind: Device["kind"], readings: Reading[], controls: Device["controls"] = []): Device => ({ id: "1", name: "Thing", model: "", kind, online: true, controls, readings, details: [] }) as unknown as Device;
const card = (id: string, type: FlowCard["type"], x = 0, y = 0, params: Record<string, unknown> = {}): FlowCard => ({ id, type, params, x, y });

test("a vacuum's states are offered, and its state comes first", () => {
  const values = deviceValues(device("vacuum", [
    { key: "state", label: "State", value: "Charger disconnected", group: "sensor", track: true, words: ["Cleaning", "Charging", "Charger disconnected"] },
    { key: "battery", label: "Battery", value: "80 %", group: "sensor" },
  ], [{ type: "switch", key: "child_lock", label: "Child lock", on: false }]));
  const state = values.find(v => v.main);
  assert.equal(state?.key, "state");
  assert.deepEqual(state?.options?.map(o => o.value), ["Cleaning", "Charging", "Charger disconnected"]);
  assert.deepEqual(wordsOf(state!, { State: ["Docking", "Charging"] }), ["Docking", "Charging", "Cleaning", "Charger disconnected"]);
  assert.equal(compare(state!, "is", "charger disconnected"), true);
});

test("two words that go together are both offered, and a state of its own beside the known ones", () => {
  const [tank, dock] = deviceValues(device("sensor", [{ key: "t", label: "Tank", value: "Attached" }, { key: "d", label: "Dock", value: "Error 99", words: ["OK"] }]));
  assert.deepEqual(tank.options?.map(o => o.value), ["Attached", "Not attached"]);
  assert.deepEqual(dock.options?.map(o => o.value), ["Error 99", "OK"]);
});

test("copied cards have their own ids, keep the wires among them and cover nothing", () => {
  const graph: FlowGraph = { cards: [card("a", "manual"), card("b", "scene", 300, 0, { scene: 1 })], wires: [{ from: "a", to: "b" }, { from: "a", to: "elsewhere" }] };
  let n = 0;
  const there = [...graph.cards, card("c", "delay", 0, 140)], copy = copied(graph, there, () => `new${++n}`);
  assert.deepEqual(copy.wires, [{ from: "new1", to: "new2" }]);
  assert.equal(copy.cards[1].x - copy.cards[0].x, 300);
  for (const c of copy.cards) for (const t of there) assert.ok(Math.abs(c.x - t.x) >= 240 || Math.abs(c.y - t.y) >= 120);
  copy.cards[1].params.scene = 2;
  assert.equal(graph.cards[1].params.scene, 1);
});

test("tidied cards are on the grid, in their order, and none covers another", () => {
  const cards = [card("w", "manual", 13, 400), card("w2", "manual", 7, 3), card("i", "sun_is", 290, 77), card("y", "delay", 333, 500), card("n", "delay", 600, 20), card("alone", "delay", 5, 5), card("next", "delay", 5, 5)];
  const at = new Map(tidied({ cards, wires: [{ from: "w", to: "i" }, { from: "i", to: "y", branch: "yes" }, { from: "i", to: "n", branch: "no" }, { from: "alone", to: "next" }] }).map(c => [c.id, c]));
  for (const c of at.values()) assert.ok(c.x % GRID === 0 && c.y % GRID === 0);
  assert.equal(new Set([...at.values()].map(c => `${c.x} ${c.y}`)).size, cards.length);
  assert.ok(at.get("w2")!.y < at.get("w")!.y);
  assert.ok(at.get("y")!.y < at.get("n")!.y);
  assert.equal(at.get("next")!.y, at.get("alone")!.y);
});

test("a copy's name is its own", () => {
  assert.equal(copyName("Evening", ["Evening"]), "Evening copy");
  assert.equal(copyName("Evening copy", ["Evening", "evening COPY"]), "Evening copy 2");
  assert.ok(copyName("x".repeat(100), []).length <= 100);
});

test("what the AI wrote becomes a notification's text", () => {
  assert.equal(asNotification('"**Kitchen** is clean."'), "Kitchen is clean.");
  assert.ok(asNotification("word ".repeat(300)).length <= 500);
});

test("the AI can put a card that writes a notification, with an AI that is there", () => {
  const catalog: Catalog = { devices: [], scenes: [], areas: [], flows: [], zones: [], people: [], recipients: [], brokers: [], ais: [{ id: 4, name: "Claude" }], home: false, unread: [], variables: [] };
  const flow = (ai: number) => buildFlow({ name: "Summary", cards: [{ id: "a", type: "time", params: { at: 480, days: [] } }, { id: "b", type: "ai_notify", params: { title: "", instructions: "Sum up the night", ai } }], wires: [{ from: "a", to: "b" }] }, catalog);
  assert.equal(flow(0).ok, true);
  assert.equal(flow(4).ok, true);
  assert.equal(flow(9).ok, false);
});

const HOME: Catalog = {
  devices: [
    { ref: "1:door", name: "Front door", integration: "Home", kind: "sensor", online: true, values: [{ key: "state", label: "State", kind: "text", value: "Closed", options: [{ value: "Open", label: "Open" }, { value: "Closed", label: "Closed" }] }] },
    { ref: "1:temp", name: "Kitchen", integration: "Home", kind: "sensor", online: true, values: [{ key: "t", label: "Temperature", kind: "number", value: 21, unit: "°C" }] },
  ],
  scenes: [], areas: [], flows: [], zones: [], people: [], recipients: [], brokers: [], ais: [], home: false, unread: [], variables: [],
};
const built = (cards: object[], wires: object[]) => buildFlow({ name: "x", cards, wires }, HOME);
const START = { id: "s", type: "manual", params: {} }, NOTE = { id: "n", type: "notify", params: { title: "", message: "Hello" } };
const errors = (r: ReturnType<typeof built>) => r.ok ? "" : r.errors.join("\n");

test("Wait until has a second output only with a time limit, and one that is left out is its only one", () => {
  const wait = (limit?: number) => ({ id: "w", type: "wait_until", params: { what: "device", device: "1:door", key: "state", op: "is", value: "Closed", ...(limit ? { limit } : {}) } });
  const open = built([START, wait(), NOTE], [{ from: "s", to: "w" }, { from: "w", to: "n" }]);
  assert.ok(open.ok, errors(open));
  assert.deepEqual(open.graph.wires[1], { from: "w", to: "n", branch: "yes" });
  assert.match(errors(built([START, wait(), NOTE], [{ from: "s", to: "w" }, { from: "w", to: "n", branch: "no" }])), /only with a limit/);
  // "Remind me every 10 minutes until the door is closed": its No leads back
  const reminder = built([START, NOTE, wait(600)], [{ from: "s", to: "n" }, { from: "n", to: "w" }, { from: "w", to: "n", branch: "no" }]);
  assert.ok(reminder.ok, errors(reminder));
  assert.ok(graphSchema.safeParse(reminder.graph).success);
  assert.match(errors(built([START, { ...wait(), params: { ...wait().params, device: "1:gone" } }], [{ from: "s", to: "w" }])), /no device/);
});

test("Choose by value has an output for each case, from top to bottom, and nothing covers the higher card", () => {
  const cases = ["Morning", "Day", "Evening", "Night"].map((value, i) => ({ id: "abcd"[i], op: "is", value }));
  const notes = [...cases.map(c => c.id), "else"].map(id => ({ ...NOTE, id: `n-${id}` }));
  const r = built([START, { id: "c", type: "choose", params: { name: "Mode", cases } }, ...notes], [{ from: "s", to: "c" }, ...notes.map(n => ({ from: "c", to: n.id, branch: n.id.slice(2) })).reverse()]);
  assert.ok(r.ok, errors(r));
  const y = notes.map(n => r.graph.cards.find(c => c.id === n.id)!.y);
  assert.deepEqual(y, [...y].sort((a, b) => a - b));
  assert.equal(rowsOf(r.graph.cards.find(c => c.id === "c")!), 2);
  assert.match(errors(built([START, { id: "c", type: "choose", params: { name: "Mode", cases } }, NOTE], [{ from: "s", to: "c" }, { from: "c", to: "n", branch: "yes" }])), /branch must be "a" \(Morning\)/);
  assert.ok(!PARAMS.choose.safeParse({ name: "Mode", cases: [cases[0], cases[0]] }).success);
});

test("flows saved before there were other outputs than Yes and No stay as they are", () => {
  const old = { cards: [{ id: "a", type: "manual", params: {}, x: 0, y: 0 }, { id: "b", type: "days", params: { days: [] }, x: 300, y: 0 }, { id: "c", type: "delay", params: { seconds: 5 }, x: 600, y: 0 }], wires: [{ from: "a", to: "b" }, { from: "b", to: "c", branch: "no" }] };
  assert.ok(graphSchema.safeParse(old).success);
  assert.ok(!graphSchema.safeParse({ ...old, wires: [{ from: "b", to: "c" }] }).success);
  assert.ok(!graphSchema.safeParse({ ...old, wires: [{ from: "a", to: "b", branch: "yes" }] }).success);
});

test("a variable never set is off, and 0; every flow's variables are known by the cards that name them", () => {
  assert.ok(compare(variableNow("Guests", undefined), "is", "off"));
  assert.ok(compare(variableNow("Guests", undefined), "below", "1"));
  assert.ok(compare(variableNow("Guests", "3"), "above", "2"));
  assert.ok(!compare(variableNow("Guests", ""), "is", "off"));
  assert.deepEqual(variablesIn([
    { type: "variable_set", params: { name: "Mode", how: "set", value: "Night" } }, { type: "choose", params: { name: "mode", cases: [{ id: "a", op: "is", value: "Day" }] } },
    { type: "notify", params: { message: "{Visitors}", values: [{ name: "Visitors", variable: "Visitors" }] } },
  ]), [{ name: "Mode", words: ["Night", "Day"] }, { name: "Visitors", words: [] }]);
});

test("a text names values, and what isn't one stays", () => {
  assert.equal(fillText('{Kitchen: Temperature} {other} {"on": true}', new Map([["Kitchen: Temperature", "21 °C"]])), '21 °C {other} {"on": true}');
  assert.match(errors(built([START, { ...NOTE, params: { title: "", message: "It is {Kitchen: Temperature}" } }], [{ from: "s", to: "n" }])), /isn't in values/);
  const ok = built([START, { ...NOTE, params: { title: "", message: "It is {Kitchen: Temperature} at {Time}", values: [{ name: "Kitchen: Temperature", device: "1:temp", key: "t" }] } }], [{ from: "s", to: "n" }]);
  assert.ok(ok.ok, errors(ok));
});

test("a web address gets a secret of its own, also when its card is copied", () => {
  const r = built([{ id: "h", type: "webhook", params: {} }, NOTE], [{ from: "h", to: "n" }]);
  assert.ok(r.ok, errors(r));
  const key = r.graph.cards[0].params.key as string;
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.notEqual(copied(r.graph, [], () => String(Math.random())).cards[0].params.key, key);
});

test("a wait can be milliseconds", () => {
  for (const seconds of [0.001, 0.007, 0.1, 0.25, 0.3, 0.5, 1.1, 1.5, 59.999, 86_399.999, 60, 86_400]) {
    assert.ok(PARAMS.delay.safeParse({ seconds, upTo: seconds }).success, `${seconds}`);
    assert.ok(PARAMS.limit.safeParse({ times: 1, seconds }).success, `${seconds}`);
  }
  for (const seconds of [0, -1, 0.0004, 1.00005, 86_401]) assert.ok(!PARAMS.delay.safeParse({ seconds }).success, `${seconds}`);
  assert.ok(PARAMS.limit.safeParse({ times: 1, seconds: 0 }).success);
});

test("a time in words", () => assert.deepEqual([0.001, 0.5, 1.5, 90.25, 45, 90, 3600, 5400, 86_400, 180_000].map(spanText), ["1 ms", "500 ms", "1.5 s", "1 min 30.25 s", "45 s", "1 min 30 s", "1 h", "1 h 30 min", "1 day", "2 days 2 h"]));

test("where a flow begins when it is run", () => {
  const door = card("door", "device_changes"), start = card("start", "manual"), light = card("light", "device_set"), wait = card("wait", "delay"), more = card("more", "device_set");
  const at = (cards: FlowCard[], ...wires: [string, string][]) => startsOf({ cards, wires: wires.map(([from, to]) => ({ from, to })) });
  assert.deepEqual(at([door, light], ["door", "light"]), ["door"]);
  assert.deepEqual(at([start, door, light], ["door", "light"]), ["door"], "a start card that leads nowhere is not in the way");
  assert.deepEqual(at([start, door, light], ["door", "light"], ["start", "light"]), ["start"]);
  assert.deepEqual(at([light, wait, more], ["light", "wait"]), ["light", "more"], "without a When card: the first of each group");
  assert.deepEqual(at([door, light]), ["light"]);
  assert.deepEqual([at([]), at([door])], [[], []]);
});

test("who gets a notification", () => {
  const recipients = [{ id: "user:1", name: "Alex", phones: [{ id: "phone:4", name: "iPhone" }, { id: "phone:5", name: "Work iPhone" }] }, { id: "user:2", name: "Robin", phones: [{ id: "phone:6", name: "iPhone" }] }];
  assert.deepEqual([undefined, [], ["user:2"], ["user:2", "phone:5"], ["phone:9"]].map(to => toText({ recipients }, to)), ["everyone", "everyone", "Robin", "Robin, Alex's Work iPhone", "someone removed"]);
  const notify = { title: "", message: "Hi" };
  assert.ok(PARAMS.notify.safeParse(notify).success && PARAMS.notify.safeParse({ ...notify, to: ["user:1", "phone:4"] }).success);
  assert.ok(!PARAMS.notify.safeParse({ ...notify, to: ["alex"] }).success);
  const catalog = { devices: [], scenes: [], areas: [], flows: [], zones: [], people: [], recipients, brokers: [], ais: [], home: false, unread: [], variables: [] } as Catalog;
  const built = (to: string[]) => buildFlow({ name: "A", cards: [{ id: "a", type: "manual", params: {} }, { id: "b", type: "notify", params: { ...notify, to } }], wires: [{ from: "a", to: "b" }] }, catalog);
  assert.ok(built(["user:1"]).ok);
  const wrong = built(["user:7"]);
  assert.ok(!wrong.ok && /there is no user:7/.test(wrong.errors.join()));
});

test("several devices in one card", () => {
  const sw = (key: string, label: string, on = false) => ({ type: "switch" as const, key, label, on }), press = (key: string, label: string) => ({ type: "button" as const, key, label });
  const named = (name: string, d: Device) => ({ ...d, name }), told = (list: ReturnType<typeof groupSends>) => list.map(s => `${s.control.key}=${s.value}`);
  const lamp = device("light", [], [sw("switch:0", "Light"), { type: "number", key: "brightness:0", label: "Brightness", value: 40, min: 0, max: 100, step: 1, unit: "%" }]);
  const relay = named("Hall lights", device("switch", [], [sw("switch:0", "Power", true)])), plug = named("Fridge", device("plug", [], [sw("switch:0", "Power", true)]));
  const blind = device("cover", [], [press("cover:0:open", "Open"), press("cover:0:stop", "Stop"), press("cover:0:close", "Close")]);
  assert.deepEqual([told(groupSends(lamp, "off")), told(groupSends(lamp, "on")), told(groupSends(lamp, "on", 30)), told(groupSends(plug, "on", 30))], [["switch:0=false"], ["switch:0=true"], ["switch:0=true", "brightness:0=30"], ["switch:0=true"]]);
  assert.deepEqual([told(groupSends(blind, "close")), told(groupSends(blind, "on")), told(groupSends(lamp, "open"))], [["cover:0:close=undefined"], [], []]);
  assert.deepEqual([lamp, relay, plug, blind].map(d => areaSends(d, "lights", false).length), [1, 1, 0, 0]);
  assert.deepEqual([lamp, relay, plug, blind].map(d => areaSends(d, "switches", false).length), [0, 1, 1, 0]);
  assert.deepEqual([lamp, relay, plug, blind].map(d => areaSends(d, "all", false).length), [1, 1, 1, 0]);
  const group = { name: "Evening", devices: ["1:a", "2:b"], do: "off" };
  assert.ok(PARAMS.group_set.safeParse(group).success && !PARAMS.group_set.safeParse({ ...group, devices: [] }).success);
  assert.ok(PARAMS.area_power.safeParse({ area: 0, what: "lights", on: false }).success && !PARAMS.area_power.safeParse({ area: 0, what: "all", on: false }).success);
  const to = { device: (i: number, d: string) => ({ integrationId: i + 10, deviceId: d }) } as never;
  assert.deepEqual(REWRITE.flows({ id: 1, name: "A", enabled: true, graph: { cards: [card("a", "group_set", 0, 0, group)], wires: [] } } as never, to).graph.cards[0].params.devices, ["11:a", "12:b"]);
});
