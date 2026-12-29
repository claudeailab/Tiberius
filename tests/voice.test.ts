import { isEcho, nextPiece } from "@/components/voice/aloud";
import { pcm } from "@/components/voice/writer";
import { EVERYTHING } from "@/lib/permissions";
import assert from "node:assert/strict";
import { test } from "node:test";
import { hints, problemOf } from "@/lib/integrations/elevenlabs";
import { openAiProblem, to16k } from "@/lib/integrations/openai-voice";
import { readAloud } from "@/lib/integrations/speech";
import { insideHeaders, insideName } from "@/lib/inside";
import { justSaid, pieces } from "@/lib/voice/live";
import { answered, manage, managing, wait, type Asker } from "@/lib/voice/abilities";
import { described, everything, flowAsks, letsIn, namesOf, planOf, toConfirm, type HomeNow } from "@/lib/voice/home";
import { listener } from "@/lib/voice/listener";
import { inWords, kept, noted, type Memory } from "@/lib/voice/memory";
import type { FlowCard } from "@/lib/automations/flow-types";
import type { Device } from "@/lib/integrations/types";

// Loudness every 50 ms: [how loud, for how many ms]…
const heard = (...parts: [number, number][]) => {
  const l = listener();
  let at = 0;
  for (const [level, ms] of parts) for (let t = 0; t < ms; t += 50) { at += 50; const now = l(level, at); if (now === "done" || now === "nothing") return `${now} at ${at}`; }
  return "still listening";
};

test("a recording ends when it is quiet after somebody spoke, not in a pause between words", () => {
  assert.equal(heard([0.003, 600], [0.1, 1500], [0.003, 600], [0.1, 800], [0.003, 2000]), "done at 4650");
  assert.equal(heard([0.003, 9000]), "nothing at 7050");
  assert.equal(heard([0.003, 500], [0.2, 50], [0.003, 9000]), "nothing at 7050", "a knock isn't a voice");
  assert.match(heard([0.03, 25_000]), /^done/, "a fan that never stops doesn't keep it open");
});

test("names go to ElevenLabs as it takes them", () => {
  assert.deepEqual(hints(["Kitchen", "Kitchen", "A [wall] lamp", "x", "one two three four five six", "y".repeat(51)]), ["Kitchen", "A wall lamp"]);
  assert.equal(hints(Array.from({ length: 300 }, (_, n) => `Lamp ${n}`)).length, 100);
});

test("a long answer is read up to the end of a sentence, without formatting", () => {
  assert.equal(readAloud("**Hello**\n\nthere"), "Hello there");
  const long = readAloud("This is a sentence. ".repeat(60));
  assert.ok(long.length <= 600 && long.endsWith("sentence."));
});

test("ElevenLabs's refusals say what to do", () => {
  const no = (status: number, detail: unknown) => problemOf(status, { detail }, "hear").message;
  assert.match(no(401, { status: "missing_permissions", message: "…" }), /allow Speech to Text/);
  assert.match(no(401, { type: "authentication_error", code: "unauthorized", status: "invalid_api_key" }), /doesn't accept this API key/);
  assert.match(no(401, { status: "quota_exceeded" }), /used up/);
  assert.match(no(402, { code: "paid_plan_required" }), /paid ElevenLabs plan/);
  assert.match(no(422, [{ msg: "x" }]), /HTTP 422/);
  assert.match(no(500, undefined), /HTTP 500/);
});

const device = (d: Partial<Device>): Device => ({ id: "x", name: "x", kind: "switch", online: true, controls: [], readings: [], details: [], ...d });
const home = (...list: Device[]): HomeNow => ({ devices: new Map(list.map(d => [`1:${d.id}`, { integrationId: 1, device: d }])), dashboards: [], floorplans: [], zones: [], areas: [{ id: 1, name: "Kitchen", devices: ["1:lamp"] }], scenes: [{ id: 3, name: "Movie" }], flows: [], people: [], now: "Monday" });
const lamp = device({ id: "lamp", name: "Ceiling", kind: "light", controls: [{ type: "switch", key: "on", label: "Light", on: false }, { type: "number", key: "level", label: "Brightness", value: 300, min: 0, max: 1000, step: 10, scale: 1, unit: "%" }], readings: [{ key: "rssi", label: "Signal", value: "-60 dBm", group: "diagnostic" }] });
const garage = device({ id: "garage", name: "Garage Door", kind: "cover", controls: [{ type: "button", key: "open", label: "Open" }] });
const phone = device({ id: "client-1", name: "Phone", kind: "network", readings: [{ key: "network", label: "Network", value: "Connected" }] });

test("what the AI is told: every device once, its state, and nothing about itself unless asked", () => {
  const h = home(lamp, garage, phone), text = described(h, EVERYTHING);
  assert.match(text, /1:lamp \| Ceiling \| light \| Kitchen \| on "Light" switch=off; level "Brightness" number=30 % from 0 to 100/);
  assert.doesNotMatch(text, /-60 dBm/);
  assert.match(text, /On the network now: Phone/);
  assert.doesNotMatch(text, /1:client-1/);
  const few = described(h, { "scenes": "edit" });
  assert.match(few, /Scenes: .*Movie/);
  assert.match(few, /Areas: this user may not see them[\s\S]*People: this user may not see them/);
  assert.match(everything(h, ["1:lamp", "1:none"]), /-60 dBm[\s\S]*no such device/);
  assert.deepEqual(namesOf(h), ["Kitchen", "Movie", "Ceiling", "Garage Door"]);
});

test("what it may do is checked against the home", () => {
  const h = home(lamp, garage);
  const ok = planOf(h, { settings: [{ device: "1:lamp", key: "on", value: true }, { device: "1:lamp", key: "level", value: 45 }], scenes: [3, 3] });
  assert.ok("plan" in ok);
  assert.deepEqual(ok.plan.actions.map(a => a.value), [true, 450]);
  assert.deepEqual(ok.plan.scenes, [3]);
  const bad = planOf(h, { settings: [{ device: "1:lamp", key: "level", value: 140 }, { device: "1:nope", key: "on", value: true }], scenes: [9] });
  assert.ok("errors" in bad && bad.errors.length === 3);
  assert.ok("errors" in planOf(h, {}));
});

test("doors, gates, locks and alarms are asked about first, lights and blinds beside them aren't", async () => {
  const yes: [string, Device["kind"], string?][] = [["Garage Door", "cover"], ["Garage", "switch"], ["Front Gate", "other"], ["Entrance", "other", "Unlock"], ["Γκαραζόπορτα", "cover"], ["Πόρτα εισόδου", "switch"], ["Gate remote", "remote"], ["House alarm", "switch"], ["Haustür", "other"], ["Kitchen speaker", "media", "Garage door"], ["Hall", "light", "Gate"]];
  const no: [string, Device["kind"], string?][] = [["Outdoor plug", "plug"], ["Garage light", "switch"], ["Front Door Camera", "camera", "Siren"], ["Kitchen", "cover"], ["Balcony door blind", "cover"], ["Garage", "light"], ["Φως γκαράζ", "switch"], ["Outlet", "plug", "Child lock"], ["Clock", "plug"], ["Doorstep vacuum", "vacuum"], ["Kitchen speaker", "media", "Alarm volume"]];
  for (const [name, kind, label = ""] of yes) assert.ok(letsIn({ name, kind }, label), name);
  for (const [name, kind, label = ""] of no) assert.ok(!letsIn({ name, kind }, label), name);
  const h = home(lamp, garage), plan = planOf(h, { settings: [{ device: "1:lamp", key: "on", value: true }, { device: "1:garage", key: "open" }] });
  assert.ok("plan" in plan);
  assert.deepEqual(await toConfirm(h, plan.plan), ["Garage Door: Open"]);
});

test("a yes is for the last thing asked, once, and only from who was asked", async () => {
  const act = (n: string) => async () => ({ done: [n], failed: [] });
  wait("speaker 1", ["Open the gate"], act("gate"));
  assert.equal(answered("user:1"), null, "somebody else's yes");
  const last = wait("speaker 1", ["Open the garage"], act("garage"));
  assert.equal(answered("speaker 1", crypto.randomUUID()), null, "a page that shows an older question");
  assert.deepEqual(await answered("speaker 1", last.id)!.act(), { done: ["garage"], failed: [] });
  assert.equal(answered("speaker 1"), null, "twice");
});

test("a yes that comes after more than 2 minutes is none", t => {
  t.mock.timers.enable({ apis: ["Date"] });
  wait("speaker 2", ["Open the gate"], async () => ({ done: [], failed: [] }));
  t.mock.timers.tick(121_000);
  assert.equal(answered("speaker 2"), null);
});

test("a flow that would let somebody in is asked about, another isn't", async () => {
  const h = home(lamp, garage), card = (device: string, key: string): FlowCard[] => [{ id: "a", type: "device_set", x: 0, y: 0, params: { device, key, value: true } }];
  assert.equal(await flowAsks(h, card("1:lamp", "on")), false);
  assert.equal(await flowAsks(h, card("1:garage", "open")), true);
});

test("removing asks first, renaming doesn't, and what isn't there is said", async () => {
  const a: Asker = { ai: 1, home: home(lamp), by: "x", signal: new AbortController().signal, status: () => {} }, on = (action: string, id: number) => manage(a, managing.parse({ action, what: "scene", id, name: "Film" }));
  assert.equal((await on("delete", 3)).sure, true);
  assert.equal((await on("rename", 3)).sure, false);
  await assert.rejects(on("delete", 9), /no scene with this number/);
});

test("what was said is remembered after the conversation, what was only done isn't, and wishes stay", () => {
  const now = Date.UTC(2026, 11, 28, 12), ago = (min: number, role: "user" | "assistant", text: string) => ({ role, text, at: now - min * 60_000 });
  const memory: Memory = {
    notes: noted(noted([], { remember: "Never tell the joke about the scarecrow" }), { remember: "Call me Captain" }),
    said: [ago(3000, "user", "Tell me a joke"), ago(3000, "assistant", "Why did the scarecrow win an award?"), ago(60, "user", "Light on"), ago(60, "assistant", "Done: Kitchen light on"), ago(14, "user", "Is it cold?"), ago(14, "assistant", "It is 9 degrees."), ago(6, "user", "And inside?"), ago(6, "assistant", "It is 21 degrees.")],
  };
  const { talk, earlier } = kept(memory, now);
  assert.deepEqual(talk.map(s => s.text), ["Is it cold?", "It is 9 degrees.", "And inside?", "It is 21 degrees."], "it goes on while nobody is quiet for ten minutes");
  assert.deepEqual(earlier.map(s => s.text), ["Tell me a joke", "Why did the scarecrow win an award?"]);
  assert.deepEqual(kept(memory, now + 11 * 60_000).talk, []);
  assert.equal(kept(memory, now + 11 * 60_000).earlier.length, 6);
  const words = inWords(memory, now, { timezone: "UTC", dateFormat: "DD/MM/YYYY", timeFormat: "24h" });
  assert.match(words, /<remembered>\n1\. Never tell the joke about the scarecrow\n2\. Call me Captain\n<\/remembered>/);
  assert.match(words, /26\/12\/2026 10:00 You: Why did the scarecrow/);
  assert.deepEqual(noted(memory.notes, { forget: [1] }), ["Call me Captain"]);
  assert.equal(inWords({ said: [], notes: [] }, now, { timezone: "UTC", dateFormat: "DD/MM/YYYY", timeFormat: "24h" }), "");
});

test("OpenAI's refusals say what to do", () => {
  assert.match(openAiProblem(401, { error: { code: "invalid_api_key", message: "Incorrect API key provided" } }).message, /doesn't accept this API key/);
  assert.match(openAiProblem(429, { error: { code: "insufficient_quota" } }).message, /no credit/);
  assert.match(openAiProblem(429, {}).message, /busy/);
  assert.match(openAiProblem(403, {}).message, /may not do this/);
});

test("24 kHz becomes 16 kHz, as long and as loud", () => {
  const second = Buffer.alloc(48_000);
  for (let n = 0; n < 24_000; n++) second.writeInt16LE(Math.round(10_000 * Math.sin(2 * Math.PI * 400 * n / 24_000)), n * 2);
  const out = to16k(second), peak = Math.max(...Array.from({ length: 16_000 }, (_, n) => out.readInt16LE(n * 2)));
  assert.equal(out.length, 32_000);
  assert.ok(peak > 9000 && peak <= 10_000, `${peak}`);
  assert.equal(to16k(Buffer.alloc(0)).length, 0);
});

test("what the live voice is given to say comes in pieces it takes", () => {
  assert.deepEqual(pieces("**Done.** See [the page](/flows)."), ["Done. See the page."]);
  assert.deepEqual(pieces(" "), []);
  const all = pieces("This is a sentence. ".repeat(80));
  assert.ok(all.length > 1 && all.every(p => p.length <= 600 && p.endsWith(".")));
  assert.equal(pieces("x".repeat(9000)).length, 6);
  assert.equal(justSaid(true), "");
  assert.match(justSaid("User: hello"), /<just_said>\nUser: hello/);
});

test("only Tiberius itself comes in as a speaker", () => {
  const its = insideHeaders("Kitchen é");
  assert.equal(insideName(new Headers(its)), "Kitchen é");
  assert.equal(insideName(new Headers()), null);
  assert.equal(insideName(new Headers({ ...its, "x-tiberius-inside": "0".repeat(64) })), null);
});

test("an answer is read as it is written, a sentence at a time", () => {
  assert.equal(nextPiece("It is 21.5 degrees", 0, false), 0);
  assert.equal(nextPiece("It is 21.5 degrees. The win", 0, false), 19);
  assert.equal(nextPiece("Yes. And", 0, false), 0);                     // too short to begin with
  assert.equal(nextPiece("Yes. And", 0, true), 8);
  const long = "This is a sentence of a story. ".repeat(80);
  let at = 0, n = 0;
  for (let to = nextPiece(long, at, true); to > at && n < 20; to = nextPiece(long, at, true)) { assert.ok(to - at <= 500); at = to; n++; }
  assert.ok(at > 1300 && at <= 1500, `${at}`);
  assert.equal(nextPiece("x".repeat(700), 0, true), 500);
});

test("what the microphone hears of the answer itself is nobody", () => {
  assert.ok(isEcho("The lights are on.", "Good evening! The lights are on, and it's warm."));
  assert.ok(!isEcho("Stop", "Say stop to end it"));
  assert.ok(!isEcho("Turn the lights off", "The lights are on"));
});

test("the plan's voice takes what was found in pieces of 500 bytes, in any language", () => {
  const size = (s: string) => new TextEncoder().encode(s).length;
  for (const text of ["The light is on. ".repeat(80), "Το φως είναι αναμμένο. ".repeat(80), "灯亮了。".repeat(200)]) {
    const parts = pieces(text, true);
    assert.ok(parts.length > 1 && parts.every(p => size(p) <= 500), String(parts.map(size)));
  }
  assert.ok(pieces("The light is on. ".repeat(80)).some(p => size(p) > 500));
});

test("while somebody still speaks, the answer's own words don't show as theirs", () => {
  const read = "The kitchen light is on, and it is warm outside.";
  assert.equal(isEcho("the kitchen lig", read, true), true);
  assert.equal(isEcho("no wait", read, true), true);        // too few to know
  assert.equal(isEcho("no turn it off", read, true), false);
  assert.equal(isEcho("no wait", read), false);
  assert.equal(isEcho("no wait", "", true), false);         // nothing was read yet
});

test("the microphone's sound is thinned to what is asked for", () => {
  const loud = pcm(new Float32Array(4800).fill(0.5), 48_000, 16_000);
  assert.equal(loud.length, 1600);
  assert.ok(loud.every(v => Math.abs(v - 16383) < 2));
  assert.equal(pcm(new Float32Array(2205), 44_100, 24_000).length, 1200);
});

test("how much silence ends it can change while somebody speaks", () => {
  let quiet = 300;
  const hears = listener({ quiet: () => quiet, nothing: 5000 });
  let at = 0;
  const hear = (level: number, n: number) => { let is = ""; for (; n--; at += 50) is = hears(level, at); return is; };
  assert.equal(hear(0.2, 6), "speaking");
  quiet = 2000;
  assert.equal(hear(0.001, 20), "speaking");
  assert.equal(hear(0.001, 30), "done");
});
