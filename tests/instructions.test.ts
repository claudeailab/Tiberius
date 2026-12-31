import { strict as assert } from "node:assert";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { FROM, instructions } from "@/lib/ai-chat/instructions";
import { flowTold } from "@/lib/automations/assistant";

const lib = fileURLToPath(new URL("../src/lib/", import.meta.url));
const shown = instructions().flatMap(t => [t.title, ...t.sections.flatMap(s => s.parts.map(p => p.text)), ...t.tools.flatMap(g => g.tools.flatMap(x => [x.text, ...x.fields]))]).join("\n");
// What is said to an AI: a question put to one, and a text that speaks to it
const ASKS = /\bconverse(<\w+>)?\(|(base|developer|realtimeStart)Instructions:/, SPEAKS = /[`"](?:<spoken>|<by_voice>)?(You (?:are|run|build|design|write|read|look|only)\b[^`"$\n]{20,80}|This was said aloud[^`"$\n]{20,80}|Everything else in Tiberius\.[^`"$\n]{20,80}|Another program does[^`"$\n]{20,60})/g;

test("every file that tells an AI something is in Settings → AI Instructions", () => {
  const files = readdirSync(lib, { recursive: true, encoding: "utf8" }).map(f => f.replaceAll("\\", "/")).filter(f => f.endsWith(".ts") && f !== "ai-chat/instructions.ts");
  const found = files.filter(f => { const s = readFileSync(lib + f, "utf8"); return ASKS.test(s) || s.search(SPEAKS) >= 0; }).filter(f => f !== "whats-new.ts");
  assert.deepEqual(found.filter(f => !FROM.includes(f)), [], "add what it tells the AI to ai-chat/instructions.ts");
  for (const f of FROM) assert.ok(files.includes(f), `${f} is gone`);
});

test("what is shown is what the AI gets", () => {
  let n = 0;
  for (const f of FROM) for (const [, words] of readFileSync(lib + f, "utf8").matchAll(SPEAKS)) { n++; assert.ok(shown.includes(words), `${f}: ${words}`); }
  assert.ok(n >= 12, `only ${n} found`);
  for (const f of FROM) for (const [, words] of readFileSync(lib + f, "utf8").matchAll(/\bname: "\w+",\s+description: "([^"\\]{10,})/g)) assert.ok(shown.includes(words), `${f}: ${words}`);
});

test("each has its own words, and nothing of this home", () => {
  const all = instructions();
  assert.equal(new Set(all.map(t => t.id)).size, all.length);
  for (const t of all) {
    assert.ok(t.where && t.sections[0].along);
    assert.equal(new Set(t.sections.map(s => s.title)).size, t.sections.length, t.title);
    for (const p of t.sections.flatMap(s => s.parts)) assert.ok(p.text.length > 15 && !/undefined|\[object/.test(p.text), t.title);
  }
});

test("whatever asks an AI goes through converse(), so that every maker works there", () => {
  const files = readdirSync(lib, { recursive: true, encoding: "utf8" }).map(f => f.replaceAll("\\", "/")).filter(f => f.endsWith(".ts") && f !== "ai-chat/converse.ts");
  assert.deepEqual(files.filter(f => /import [^;]*\bask(Claude|Codex|Deepseek)\b/.test(readFileSync(lib + f, "utf8"))), []);
});

test("a text's headings are its sections, and no word is lost", () => {
  const flows = instructions().find(t => t.id === "flow")!;
  assert.deepEqual(flows.sections.map(s => s.title), ["Overview", "Cards", "Details", "How to work"]);
  assert.deepEqual(flows.sections.flatMap(s => s.parts.map(p => p.text)).join("\n").split(/\s+/), flowTold.rules.split(/\s+/));
});
