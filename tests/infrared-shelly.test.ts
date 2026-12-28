import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { db } from "@/lib/db";
import { acText } from "@/lib/integrations/ac";
import { kelon168 } from "@/lib/integrations/infrared/kelon168";
import { heard, signalFor, signalOfBytes } from "@/lib/integrations/infrared/library";
import { STORED } from "@/lib/integrations/infrared/types";
import { linkDataNow, type LinkData, type ShellyLink } from "@/lib/integrations/links";
import { addedAction, addedDevices, addedTo, changeAir, readAdded } from "@/lib/integrations/shelly-added";
import { powerSwitchesOf } from "@/lib/integrations/state";

// An IR Controller with three remotes: an air conditioner with one learned button (its power only toggles, and it misses what
// comes too soon after Smart), one without any, and one with enough stored codes to work with those

const hex = (s: string) => s.split(" ").map(x => parseInt(x, 16));
const cool26 = signalOfBytes("KELON168", hex("83 06 00 82 00 00 80 34 00 00 00 80 1A AC 00 06 00 00 08 00 0E")).timings;
const gree = (temp: number) => { const s = { on: true, mode: "cool", temp, fan: "auto" }; return signalFor("GREE", 1, s, s).timings; };
const remote = (id: number, name: string, type: string | null) => ({ key: `irdevice:${id}`, status: { id, uid: `remote-${id}` }, config: { id, name, type } });
const code = (id: number, of: number, name: string, timings?: number[]) => ({ key: `ircode:${id}`, status: { id, uid: `code-${id}` }, config: { id, name, device_id: of, ...(timings ? { timings } : {}) } });
const parts = [
  remote(200, "Bedroom AC", "ac"), code(210, 200, "cool_auto_26", cool26), code(211, 200, "power"), code(212, 200, "clean"),
  remote(201, "Office AC", "ac"),
  remote(202, "Hall AC", "ac"), code(220, 202, "cool_22", gree(22)), code(221, 202, "cool_23", gree(23)), code(222, 202, "cool_24"), code(223, 202, "power_off"),
  remote(203, "TV", "tv"), code(230, 203, "power", cool26),
];
const sent: string[] = [];
const ac = { on: false, deaf: 0 };
const server = createServer((req, res) => {
  let body = "";
  req.on("data", d => { body += d; });
  req.on("end", () => {
    const { method, params } = JSON.parse(body) as { method: string; params: { offset: number; id: number; timings: number[] } };
    let result: unknown = null;
    if (method === "Shelly.GetComponents") result = { components: parts.slice(params.offset, params.offset + 5), total: parts.length };
    else if (method === "IRCode.GetConfig") result = params.id === 222 ? { timings: gree(24) } : {};
    else if (method === "IRDevice.GetStatus") result = {};
    else if (method === "IRCode.Emit") sent.push(`code ${params.id}`);
    else if (method === "IR.EmitRaw") {
      assert.ok(params.timings.length <= 1024 && params.timings.at(-1)! >= -40_000);
      const h = heard(params.timings)[0], d = hex(h.data.match(/../g)!.join(" "));
      if (h.protocol !== "KELON168") sent.push(`${h.protocol} ${h.state?.on ? `${h.state.mode} ${h.state.temp}` : "off"}`);
      else {
        const what = d[15] === 0x17 ? "smart" : d[15] === 1 ? "power" : `state ${18 + (d[3] >> 4)}`;
        sent.push(what);
        if (Date.now() >= ac.deaf) { if (what === "smart") { ac.on = true; ac.deaf = Date.now() + 40; } else if (what === "power") ac.on = !ac.on; }
      }
    }
    res.end(JSON.stringify({ id: 1, result }));
  });
});
const there = async () => true, wait = kelon168.sure!.wait;
let link: ShellyLink;
before(async () => {
  await new Promise<void>(r => server.listen(0, "127.0.0.1", r));
  link = { id: "aa02", name: "IR controller", gen: "G4", ip: `127.0.0.1:${(server.address() as AddressInfo).port}` };
  Object.assign(db, { insert: () => ({ values: () => ({ onDuplicateKeyUpdate: async () => {} }) }) });
  kelon168.sure!.wait = 60;
  links().set(7, { shelly: [link] });
  await readAdded(7, link, {});
});
after(() => { server.close(); kelon168.sure!.wait = wait; });
const links = () => (globalThis as { __tiberiusLinks?: Map<number, LinkData> }).__tiberiusLinks ??= new Map();
const devices = () => addedDevices(link, { name: link.name, online: true, via: "local" }, {}, addedTo(7, link), () => false, linkDataNow(7).infrared);
const at = (name: string) => devices().find(d => d.name === name)!;
const press = (name: string, key: string, value?: unknown, expect?: (k: string, v: unknown) => void) => addedAction(7, at(name).id, key, value, there, expect);
const since = () => sent.splice(0);

test("one learned code makes the whole remote; its signal isn't kept", () => {
  const d = at("Bedroom AC");
  assert.ok(!JSON.stringify(linkDataNow(7)).includes(String(cool26[0])));
  assert.deepEqual([d.kind, d.infrared?.use, d.infrared?.sure, d.infrared?.power], ["ac", "KELON168:18", true, "sure"]);
  assert.deepEqual(d.controls.map(c => c.key), ["ac:power", "ac:temp", "ac:mode", "ac:wind", "ac:swing", "ac:turbo", "ac:sleep", "ac:light", "ir:code-212"]);
  assert.deepEqual(powerSwitchesOf(d).map(c => c.key), ["ac:power"], "its light isn't what turns it on");
  assert.deepEqual([at("TV").kind, at("TV").infrared], ["remote", undefined]);
});

test("on, a temperature and off: sent raw, and the state is remembered", async () => {
  const told: string[] = [];
  await press("Bedroom AC", "ac:temp", 21, (k, v) => told.push(`${k} ${v}`));
  assert.deepEqual([since(), ac.on, acText(at("Bedroom AC"))], [["smart", "state 21"], true, "Cool · 21 °C"]);
  assert.ok(told.includes("ac:power true"));
  await press("Bedroom AC", "ac:temp", 22);
  assert.deepEqual(since(), ["state 22"]);
  await press("Bedroom AC", "ac:power", false);
  assert.deepEqual([since(), ac.on, acText(at("Bedroom AC"))], [["smart", "power"], false, "Off"]);
  await assert.rejects(press("Bedroom AC", "ac:temp", 50), /doesn't take/);
  await assert.rejects(addedAction(7, at("Bedroom AC").id, "ac:power", true, async () => false), /doesn't answer/);
});

test("quick presses: one sequence, the last one wins, and pages show it at once", async () => {
  const all = [press("Bedroom AC", "ac:power", true)];
  await new Promise(r => setTimeout(r, 30));
  all.push(press("Bedroom AC", "ac:temp", 25), press("Bedroom AC", "ac:temp", 27));
  await new Promise(r => setTimeout(r, 10));
  assert.equal(acText(at("Bedroom AC")), "Cool · 27 °C");
  await Promise.all(all);
  assert.deepEqual([since(), ac.on], [["smart", "state 27"], true]);
});

test("a restart in the middle of a sequence: it is finished when the Shelly answers again", async () => {
  const id = at("Bedroom AC").id, data = JSON.parse(JSON.stringify(linkDataNow(7))) as LinkData, state = data.infrared![id].state!;
  data.infrared![id].going = { to: { ...state, on: false }, at: Date.now() - 60_000 };
  links().set(7, data);
  await readAdded(7, link, {}, true);
  await new Promise(r => setTimeout(r, 1500));
  assert.deepEqual([since(), ac.on, linkDataNow(7).infrared![id].going], [["smart", "power"], false, undefined]);
  linkDataNow(7).infrared![id].going = { to: { ...state, on: false }, at: Date.now() - 3600_000 };
  await readAdded(7, link, {}, true);
  await new Promise(r => setTimeout(r, 50));
  assert.deepEqual([since(), at("Bedroom AC").controls[0]], [[], { type: "switch", key: "ac:power", label: "Power", on: true }], "an hour later nothing starts by itself");
});

test("enough stored codes: they stay in use, also where the signals come one by one, until its owner chooses", async () => {
  const d = at("Hall AC");
  assert.deepEqual([d.infrared?.use, d.infrared?.stored, d.infrared?.versions[0]?.id.split(":")[0]], [null, true, "GREE"]);
  assert.equal(addedTo(7, link).filter(a => a.fits).length, 4);
  await press("Hall AC", "ac:temp", 23);
  assert.deepEqual(since(), ["code 221"]);
  await changeAir(7, d.id, { do: "use", version: d.infrared!.versions[0].id }, there);
  await press("Hall AC", "ac:temp", 28);
  assert.deepEqual(since(), ["GREE cool 28"]);
  await changeAir(7, d.id, { do: "use", version: STORED }, there);
  await press("Hall AC", "ac:temp", 23);
  assert.deepEqual(since(), ["code 221"]);
});

test("no code at all: a version from the list is tried, kept, and put right without sending", async () => {
  const d = at("Office AC");
  assert.deepEqual([d.kind, d.infrared?.use, d.infrared?.versions], ["remote", null, []]);
  await changeAir(7, d.id, { do: "try", version: "GREE:1" }, there);
  assert.deepEqual([since(), at("Office AC").infrared?.use], [["GREE cool 24"], null], "only tried");
  await changeAir(7, d.id, { do: "use", version: "GREE:1" }, there);
  assert.deepEqual([since(), acText(at("Office AC"))], [[], "Cool · 24 °C"]);
  await changeAir(7, d.id, { do: "is", on: false }, there);
  assert.deepEqual([since(), acText(at("Office AC"))], [[], "Off"]);
  await assert.rejects(changeAir(7, d.id, { do: "use", version: "NONE:1" }, there), /no such protocol/);
  await assert.rejects(changeAir(7, at("TV").id, { do: "try", version: "GREE:1" }, there), /isn't an air conditioner/);
});
