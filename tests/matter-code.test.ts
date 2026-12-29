import assert from "node:assert/strict";
import { test } from "node:test";
import { spacedCode } from "@/lib/integrations/matter-code";

test("a Matter code gets its dashes while it is typed, and the cursor stays where it was", () => {
  let text = "";
  for (const d of "12345678901") text = spacedCode(text + d).text;
  assert.equal(text, "1234-567-8901");
  assert.equal(spacedCode("1234").text, "1234");   // the dash comes with the next digit, so that the last one can be taken back
  for (const pasted of ["1234-567-8901", "12345678901", " 1234 567 8901 "]) assert.equal(spacedCode(pasted).text, "1234-567-8901");
  assert.equal(spacedCode("123456789012345678901").text, "1234-567-8901-23456-78901");
  assert.equal(spacedCode("MT:Y.K9042C00KA0648G00").text, "MT:Y.K9042C00KA0648G00");
  assert.deepEqual(spacedCode("12934-567-890", 3), { text: "1293-456-7890", at: 3 });   // a digit put in the middle
  assert.deepEqual(spacedCode("1234567-8901", 4), { text: "1234-567-8901", at: 4 });    // a dash taken out comes back
});
