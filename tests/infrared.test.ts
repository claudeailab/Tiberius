import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { firstState, fitsOf, guess, PROTOCOLS, versionOf, within } from "@/lib/integrations/infrared";
import { heard, signalOfBytes, signalOfValue } from "@/lib/integrations/infrared/library";
import { airControls, everyVersion, setupOf, withAir } from "@/lib/integrations/infrared/remote";
import { tell, wantedNow, type Line } from "@/lib/integrations/infrared/teller";
import { STORED, type AirKept, type AirState, type Signal } from "@/lib/integrations/infrared/types";

// Signals recorded from real remotes: those in IRremoteESP8266's own tests (LGPL-2.1, vendor/irremoteesp8266), with what
// that library says each one is. other: of televisions, fans…, or too poor to tell
interface Recorded { protocol: string; test: string; bytes?: string | number[]; value?: string; other?: boolean; timings: number[] }
const recorded = JSON.parse(readFileSync("tests/infrared-signals.json", "utf8")) as Recorded[];
const ours = recorded.filter(r => !r.other);
const bytesOf = (s: string | number[]) => typeof s === "string" ? s.match(/../g)!.map(x => parseInt(x, 16)) : s;
const hex = (s: string) => s.split(" ").map(x => parseInt(x, 16));
const same = (id: string, protocol: string) => id.split(":")[0].startsWith(protocol);

// Messages for one button only: they carry no state, so nothing can be told from them
const NO_STATE = /^(ARGO|ECOCLIM|FUJITSU_AC|PANASONIC_AC|PANASONIC_AC32)$/;

test("every recorded air conditioner signal is recognised, and no other device's is taken for one", () => {
  assert.ok(ours.length > 130);
  let stateless = 0, sure = 0;
  for (const r of ours) {
    const g = guess([{ name: "Button", fits: fitsOf(r.timings) }]);
    if (!g.ids.length) { assert.match(r.protocol, NO_STATE, r.test); stateless++; continue; }
    assert.ok(same(g.ids[0], r.protocol), `${r.protocol} ${r.test}: ${g.ids}`);
    if (g.sure) sure++;
  }
  assert.ok(stateless <= 6, `${stateless}`);
  assert.ok(sure >= 114, `${sure}`);
  for (const r of recorded.filter(r => r.other)) assert.deepEqual(fitsOf(r.timings), [], r.test);
});

test("what is sent for a recorded state is what its remote sent", () => {
  // A signal without zeros and without the pause it ends in, neighbours of one kind together
  const joined = (t: number[]) => {
    const o: number[] = [];
    for (const x of t) if (x) { if (o.length && o.at(-1)! > 0 === x > 0) o[o.length - 1] += x; else o.push(x); }
    while (o.length && o.at(-1)! < 0) o.pop();
    return o;
  };
  for (const r of ours) {
    const h = heard(r.timings).find(x => x.protocol === r.protocol);
    if (!h) { assert.equal(r.protocol, "ARGO", r.test); continue; }   // its short message: the room's temperature
    const data = r.bytes ?? (/^(FUJITSU_AC|TOSHIBA_AC)$/.test(r.protocol) ? h.data : undefined);
    const sent = joined((data ? signalOfBytes(r.protocol, bytesOf(data)) : signalOfValue(r.protocol, BigInt(`0x${r.value ?? h.data}`), h.bits)).timings);
    let was = joined(r.timings);
    // Its clock moved on between the three times this one was sent: the last is what was read
    if (r.protocol === "SANYO_AC88") { was = was.slice(-179); }
    const n = Math.min(sent.length, was.length);
    assert.ok(n >= 0.45 * was.length && n > 50, `${r.protocol} ${r.test}: ${sent.length} of ${was.length}`);
    // The pause between two messages is any longer time
    for (let at = 0; at < n; at++) assert.ok(Math.abs(sent[at] - was[at]) <= Math.max(250, 0.4 * Math.abs(was[at])) || (sent[at] < -4000 && was[at] < -4000), `${r.protocol} ${r.test}, ${at}: ${sent[at]} for ${was[at]}`);
  }
});

test("every version of every protocol: each mode, temperature and fan speed is read back as it was sent", () => {
  for (const p of PROTOCOLS.values()) for (const v of p.variants) {
    const id = `${p.key}:${v.key}`;
    let which = -1;
    const check = (to: AirState, before = to) => {
      const s = p.write(v, to, before);
      assert.ok(s.timings.length <= 1024 && s.timings.every(Number.isInteger) && s.freq >= 20_000 && s.freq <= 60_000, `${id}: as the Shelly takes it`);
      // Among all protocols the first time, then only by its own: the same answer, in a tenth of the time
      const all = heard(s.timings, undefined, which), got = p.read(s.timings, all).find(f => f.variant === v.key)?.state;
      which = all.find(h => h.protocol === p.name)?.at ?? -1;
      // Off can be a message of its own that names no version; Bosch turns off with Coolix's
      if (!to.on) { assert.ok((p.key === "BOSCH144" ? heard(s.timings) : all).some(h => h.protocol === (p.key === "BOSCH144" ? "COOLIX" : p.name) && h.state?.on === false), id); return; }
      assert.ok(got, `${id} ${JSON.stringify(to)}`);
      if (p.power === "set") assert.equal(got.on, true, id);
      const { temps, winds } = v.modes[to.mode];
      assert.deepEqual([got.mode, temps.length ? got.temp : 0, winds.length ? got.wind : ""], [to.mode, temps.length ? to.temp : 0, winds.length ? to.wind : ""], `${id} ${JSON.stringify(to)}`);
    };
    for (const [mode, { temps, winds }] of Object.entries(v.modes)) {
      const at = within(v, { ...firstState(v), on: true, mode });
      check(at);
      for (const temp of temps) check({ ...at, temp });
      for (const wind of winds) check({ ...at, wind });
      if (p.power === "set") check({ ...at, on: false }, at);
    }
  }
});

test("a code's name tells versions apart that send the same signal", () => {
  const cool = signalOfBytes("KELON168", hex("83 06 00 82 00 00 80 34 00 00 00 80 1A AC 00 06 00 00 08 00 0E")), fits = fitsOf(cool.timings);
  assert.deepEqual(guess([{ name: "cool_auto_26", fits }]), { ids: ["KELON168:18"], sure: true });
  assert.deepEqual(guess([{ name: "cool_auto_24", fits }]), { ids: ["KELON168:16"], sure: true });
  assert.deepEqual(guess([{ name: "Button 1", fits }]), { ids: ["KELON168:18", "KELON168:16"], sure: false });
  assert.deepEqual(guess([{ name: "Button 1", fits }, { name: "power", fn: "power" }, { name: "Cool 26°", fits }]).sure, true, "one that says so is enough");
  const { p, v } = versionOf("KELON168:18")!, on = within(v, { ...firstState(v), on: true, temp: 26 });
  assert.deepEqual(p.write(v, on, on).timings.length, cool.timings.length);
  assert.deepEqual(fitsOf(p.write(v, on, on).timings).find(f => f.id === "KELON168:18")!.state.temp, 26);
  const bytes = (s: Signal) => heard(s.timings)[0].data.match(/../g)!.join(" ");
  assert.equal(bytes(p.sure!.start(v)), "83 06 00 71 80 00 80 35 00 00 00 80 1A DE 00 17 00 00 08 00 1F", "Smart");
  assert.equal(bytes(p.write(v, { ...on, on: false }, on)), "83 06 64 71 00 00 80 31 00 00 00 80 19 3D 00 01 00 00 08 00 09", "Power");
});

test("which protocol a remote works with", () => {
  const fits = fitsOf(ours.find(r => r.protocol === "GREE" && fitsOf(r.timings).length)!.timings);
  assert.equal(setupOf("tv", [{ name: "x" }], false), null, "a television's");
  assert.equal(setupOf(undefined, [{ name: "Dim 20" }, { name: "Warm" }], false, {}, "Light Commands"), null, "nothing says it is one");
  assert.ok(setupOf(undefined, [{ name: "x" }], false, {}, "Bedroom AC"), "its name says so");
  assert.ok(setupOf(undefined, [], false), "a new remote: its brand can be chosen");
  assert.ok(setupOf(undefined, [{ name: "x", fits }], false), "its code says so");
  const none = setupOf("ac", [], false)!;
  assert.deepEqual([none.use, none.versions], [null, []], "nothing learned yet: chosen from the list");
  assert.ok(setupOf("ac", [{ name: "x", fits }], false)!.use!.startsWith("GREE:"));
  assert.equal(setupOf("ac", [{ name: "x", fits }], true)!.use, null, "enough stored codes: they stay in use until something else is chosen");
  assert.equal(setupOf("ac", [{ name: "x", fits }], true, { use: "COOLIX:-1" })?.use ?? null, versionOf("COOLIX:-1") ? "COOLIX:-1" : null);
  assert.equal(setupOf("ac", [{ name: "x", fits }], false, { use: STORED })!.use, null);
  assert.equal(new Set(everyVersion().map(x => `${x.brand} ${x.name}`)).size, everyVersion().length, "each is told from the others in the list");
});

test("the remote shows what a version has, and setting one thing keeps the rest", () => {
  const { v } = versionOf("KELON168:18")!, s = within(v, { ...firstState(v), on: false, temp: 22, wind: "low" });
  const { controls } = airControls(v, s);
  assert.deepEqual(controls.map(c => c.key), ["ac:power", "ac:temp", "ac:mode", "ac:wind", "ac:swing", "ac:turbo", "ac:sleep", "ac:light"]);
  assert.deepEqual({ ...withAir(v, s, "ac:mode", "heat") }, { ...s, on: true, mode: "heat" });
  assert.equal(withAir(v, s, "ac:temp", 40), null);
  assert.equal(withAir(v, s, "ac:side", "on"), null);
  assert.equal(withAir(v, { ...s, mode: "auto" }, "ac:temp", 25)?.mode, "cool", "a mode without temperatures gives way");
  assert.equal(withAir(v, s, "ac:power", true)?.temp, 22);
});

// ── A simulated air conditioner with one button for on and off: what comes within two seconds after Smart is missed ──

const kelon = versionOf("KELON168:18")!;
function cooler(on: boolean) {
  const it = { on, mode: "", temp: 0, deaf: 0, clock: 0, signals: [] as string[], kept: {} as AirKept };
  const hear = (s: Signal) => {
    const d = bytesOf(heard(s.timings)[0].data);
    const what = d[15] === 0x17 ? "smart" : d[15] === 0x01 ? "power" : "state";
    it.signals.push(what);
    if (it.clock < it.deaf) return;
    if (what === "smart") { it.on = true; it.mode = "smart"; it.deaf = it.clock + 2000; }
    else if (what === "power") it.on = !it.on;
    else if (it.on) { const f = fitsOf(s.timings).find(x => x.id === "KELON168:18")!.state; it.mode = f.mode; it.temp = f.temp; }
  };
  const line = (now: AirState, during?: () => void): Line => ({ ...kelon, now, send: async s => hear(s), save: async k => { it.kept = k; }, wait: async ms => { during?.(); await new Promise(r => setTimeout(r, 5)); it.clock += ms; } });
  return { it, line };
}
const state = (x: Partial<AirState>) => within(kelon.v, { ...firstState(kelon.v), on: true, ...x });

test("on and off are sure, whatever it really was", async () => {
  for (const really of [true, false]) for (const thought of [true, false]) for (const wanted of [true, false]) {
    const { it, line } = cooler(really);
    await tell("sure", line(state({ on: thought })), state({ on: wanted, temp: 21 }), true);
    assert.equal(it.on, wanted, `was ${really}, thought ${thought}`);
    assert.deepEqual(it.signals, ["smart", wanted ? "state" : "power"]);
    if (wanted) assert.deepEqual([it.mode, it.temp], ["cool", 21]);
    assert.deepEqual([it.kept.state?.on, it.kept.going], [wanted, undefined]);
  }
});

test("another setting while it runs needs one signal, and turns it on when it is off", async () => {
  const a = cooler(true);
  await tell("set", a.line(state({})), state({ temp: 19 }), false);
  assert.deepEqual([a.it.signals, a.it.temp], [["state"], 19]);
  const b = cooler(false);
  await tell("set", b.line(state({ on: false })), state({ temp: 19 }), false);
  assert.deepEqual([b.it.signals, b.it.on, b.it.temp], [["smart", "state"], true, 19]);
});

test("pressed again while a sequence runs: one sequence, and the last request wins", async () => {
  const { it, line } = cooler(false), more: Promise<void>[] = [];
  const press = (x: Partial<AirState>, power = false) => more.push(tell("quick", line(state({ on: false })), state(x), power));
  await tell("quick", line(state({ on: false }), () => {
    press({ temp: 20 }); press({ on: false }, true); press({ temp: 27 }, true); press({ temp: 28 });
    assert.equal(wantedNow("quick")?.temp, 28);
  }), state({ temp: 24 }), true);
  await Promise.all(more);
  assert.deepEqual([it.signals, it.on, it.temp, it.kept.state?.temp], [["smart", "state"], true, 28, 28]);

  const off = cooler(false), said: number[] = [];
  await tell("quick", off.line(state({ on: false }), () => { more.push(tell("quick", off.line(state({})), state({ on: false }), true)); }), state({}), true);
  more.forEach((m, n) => m.then(() => said.push(n)));
  await Promise.all(more);
  assert.deepEqual(said, [...said].sort((a, b) => a - b), "heard of in the order they were asked");
  assert.deepEqual([off.it.signals, off.it.on], [["smart", "power"], false], "on, then off at once");
});

test("something pressed as the last signal goes out is still done", async () => {
  const { it, line } = cooler(true), base = line(state({}));
  let asked: Promise<void> | undefined;
  await tell("late", { ...base, send: async s => { await base.send(s); asked ??= tell("late", base, state({ temp: 30 }), false); } }, state({ temp: 20 }), false);
  await asked;
  assert.deepEqual([it.signals, it.temp], [["state", "state"], 30]);
});

test("a sender that fails says so, and what is known stays true", async () => {
  const { it, line } = cooler(false), base = line(state({ on: false }));
  let n = 0;
  await assert.rejects(tell("fails", { ...base, send: async s => { if (n++) throw new Error("away"); await base.send(s); } }, state({ on: false }), true), /away/);
  assert.deepEqual([it.on, it.kept.state?.on, it.kept.going, wantedNow("fails")], [true, true, undefined, undefined], "Smart left it running");
});
