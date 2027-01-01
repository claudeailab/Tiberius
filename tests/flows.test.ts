import assert from "node:assert/strict";
import { test } from "node:test";
import { asNotification } from "@/lib/automations/ai-notify";
import { SELF, commonOf, expandGroup, lookIn, memberNames, settle, writtenOn, type DeviceGroup } from "@/lib/automations/device-groups";
import { buildFlow, copied, copyName, rowsOf } from "@/lib/automations/flow-build";
import { setJudged } from "@/lib/automations/meanings";
import { freshOf, rowsFrom } from "@/lib/automations/meanings-ai";
import { CARD_TYPES, PARAMS, compare, deviceValues, partName, startsOf, toText, fillText, graphSchema, readable, spanText, variableNow, variablesIn, wordsOf, type Catalog, type CardType, type FlowCard, type FlowGraph } from "@/lib/automations/flow-types";
import { areaSends, groupSends, sendOf } from "@/lib/automations/group";
import { REWRITE } from "@/lib/transfer/file";
import { partOf } from "@/lib/integrations/state";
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
  const catalog: Catalog = { devices: [], scenes: [], areas: [], groups: [], flows: [], zones: [], people: [], recipients: [], brokers: [], services: [], sms: null, ais: [{ id: 4, name: "Claude" }], home: false, unread: [], variables: [] };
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
  scenes: [], areas: [], groups: [], flows: [], zones: [], people: [], recipients: [], brokers: [], services: [], sms: null, ais: [], home: false, unread: [], variables: [],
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
  const catalog = { devices: [], scenes: [], areas: [], groups: [], flows: [], zones: [], people: [], recipients, brokers: [], services: [], sms: null, ais: [], home: false, unread: [], variables: [] } as Catalog;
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

const at = (ref: string, name: string, kind: Device["kind"], values: Catalog["devices"][number]["values"]) => ({ ref, name, kind, integration: "Home", online: true, values });
const lamp = (key: string, label: string) => ({ key, label, kind: "switch" as const, value: true, power: true as const });
const SEVERAL: Catalog = { ...HOME, areas: [{ id: 3, name: "Kitchen" }], devices: [...HOME.devices,
  at("1:hall", "Hall light", "light", [lamp("s", "Light"), { key: "b", label: "Brightness", kind: "number", value: 40, min: 0, max: 100, step: 1, scale: 0, unit: "%" }]),
  at("1:wall", "Wall display", "display", [{ ...lamp("switch:0", "Ceiling light"), part: "relay" as const, named: true as const, own: true as const }]), at("1:strip", "Strip", "plug", [lamp("1", "Left"), lamp("2", "Right")]), at("1:win", "Window", "sensor", HOME.devices[0].values)] };

test("a group can start, be checked, be waited for and be set, all in one card", () => {
  const one = (type: string, params: Record<string, unknown>) => {
    const when = CARD_TYPES[type as CardType].kind === "when";
    const r = buildFlow({ name: "A", cards: [...when ? [] : [{ id: "s", type: "manual", params: {} }], { id: "x", type, params }, { id: "n", type: "notify", params: { title: "", message: "Left: {Which ones} ({How many})" } }], wires: [...when ? [] : [{ from: "s", to: "x" }], { from: "x", to: "n", ...CARD_TYPES[type as CardType].kind === "and" || params.limit ? { branch: "yes" } : {} }] }, SEVERAL);
    return r.ok ? "" : r.errors.join();
  };
  const doors = { parts: [{ device: "1:door", key: "state" }, { device: "1:win", key: "state" }], match: "all", op: "is", value: "Closed" };
  for (const type of ["group_is", "group_changes"]) for (const params of [{ lights: 0, match: "any", op: "is", value: "on" }, { lights: 3, match: "none", op: "is", value: "on" }, doors]) assert.equal(one(type, params), "", type);
  assert.equal(one("wait_until", { what: "group", ...doors, stays: 60, limit: 600 }), "");
  assert.match(one("group_is", { match: "any", op: "is", value: "on" }), /what of its devices/);
  assert.match(one("group_is", { ...doors, lights: 0 }), /what of its devices/);
  assert.match(one("group_is", { lights: 9, match: "any", op: "is", value: "on" }), /no area 9/);
  assert.match(one("group_is", { lights: 0, match: "any", op: "above", value: "5" }), /on or off/);
  assert.match(one("group_is", { ...doors, parts: [{ device: "1:door", key: "nope" }] }), /has no value/);
  assert.equal(one("group_set", { name: "All", devices: ["1:hall"], parts: [{ device: "1:strip", key: "2" }], do: "off" }), "");
  assert.equal(one("group_set", { name: "Dim", parts: [{ device: "1:hall", key: "b" }], do: "set", value: 30 }), "");
  assert.match(one("group_set", { name: "Dim", parts: [{ device: "1:hall", key: "b" }], do: "set", value: 300 }), /from 0 to 100/);
  assert.match(one("group_set", { name: "", do: "off" }), /what is set/);
  assert.match(one("group_set", { name: "", devices: ["1:hall"], do: "set", value: 1 }), /needs parts/);
});

test("a group is a name and any devices; a card says what of them", () => {
  const evening: DeviceGroup = { id: 5, name: "Evening", members: [{ device: "1:hall" }, { device: "1:strip", key: "2" }, { device: "1:win" }] };
  const c: Catalog = { ...SEVERAL, groups: [evening] }, open = (p: Record<string, unknown>) => expandGroup(p, c.groups, lookIn(c));
  // What they have in common comes from what they are; one lamp of the strip is only that one
  assert.deepEqual(commonOf(evening.members, lookIn(c), v => v.kind !== "button").map(x => [x.about, x.count]).filter(([a]) => a === "power" || a === "number:Brightness"), [["power", 2], ["number:Brightness", 1]]);
  assert.deepEqual(open({ group: 5, of: "power", match: "any", op: "is", value: "on" }).parts, [{ device: "1:hall", key: "s" }, { device: "1:strip", key: "2" }]);
  assert.deepEqual([open({ group: 5, do: "off" }).devices, open({ group: 5, do: "off" }).parts], [["1:hall"], [{ device: "1:strip", key: "2" }]]);
  assert.deepEqual(open({ group: 5, do: "set", of: "number:Brightness", value: 30 }).parts, [{ device: "1:hall", key: "b" }]);
  assert.equal(open({ group: 9, do: "off" }).gone, true);
  const one = (type: string, params: Record<string, unknown>) => { const r = buildFlow({ name: "A", cards: [{ id: "s", type: "manual", params: {} }, { id: "x", type, params }], wires: [{ from: "s", to: "x" }] }, c); return r.ok ? JSON.stringify(r.graph.cards.find(x => x.id === "x")!.params) : r.errors.join(); };
  assert.equal(one("group_set", { group: 5, do: "off" }), JSON.stringify({ group: 5, do: "off" }), "the card keeps the group, not its devices");
  assert.match(one("group_is", { group: 5, of: "power", match: "none", op: "is", value: "on" }), /"group":5/);
  assert.match(one("group_set", { group: 9, do: "off" }), /no group 9/);
  assert.match(one("group_set", { group: 5, do: "open" }), /can be told "open"/);
  assert.match(one("group_is", { group: 5, of: "text:Nothing", match: "any", op: "is", value: "x" }), /of can be: .*"power"/);
  assert.match(one("group_set", { group: 5, do: "set", of: "number:Brightness", value: 300 }), /from 0 to 100/);
  // An older card's devices, as a group: all lamps of a device are the device
  assert.deepEqual(writtenOn({ devices: ["1:hall"], parts: [{ device: "1:strip", key: "2" }] }, c), [{ device: "1:hall" }, { device: "1:strip", key: "2" }]);
  const to = { device: (i: number, d: string) => ({ integrationId: i + 10, deviceId: d }) } as never;
  assert.deepEqual(REWRITE.groups(evening, to).members, [{ device: "11:hall" }, { device: "11:strip", key: "2" }, { device: "11:win" }]);
});

test("a value can come from another device or a variable", () => {
  const one = (type: string, params: Record<string, unknown>) => { const r = buildFlow({ name: "A", cards: [{ id: "s", type: "manual", params: {} }, { id: "x", type, params }], wires: [{ from: "s", to: "x" }] }, SEVERAL); return r.ok ? "" : r.errors.join(); };
  const than = { device: "1:temp", key: "t", plus: 2 };
  assert.equal(one("device_is", { device: "1:temp", key: "t", op: "above", other: than }), "");
  assert.equal(one("device_set", { device: "1:hall", key: "b", other: { variable: "Brightness before" } }), "");
  assert.equal(one("variable_set", { name: "Brightness before", how: "set", other: { device: "1:hall", key: "b" } }), "");
  assert.match(one("device_is", { device: "1:temp", key: "t", op: "above", other: { device: "1:door", key: "state" } }), /isn't a number/);
  assert.match(one("device_is", { device: "1:temp", key: "t", op: "above", other: { device: "1:gone", key: "t" } }), /no device/);
  assert.match(one("device_is", { device: "1:temp", key: "t", op: "above" }), /needs a value/);
  assert.deepEqual(variablesIn([{ type: "device_set", params: { other: { variable: "Brightness before" } } }]).map(v => v.name), ["Brightness before"]);
});

// Names no maker has used yet: nothing here may go by a list of them
const ODD: [string, string, string, Device["kind"]?, string[]?][] = [["a", "Window", "Open"], ["b", "Door/window", "Closed"], ["c", "Zorblax", "Open"], ["d", "Front door", "Error", "sensor", ["Open", "Closed"]], ["blind", "State", "Open", "cover", ["Open", "Closed", "Partly open", "Opening"]], ["hall", "Occupancy", "Clear"], ["attic", "Kinesis", "Detected"], ["gas", "Gas", "Clear"], ["warm", "Temperature", "21 °C"], ["cosy", "Raumwert", "23 °C"]];
const odd = () => {
  const list = ODD.map(([id, label, value, kind = "sensor", words]) => ({ id, kind, values: deviceValues(device(kind, [{ key: "k", label, value, track: true, words }])) }));
  const look = (ref: string) => list.find(x => ref === `1:${x.id}`), g: DeviceGroup = { id: 1, name: "All", members: list.map(x => ({ device: `1:${x.id}` })) };
  return {
    found: (about: string) => (expandGroup({ group: 1, of: about, match: "any", op: "is", value: "Open" }, [g], look).parts as { device: string }[]).map(x => x.device.slice(2)),
    have: (now?: string) => commonOf(g.members, look, v => v.kind !== "button", now).map(x => `${x.label} ${x.count}`),
  };
};

test("a door is open whatever its maker calls it: one look at a group finds them all", () => {
  const { found, have } = odd();
  assert.deepEqual(found("says:Closed/Open"), ["a", "b", "c", "d"]);
  assert.deepEqual(found("text:Window"), ["a"], "a card from before looks at what it looked at");
  assert.ok(have().includes("Open or closed 4") && !have().some(x => x.startsWith("Window")));
  assert.ok(have("text:Window").includes("Window 1") && have("text:Window").includes("Open or closed 4"));
  assert.deepEqual([found("like:text:Gas"), found("like:text:Occupancy")], [["gas"], ["hall"]], "nobody judged them: each by its own name");
});

test("what an AI judged to mean the same is one thing, also in a card made before", () => {
  const sensors = ODD.map(([, label, value, kind = "sensor", words]) => device(kind, [{ key: "k", label, value, track: true, words }])), fresh = freshOf(sensors), n = (label: string) => fresh.findIndex(f => f.label === label) + 1;
  assert.ok(n("Kinesis") && n("Raumwert") && !JSON.stringify(fresh).includes('"online'));
  const groups = [{ key: "says:Closed/Open", label: "Open or closed", says: "Closed/Open", names: ["text:Window"] }, { key: "like:number:Humidity", label: "Humidity", says: "%", names: ["number:Humidity"] }];
  const rows = rowsFrom(fresh, groups, [
    { value: n("Occupancy"), group: "", name: "Motion" }, { value: n("Kinesis"), group: "", name: "motion" }, { value: n("Gas"), group: "says:Closed/Open", name: "" },
    { value: n("Zorblax"), group: "says:Closed/Open", name: "" }, { value: n("Temperature"), group: "", name: "Temperature" }, { value: n("Raumwert"), group: "", name: "Temperature" }, { value: 999, group: "", name: "x" },
  ]);
  const same = Object.fromEntries(rows.map(r => [r.name, r.same]));
  assert.deepEqual(same, { "text:Occupancy": "like:text:Occupancy", "text:Kinesis": "like:text:Occupancy", "text:Gas": "like:text:Gas", "text:Zorblax": "says:Closed/Open", "number:Temperature": "like:number:Temperature", "number:Raumwert": "like:number:Temperature" }, "gas can't say open: an AI's mistake is not taken");
  assert.equal(rowsFrom(fresh, groups, [{ value: n("Temperature"), group: "like:number:Humidity", name: "" }])[0].same, "like:number:Temperature", "°C is no %");
  try {
    setJudged(rows);
    const { found, have } = odd();
    for (const about of ["like:text:Occupancy", "like:text:Kinesis"]) assert.deepEqual(found(about), ["hall", "attic"]);
    assert.deepEqual([found("like:number:Raumwert"), found("says:Closed/Open"), found("text:Occupancy")], [["warm", "cosy"], ["a", "b", "c", "d"], ["hall"]]);
    assert.ok(have().includes("Motion 2") && have().includes("Temperature 2"));
    assert.equal(have("like:text:Kinesis").filter(x => x.startsWith("Motion")).length, 1, "one thing is offered once");
    assert.deepEqual(freshOf(sensors).map(f => f.label).sort(), ["Door/window", "Front door", "State", "Window"], "what was judged isn't asked again");
  } finally { setJudged([]); }
});

test("a part of a device has its own name in a group", () => {
  const [display, strip, hall] = ["1:wall", "1:strip", "1:hall"].map(ref => SEVERAL.devices.find(d => d.ref === ref)!);
  assert.deepEqual([partName(display, "switch:0"), partName(strip, "2"), partName(hall, "s"), partName(hall, "b")], ["Ceiling light", "Strip: Right", "Hall light", "Hall light"]);
});

test("of a wall display a group has the switch in it, never the screen unless it was chosen", () => {
  const screen = { key: "brightness", label: "Brightness", kind: "number" as const, value: 40, min: 0, max: 100, step: 1, scale: 0, unit: "%" };
  const c: Catalog = { ...SEVERAL, devices: SEVERAL.devices.map(d => d.ref === "1:wall" ? { ...d, values: [...d.values, screen] } : d) }, look = lookIn(c);
  // A group from before with the whole display is its relay
  assert.deepEqual(settle([{ device: "1:hall" }, { device: "1:wall" }], look), [{ device: "1:hall" }, { device: "1:wall", key: "switch:0" }]);
  assert.deepEqual(settle([{ device: "1:wall" }, { device: "1:wall", key: "switch:0" }], look), [{ device: "1:wall", key: "switch:0" }]);
  assert.deepEqual(memberNames([{ device: "1:wall" }, { device: "1:hall" }], ref => c.devices.find(d => d.ref === ref)), ["Ceiling light", "Hall light"]);
  const about = (key?: string) => commonOf([{ device: "1:wall", ...key && { key } }], look, v => v.kind !== "button").map(x => x.about);
  assert.deepEqual([about(), about("switch:0"), about(SELF)], [["power"], ["power"], ["number:Brightness"]]);
  assert.deepEqual(expandGroup({ group: 1, do: "off" }, [{ id: 1, name: "A", members: [{ device: "1:wall" }] }], look).parts, [{ device: "1:wall", key: "switch:0" }]);
});

test("a relay or lamp in any device that is something else is a member of its own, whoever made it", () => {
  const device = (kind: Device["kind"], c: object, more: Device["controls"] = []): Device => ({ id: "x", name: "Garden", kind, online: true, controls: [{ type: "switch", key: "switch:9", label: "Relay", on: true, ...c } as Device["controls"][number], ...more], readings: [{ key: "motion", label: "Motion", value: "Detected", group: "sensor", track: true }], details: [] });
  const seen = (d: Device) => { const s = { name: d.name, kind: d.kind, values: deviceValues(d) }; return (ref: string) => ref === "1:x" ? s : undefined; };
  const whole = (d: Device) => settle([{ device: "1:x" }], seen(d)).map(m => m.key ?? "");
  const abouts = (d: Device, key: string) => commonOf([{ device: "1:x", key }], seen(d), v => v.kind !== "button" && v.kind !== "online").map(x => x.about);
  // A sensor with a relay keeps both when a group from before has it whole; a camera's lamp was never its on and off
  assert.deepEqual(whole(device("sensor", { part: "relay" })), ["switch:9", SELF]);
  assert.deepEqual(whole(device("camera", { part: "light", label: "Floodlight" })), [SELF]);
  assert.deepEqual(whole(device("media", { part: "relay" })), [SELF]);
  for (const kind of ["sensor", "camera", "media", "other", "cover", "display"] as const) {
    const d = device(kind, { part: "relay" });
    assert.deepEqual(abouts(d, "switch:9"), ["power"], kind);
    assert.ok(!abouts(d, SELF).includes("power") && abouts(d, SELF).length === 1, kind);
    assert.deepEqual(memberNames([{ device: "1:x", key: "switch:9" }, { device: "1:x", key: SELF }], seen(d)), ["Garden", "Garden: Relay"]);
    assert.deepEqual(memberNames([{ device: "1:x", key: "switch:9" }], seen(device(kind, { part: "relay", named: true, label: "Path lamp" }))), ["Path lamp"]);
  }
  // A switch, a plug and a light are what they turn on and off; a setting is no part
  for (const kind of ["switch", "plug", "light"] as const) assert.deepEqual(whole(device(kind, { part: "relay" })), [""], kind);
  assert.deepEqual(whole(device("sensor", {})), [""]);
  // Opening the group's blinds doesn't open one whose lamp alone is in it
  const g = (key: string) => expandGroup({ group: 1, do: "open" }, [{ id: 1, name: "A", members: [{ device: "1:x", key }] }], seen(device("cover", { part: "light" }))).devices;
  assert.deepEqual([g("switch:9"), g(SELF)], [[], ["1:x"]]);
  assert.deepEqual([partOf("switch", "Relay 2", false), partOf("switch", "Mute", false), partOf("switch", "Mute", true), partOf("light", "Ring", false)], [{ part: "relay" }, {}, { part: "relay" }, { part: "light" }]);
});

test("a group's devices, area and other value are taken along by an export", () => {
  const to = { device: (i: number, d: string) => ({ integrationId: i + 10, deviceId: d }), area: (id: number) => id + 100 } as never;
  const moved = (params: Record<string, unknown>) => REWRITE.flows({ id: 1, name: "A", enabled: true, graph: { cards: [card("a", "group_is", 0, 0, params)], wires: [] } } as never, to).graph.cards[0].params;
  assert.deepEqual(moved({ parts: [{ device: "1:a", key: "k" }], other: { device: "2:b", key: "t", plus: 1 } }), { parts: [{ device: "11:a", key: "k" }], other: { device: "12:b", key: "t", plus: 1 } });
  assert.deepEqual([moved({ lights: 3 }), moved({ lights: 0 })], [{ lights: 103 }, { lights: 0 }]);
});

test("one thing is set as people say it", () => {
  const d = device("light", [], [{ type: "switch", key: "s", label: "Light", on: true }, { type: "number", key: "t", label: "Target", value: 215, min: 100, max: 300, step: 5, scale: 1, unit: "°C" }]);
  assert.deepEqual(["toggle", "on", false].map(v => sendOf(d, "s", v).value), [false, true, false]);
  assert.deepEqual([sendOf(d, "t", 22.5).value, sendOf(d, "t", "19").valueLabel], [225, "19 °C"]);
  assert.throws(() => sendOf(d, "t", 40), /10 to 30/);
});

test("a variable can keep a text with values in it", () => {
  const one = (value: string, values?: unknown[]) => { const r = buildFlow({ name: "A", cards: [{ id: "s", type: "manual", params: {} }, { id: "x", type: "variable_set", params: { name: "Left on", how: "set", value, values } }], wires: [{ from: "s", to: "x" }] }, SEVERAL); return r.ok ? "" : r.errors.join(); };
  assert.equal(one("{Which ones} at {Time}", []), "");
  assert.match(one("{Kitchen: Temperature}", []), /isn't in values/);
  assert.deepEqual(variablesIn([{ type: "variable_set", params: { name: "Left on", how: "set", value: "{Which ones}", values: [] } }]), [{ name: "Left on", words: [] }]);
});

test("a saved flow with a card that is no longer there keeps the rest, and nothing after that card runs unchecked", () => {
  const c = (id: string, type: string, params: object) => ({ id, type, params, x: 0, y: 0 });
  const saved = { cards: [c("a", "manual", {}), c("b", "gone_card", { name: "Guests" }), c("c", "repeat", { times: 2 }), c("d", "starts", {})], wires: [{ from: "a", to: "b" }, { from: "b", to: "c", branch: "yes" }, { from: "d", to: "c" }] };
  const { graph, lost } = readable(saved);
  assert.deepEqual([graph.cards.map(x => x.id), graph.wires, lost], [["a", "c", "d"], [{ from: "d", to: "c" }], 1]);
  assert.deepEqual([readable({ cards: [saved.cards[0]], wires: [] }).lost, readable(null)], [0, { graph: { cards: [], wires: [] }, lost: 0 }]);
});
