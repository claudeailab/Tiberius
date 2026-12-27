import assert from "node:assert/strict";
import { test } from "node:test";
import { asNotification } from "@/lib/automations/ai-notify";
import { GRID, buildFlow, copied, copyName, tidied } from "@/lib/automations/flow-build";
import { compare, deviceValues, wordsOf, type Catalog, type FlowCard, type FlowGraph } from "@/lib/automations/flow-types";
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
  const catalog: Catalog = { devices: [], scenes: [], areas: [], flows: [], zones: [], people: [], brokers: [], ais: [{ id: 4, name: "Claude" }], home: false, unread: [] };
  const flow = (ai: number) => buildFlow({ name: "Summary", cards: [{ id: "a", type: "time", params: { at: 480, days: [] } }, { id: "b", type: "ai_notify", params: { title: "", instructions: "Sum up the night", ai } }], wires: [{ from: "a", to: "b" }] }, catalog);
  assert.equal(flow(0).ok, true);
  assert.equal(flow(4).ok, true);
  assert.equal(flow(9).ok, false);
});
