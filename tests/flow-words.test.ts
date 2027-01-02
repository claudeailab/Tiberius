// A card is a sentence a person would say, whatever a maker calls its values
import assert from "node:assert/strict";
import test from "node:test";
import { describe } from "@/components/automations/flow-ui";
import { aboutOf } from "@/lib/automations/device-groups";
import { buildFlow } from "@/lib/automations/flow-build";
import { deviceValues } from "@/lib/automations/flow-types";
import { actionText, stateText } from "@/lib/automations/flow-words";
const R = (key: string, label: string, value: string, x = {}) => ({ key, label, value, group: "sensor", track: true, ...x });
const D = (id: string, name: string, kind: string, readings: object[], controls: object[] = []) => ({ id, name, kind, online: true, readings, controls });
const all = [D("door", "Entrance Door", "sensor", [R("t", "Illuminance", "3 lx"), R("w", "Window", "Closed"), R("b", "Battery", "90 %")]), D("pir", "Hall Sensor", "sensor", [R("m", "Zorbling", "Clear"), R("t", "Temperature", "21 °C"), R("co", "CO₂", "600 ppm")]),
  D("leak", "Bathroom Floor", "sensor", [R("l", "Water leak", "Clear")]), D("two", "Garage Box", "sensor", [R("a", "Input 1", "Open"), R("b", "Input 2", "Closed")]), D("boiler", "Boiler", "other", [R("t", "Temperature", "50 °C"), R("v", "Valve", "Open")]),
  D("lamp", "Kitchen Lights", "light", [], [{ type: "switch", key: "s", label: "Light", on: true }, { type: "number", key: "b", label: "Brightness", value: 40, min: 0, max: 100, step: 1, unit: "%" }]),
  D("plug", "Washer", "plug", [R("p", "Power", "5 W")], [{ type: "switch", key: "s", label: "Power", on: true }]),
  D("ac", "Bedroom AC", "ac", [], [{ type: "switch", key: "s", label: "Power", on: true }, { type: "switch", key: "c", label: "Child lock", on: true }, { type: "select", key: "m", label: "Mode", value: "cool", options: [{ value: "cool", label: "Cool" }] }, { type: "number", key: "v", label: "Volume of all speakers", value: 1, min: 0, max: 100, step: 1, unit: "%" }]),
  D("rem", "Living Room Remote", "remote", [], [{ type: "button", key: "d", label: "Dim 20" }]), D("bot", "Robot", "vacuum", [R("s", "State", "Docked", { words: ["Docked", "Cleaning", "Error"] })]), D("bl", "Bedroom Blind", "cover", [R("s", "State", "Open")], [{ type: "button", key: "o", label: "Open" }, { type: "button", key: "x", label: "Stop" }])];
const catalog = { devices: all.map(d => ({ ref: `1:${d.id}`, name: d.name, kind: d.kind, integration: "x", online: true, values: deviceValues(d as never) })), scenes: [{ id: 1, name: "Movie Night" }], areas: [{ id: 1, name: "Kitchen" }], groups: [], flows: [{ id: 1, name: "Evening" }], zones: [], people: [], recipients: [], brokers: [], services: [], sms: null, ais: [], variables: [], home: true, unread: [] } as never;
const say = (type: string, params: object) => describe({ type, params } as never, catalog, { timezone: "UTC", dateFormat: "dd/MM/yyyy", timeFormat: "24h" } as never);
const when = (device: string, key: string, op: string, value?: string, x = {}) => say("device_changes", { device: `1:${device}`, key, op, value, ...x }), is = (device: string, key: string, value: string, x = {}) => say("device_is", { device: `1:${device}`, key, op: "is", value, ...x }), set = (device: string, key: string, x: object) => say("device_set", { device: `1:${device}`, key, ...x });

test("what a device does is said without its maker's name for it, unless it has two of them", () => {
  assert.equal(say("wait_until", { what: "device", device: "1:door", key: "w", op: "is", value: "Open" }), "Until Entrance Door is open");
  assert.deepEqual([when("door", "w", "becomes", "Closed"), when("door", "w", "becomes", "on"), when("door", "w", "changes"), is("door", "w", "Open", { been: 300 })], ["Entrance Door closes", "Entrance Door opens", "Entrance Door opens or closes", "Entrance Door is open for 5 min"]);
  assert.deepEqual([when("pir", "m", "becomes", "Detected"), when("pir", "m", "becomes", "Clear"), is("pir", "m", "Clear")], ["Hall Sensor detects zorbling", "Hall Sensor no longer detects zorbling", "Hall Sensor detects no zorbling"]);
  assert.deepEqual([is("two", "a", "Open"), is("boiler", "v", "Open"), is("bot", "s", "Docked")], ["Garage Box Input 1 is open", "Boiler valve is open", "Robot is docked"]);
  assert.deepEqual([when("pir", "t", "above", "25"), when("pir", "co", "above", "900"), when("plug", "p", "below", "5"), when("pir", "online", "becomes", "offline")], ["Hall Sensor temperature goes above 25 °C", "Hall Sensor CO₂ goes above 900 ppm", "Washer power goes below 5 W", "Hall Sensor goes offline"]);
  assert.deepEqual([when("lamp", "s", "becomes", "on"), is("lamp", "s", "off"), when("plug", "s", "becomes", "on"), when("lamp", "s", "changes")], ["Kitchen Lights turn on", "Kitchen Lights are off", "Washer turns on", "Kitchen Lights turn on or off"]);
});

test("what is to be done begins with what is done", () => {
  assert.deepEqual([set("lamp", "s", { value: true }), set("lamp", "b", { value: 40 }), set("lamp", "b", { by: -10 }), set("ac", "c", { value: false }), set("rem", "d", {}), set("ac", "m", { value: "cool" }), set("ac", "v", { value: 1 }), set("bl", "o", {}), set("lamp", "b", { other: { device: "1:pir", key: "t", plus: 2 } })],
    ["Turn on Kitchen Lights", "Set Kitchen Lights brightness to 40 %", "Lower Kitchen Lights brightness by 10 %", "Turn off Bedroom AC child lock", "Press Dim 20 on Living Room Remote", "Set Bedroom AC mode to Cool", "Set volume of all speakers to 1 % on Bedroom AC", "Open Bedroom Blind", "Set Kitchen Lights brightness to Hall Sensor temperature + 2"]);
  assert.deepEqual([say("area_power", { area: 1, what: "lights", on: false }), say("scene", { scene: 1 }), say("days", { days: [0, 1, 2, 3, 4] }), say("days", { days: [5, 6] }), say("variable_changes", { name: "Mode", op: "becomes", value: "Night" })], ["Turn off the lights in Kitchen", "Set the scene Movie Night", "Only on weekdays", "Only at weekends", "Mode becomes Night"]);
});

test("a group is said as one", () => {
  const doors = (type: string, match: string, value: string, x = {}) => say(type, { name: "Doors", parts: [{ device: "1:door", key: "w" }], match, op: "is", value, ...x });
  assert.deepEqual([doors("group_changes", "any", "Open"), doors("group_is", "all", "Closed"), doors("group_is", "none", "Open"), doors("group_is", "least", "Open", { least: 2 })], ["Any of Doors (1 device) opens", "All of Doors (1 device) are closed", "None of Doors (1 device) is open", "At least 2 of Doors (1 device) are open"]);
  assert.equal(say("group_is", { name: "Rooms", parts: [{ device: "1:pir", key: "t" }], match: "average", op: "above", value: "21" }), "The average temperature of Rooms (1 device) is above 21 °C");
});

test("a group card that looks at different things says them all", () => {
  const c = { ...(catalog as object), groups: [{ id: 1, name: "Alarm", members: [{ device: "1:door" }, { device: "1:pir" }, { device: "1:plug" }] }] } as never;
  const of = (id: string, key: string) => aboutOf(deviceValues(all.find(x => x.id === id) as never).find(v => v.key === key)!), card = (type: string, x: object) => describe({ type, params: { group: 1, of: of("door", "w"), op: "is", value: "Open", ...x } } as never, c, { timezone: "UTC" } as never);
  const moves = { of: of("pir", "m"), op: "is", value: "Detected" }, warm = { of: of("pir", "t"), op: "above", value: "30" };
  assert.equal(card("group_changes", { match: "any", also: [{ of: "power", op: "is", value: "on" }, moves] }), "Any of Alarm (3 devices) opens, turns on or detects zorbling");
  assert.equal(card("group_changes", { match: "any", also: [warm] }), "Any of Alarm (2 devices) opens or temperature goes above 30 °C");
  assert.equal(card("group_is", { match: "all", value: "Closed", also: [{ of: "power", op: "is", value: "off" }, { ...moves, value: "Clear" }] }), "All of Alarm (3 devices) are closed, are off and detect no zorbling");

  // What an AI builds: taken with things the devices have, and refused with the reason when none of them has it
  const built = (x: object, type = "group_changes") => buildFlow({ name: "T", cards: [...(type === "group_is" ? [{ id: "m", type: "manual", params: {} }] : []), { id: "a", type, params: { group: 1, of: of("door", "w"), op: "is", value: "Open", match: "any", ...x } }, { id: "b", type: "delay", params: { seconds: 1 } }], wires: [...(type === "group_is" ? [{ from: "m", to: "a" }] : []), { from: "a", to: "b", ...(type === "group_is" ? { branch: "yes" } : {}) }] }, { ...(c as object), brokers: [], speakers: [], ais: [], services: [], variables: [] } as never);
  const pressed = { of: "power", op: "changes" };
  assert.deepEqual([built({ also: [pressed, moves] }), built({ also: [{ ...pressed, op: "is", value: "off" }, moves] }, "group_is")].map(x => x.ok || x.errors), [true, true]);
  assert.deepEqual([built({ also: [{ ...moves, of: "told:nobody" }] }), built({ also: [pressed] }, "group_is"), built({ match: "all", also: [pressed] }), built({ also: [{ of: "power", op: "is", value: "Purple" }] })].map(x => x.ok), [false, false, false, false]);
});

test("a run says the same, as what happened", () => {
  const of = (id: string) => { const d = all.find(x => x.id === id)!; return { name: d.name, kind: d.kind, values: deviceValues(d as never) }; }, v = (id: string, key: string) => of(id).values.find(x => x.key === key)!;
  assert.equal(stateText(of("door"), v("door", "w"), { op: "is", wanted: "Open", tense: "was" }), "Entrance Door opened");
  assert.equal(stateText(of("pir"), v("pir", "t"), { op: "changes", wanted: "22 °C", tense: "was" }), "Hall Sensor temperature changed to 22 °C");
  assert.deepEqual([actionText(of("lamp"), v("lamp", "s"), { on: true, done: true }), actionText(of("rem"), v("rem", "d"), { done: true }), actionText(of("bl"), v("bl", "x"), { done: true })], ["Turned on Kitchen Lights", "Pressed Dim 20 on Living Room Remote", "Stopped Bedroom Blind"]);
});
