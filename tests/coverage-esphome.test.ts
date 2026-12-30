import assert from "node:assert/strict";
import { test } from "node:test";
import { LISTED, entityOf, esphomeDevice, type State } from "@/lib/integrations/esphome-entities";
import { Message, encode, type Fields } from "@/lib/integrations/esphome-wire";

const read = (list: [number, Fields, Fields?][]) => {
  const states = new Map<string, State>();
  const entities = list.map(([type, about, state], n) => {
    const e = entityOf(LISTED[type], new Message(encode({ 2: { fixed: n + 1 }, ...about })));
    if (state) states.set(e.id, { message: new Message(encode({ 1: { fixed: n + 1 }, ...state })), at: Date.now() });
    return e;
  });
  return esphomeDevice({ name: "Box", parts: new Map(), voice: false }, entities, states);
};
const said = (d: ReturnType<typeof read>) => d.readings.map(r => `${r.label}: ${r.value}`);

test("what its maker hides is listed, whatever it is, and nothing can be done with it", () => {
  const d = read([[17, { 3: "Relay", 7: true }, { 2: true }], [49, { 3: "Gain", 6: { float: 0 }, 7: { float: 1 }, 8: { float: 0.1 }, 9: true, 11: "dB" }, { 2: { float: 0.5 } }], [16, { 3: "Load", 6: "W", 9: "power", 12: true }, { 2: { float: 5 } }], [63, { 3: "Player", 6: true }, { 2: 2, 3: { float: 0.4 } }]]);
  assert.deepEqual([d.controls, d.readings, d.sends.size, d.power, d.media, d.kind], [[], [], 0, undefined, undefined, "other"]);
  assert.deepEqual(d.more.slice(0, 3), [{ label: "Relay", value: "On" }, { label: "Gain", value: "0.5 dB" }, { label: "Load", value: "5 W" }]);
});

test("what has no value yet says so", () => {
  assert.deepEqual(read([[16, { 3: "Lost" }, { 2: { float: NaN } }], [12, { 3: "Door" }]]).missed.map(m => m.what), ["Lost", "Door"]);
});

test("texts, dates, times, an alarm, a siren and a water heater", () => {
  const d = read([
    [97, { 3: "Message" }, { 2: "Hello" }], [97, { 3: "Wi-Fi password" }, { 2: "invented" }], [100, { 3: "Day" }, { 3: 2026, 4: 2, 5: 1 }], [103, { 3: "Wake" }, { 3: 7, 4: 5 }], [112, { 3: "Next" }, { 3: { fixed: 1_766_900_000 } }],
    [94, { 3: "Alarm", 8: 3, 9: true }, { 2: 9 }], [55, { 3: "Siren" }, { 2: true }],
    [132, { 3: "Boiler", 8: { float: 30 }, 9: { float: 70 }, 10: { float: 1 }, 11: [0, 1], 12: 23 }, { 2: { float: 48.5 }, 3: { float: 55 }, 4: 1, 6: 2 }],
  ]);
  assert.deepEqual(said(d), ["Message: Hello", "Wi-Fi password: Set", "Day: 01/02/2026", "Wake: 07:05", "Next: 28/12/2025 05:33", "Alarm: Triggered", "Temperature: 48.5 °C"]);
  assert.deepEqual(d.controls.map(c => c.label), ["Arm (home)", "Arm (away)", "Siren", "Set to", "Boiler", "Mode"]);
  assert.deepEqual(d.missed.map(m => m.what), ["Alarm: disarm"]);
  const sent = (label: string, value?: unknown) => { const { type, body } = d.sends.get(d.controls.find(c => c.label === label)!.key)!(value); return [type, new Message(encode(body))] as const; };
  assert.deepEqual([sent("Set to", 60)[0], sent("Set to", 60)[1].num(2), sent("Set to", 60)[1].float(4)], [134, 2, 60]);
  assert.deepEqual([sent("Boiler", false)[1].num(2), sent("Boiler", false)[1].num(6)], [32, 0]);
  assert.deepEqual([sent("Arm (away)")[0], sent("Arm (away)")[1].num(2)], [96, 1]);
});

test("an update tells the version it has and how far it is", () => {
  const d = read([[116, { 3: "Firmware", 7: 1 }, { 3: true, 4: true, 5: { float: 40 }, 6: "1.0", 7: "1.1", 9: "Better" }]]);
  assert.deepEqual(said(d), ["Firmware: Updating…", "Firmware version: 1.0"]);
  assert.equal(d.readings.find(r => r.label === "Firmware")?.progress, 40);
  assert.deepEqual(d.more, [{ label: "Firmware: notes", value: "Better" }]);
});
