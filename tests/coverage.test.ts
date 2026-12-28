import { strict as assert } from "node:assert";
import { test } from "node:test";
import { tracked } from "../src/lib/integrations/coverage";

test("what wasn't read is listed, also an empty value that was, and the rest of a list", () => {
  const t = tracked({ temperature: 21, state: null as string | null, list: [1, 2, 3], button: "single", password: "hidden", key: Buffer.from("x") });
  void t.value.temperature; void t.value.state; void t.value.list[0];
  assert.deepEqual(t.left(), [{ label: "State", value: "—" }, { label: "List", value: "2, 3" }, { label: "Button", value: "single" }]);
});
