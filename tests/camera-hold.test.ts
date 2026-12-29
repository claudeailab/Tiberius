import assert from "node:assert/strict";
import { test } from "node:test";
import { missed, type Missed } from "@/lib/integrations/camera-hold";

test("a camera that refuses once is asked again soon and not reported; one that keeps refusing is, less and less often", () => {
  const all: Missed[] = [];
  for (let n = 0; n < 8; n++) all.push(missed(all.at(-1), 0));
  assert.deepEqual(all.map(m => m.told), [false, true, true, true, true, true, true, true]);
  assert.deepEqual(all.map(m => m.wait / 1000), [25, 60, 120, 240, 480, 900, 900, 900]);
});
