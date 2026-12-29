import { test } from "node:test";
import assert from "node:assert/strict";
import { layGroups, searchDevices } from "@/lib/device-columns";

test("groups fill the columns: none overlap, none is cut, and it is as low as it can be", () => {
  for (const counts of [[], [1], [6, 24], [6, 24, 6, 6], [18, 11, 4, 5, 2, 1, 1], [40, 1, 1], [3, 3, 3, 3, 3, 3], [0, 7].filter(Boolean), [120, 60, 9, 1, 1, 1]]) for (const columns of [1, 2, 4, 6, 7]) {
    const p = layGroups(counts, columns), taken = new Set<string>();
    p.forEach((g, i) => {
      assert.ok(g.at + g.span <= columns && g.tall >= 3 + 2 * Math.ceil(counts[i] / g.span), `${counts} in ${columns}`);
      for (let c = g.at; c < g.at + g.span; c++) for (let y = g.top; y < g.top + g.tall; y++) { assert.ok(!taken.has(`${c}:${y}`)); taken.add(`${c}:${y}`); }
    });
    if (counts.length) assert.equal(taken.size, columns * Math.max(...p.map(g => g.top + g.tall)), `nothing empty: ${counts} in ${columns}`);
  }
  assert.deepEqual(layGroups([6, 24], 2), [{ at: 0, span: 2, top: 0, tall: 9 }, { at: 0, span: 2, top: 9, tall: 27 }]);   // wider, so lower
  const high = Math.max(...layGroups([18, 11, 4, 5, 2, 1, 1], 6).map(g => g.top + g.tall));
  assert.ok(high <= 21, `${high}`);   // nine rows at most under a title
});

test("a search finds names before models", () => {
  const all = [["Bedroom 1 Light", "Shelly 1PM"], ["Bedroom 2 Light", "Shelly 1PM"], ["Bedroom 2 Blinds", "Tuya 1"], ["Hall Lamp", "Shelly 1PM"]];
  const find = (q: string) => [...searchDevices(all, q, x => x[0], x => x[1])].map(x => x[0]);
  assert.deepEqual(find("bedroom 1"), ["Bedroom 1 Light"]);
  assert.deepEqual(find("light bedroom"), ["Bedroom 1 Light", "Bedroom 2 Light"]);
  assert.deepEqual(find("tuya"), ["Bedroom 2 Blinds"]);
  assert.equal(find("").length, 4);
  assert.deepEqual(find("nothing"), []);
});
