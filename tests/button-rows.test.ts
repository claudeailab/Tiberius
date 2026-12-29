import { test } from "node:test";
import assert from "node:assert/strict";
import { buttonRows } from "@/lib/integrations/button-rows";

const said = (...names: string[]) => {
  const { rows, others } = buttonRows(names.map(label => ({ label })));
  return [...rows.map(r => `${r.label}: ${r.items.map(i => i.text).join(", ")}`), ...(others.length ? [others.map(o => o.label).join(", ")] : [])];
};

test("buttons whose names begin alike are a row, numbers in order, the others together", () => {
  assert.deepEqual(said("Dim 20", "Dim 100", "Dim 50", "Warm", "Neutral", "Cold"), ["Dim: 20, 50, 100", "Warm, Neutral, Cold"]);
  assert.deepEqual(said("Vol+", "Vol-", "Mute", "HDMI1", "HDMI2"), ["Vol: +, -", "HDMI: 1, 2", "Mute"]);
  assert.deepEqual(said("Volume up", "Power on", "volume down", "Power off"), ["Power: On, Off", "Volume: Up, Down"]);
  assert.deepEqual(said("Fan speed 2", "Fan speed 1"), ["Fan speed: 1, 2"]);
  assert.deepEqual(said("0", "2", "1", "OK"), ["Numbers: 1, 2, 0", "OK"]);
});

test("one alone, or the bare word, is no row, and no button is lost", () => {
  assert.deepEqual(said("TV Power", "Mute"), ["TV Power, Mute"]);
  assert.deepEqual(said("Power", "Power on", "Power off"), ["Power: On, Off", "Power"]);
  const names = ["A 1", "A 1", "B", "", "5", "TV on", "TV off", "Ήχος πάνω", "Ήχος κάτω"], { rows, others } = buttonRows(names.map(label => ({ label })));
  assert.equal(rows.flatMap(r => r.items).length + others.length, names.length);
});
