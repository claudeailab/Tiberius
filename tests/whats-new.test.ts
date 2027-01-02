import { strict as assert } from "node:assert";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { WHATS_NEW } from "@/lib/whats-new";

test("what's new is short: a plain title and one to four short sentences", () => {
  for (const { title, description } of WHATS_NEW) {
    assert.ok(title.length <= 40, title);
    assert.ok(description.length <= 210, `${title}: ${description.length} characters`);
    assert.ok(description.split(/[.?!](?:\s|$)/).filter(Boolean).length <= 4, title);
  }
});

test("each subject is there once, oldest first", () => {
  assert.equal(new Set(WHATS_NEW.map(e => e.title)).size, WHATS_NEW.length);
  assert.deepEqual(WHATS_NEW.map(e => e.date), WHATS_NEW.map(e => e.date).sort());
});

test("each entry has its two pictures, and no picture is left over", () => {
  const there = readdirSync(fileURLToPath(new URL("../public/whats-new/", import.meta.url))).sort();
  assert.deepEqual(there, WHATS_NEW.flatMap(e => [`${e.image}-dark.webp`, `${e.image}-light.webp`]).sort());
});
