import { test } from "node:test";
import assert from "node:assert/strict";
import { searchDevices } from "@/lib/device-search";

test("a search finds names before models", () => {
  const all = [["Bedroom 1 Light", "Shelly 1PM"], ["Bedroom 2 Light", "Shelly 1PM"], ["Bedroom 2 Blinds", "Tuya 1"], ["Hall Lamp", "Shelly 1PM"]];
  const find = (q: string) => [...searchDevices(all, q, x => x[0], x => x[1])].map(x => x[0]);
  assert.deepEqual(find("bedroom 1"), ["Bedroom 1 Light"]);
  assert.deepEqual(find("light bedroom"), ["Bedroom 1 Light", "Bedroom 2 Light"]);
  assert.deepEqual(find("tuya"), ["Bedroom 2 Blinds"]);
  assert.equal(find("").length, 4);
  assert.deepEqual(find("nothing"), []);
});
