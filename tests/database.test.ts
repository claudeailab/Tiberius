import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

// MySQL 9.6 took them out of the server: a statement with one fails there, and at the start it keeps Tiberius from starting
test("no statement uses MD5() or SHA1(), which newer MySQL doesn't have", () => {
  const src = fileURLToPath(new URL("../src/", import.meta.url));
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter(f => /\.tsx?$/.test(f));
  assert.deepEqual(files.filter(f => /\b(MD5|SHA1?)\(/.test(readFileSync(src + f, "utf8"))), []);
});
