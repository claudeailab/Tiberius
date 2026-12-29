import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import vm from "node:vm";
import { addressesIn, advertsIn, hearSensor, heardDirectly, listenOn, readBthome, scriptFor, withHeard } from "@/lib/integrations/shelly-bluetooth";

// A door sensor's advertisement: flags, then BTHome with its packet number, battery, light and window
const door = (packet: number, open: boolean, info = 0x44) => Buffer.from([2, 1, 6, 14, 0x16, 0xd2, 0xfc, info, 0x00, packet, 0x01, 98, 0x05, 0x10, 0x27, 0x00, 0x2d, Number(open)]);
const ADDR = "02:00:00:00:00:0a", link = { id: "02000000000a", name: "Front door", gen: "GBLE", code: "SBDW-002C" };

test("what a BLU sensor says is read as the cloud's status has it", () => {
  assert.deepEqual(readBthome(door(7, true)), { packet: 7, presses: [], values: { "devicepower:0": { battery: { percent: 98 } }, "illuminance:0": { lux: 100 }, "window:0": { open: true } } });
  assert.equal(readBthome(door(7, true, 0x45)), null);   // encrypted: only the cloud can read it
  assert.equal(readBthome(Buffer.from([2, 1, 6])), null);
  const remote = Buffer.from([14, 0x16, 0xd2, 0xfc, 0x44, 0x00, 9, 0x3a, 0, 0x3a, 2, 0x45, 0x11, 0x01, 0x2e]);
  assert.deepEqual(readBthome(remote), { packet: 9, presses: [["double_push", 1]], values: { "temperature:0": { tC: 27.3 } } });   // cut off after that
});

test("both scripts are understood, Tiberius's and Home Assistant's", () => {
  const b64 = door(1, false).toString("base64"), want = [{ addr: "02000000000a", advert: door(1, false) }];
  assert.deepEqual(advertsIn({ event: "tiberius.ble", data: [ADDR, -60, b64] }), want);
  assert.deepEqual(advertsIn({ event: "ble.scan_result", data: [2, [[ADDR, -60, b64, ""]]] }), want);
  assert.deepEqual(advertsIn({ event: "ble.scan_result", data: [1, ADDR, -60, b64, ""] }), want);
  assert.deepEqual([advertsIn({ event: "ble.scan_result", data: 5 }), advertsIn({ event: "tiberius.ble", data: ["x"] }), advertsIn({ event: "single_push" })], [[], [], []]);
});

test("a door is told once, and the cloud's late news doesn't take it back", () => {
  const cloud = { "window:0": { id: 0, open: false }, sys: {} }, at = 1_000_000;
  assert.deepEqual(addressesIn(link), ["02000000000a"]);
  assert.ok(hearSensor(link.id, "Hall light", door(250, true), at));
  assert.equal(hearSensor(link.id, "Kitchen light", door(250, true), at + 40), null);   // another Shelly heard the same
  assert.equal(hearSensor(link.id, "Kitchen light", door(249, false), at + 50), null);  // an older one, late
  assert.deepEqual(withHeard(link.id, cloud, at + 9000), { "window:0": { id: 0, open: true }, sys: {} });   // nothing the cloud doesn't have
  assert.equal(heardDirectly(link.id), "Hall light");
  assert.ok(hearSensor(link.id, "Hall light", door(3, false), at + 9500));   // the numbers start again after 255
  assert.equal(withHeard(link.id, { "window:0": { open: true } }, at + 11_000)["window:0"].open, false);
  assert.equal(withHeard(link.id, { "window:0": { open: true } }, at + 60_000)["window:0"].open, true);
  assert.ok(hearSensor(link.id, "Hall light", door(2, true), at + 60_000));   // a new battery: it counts from the start
});

// A pretend Shelly with its scripts
interface Script { id: number; name: string; code: string; running: boolean; enable: boolean }
async function shelly(o: { scripts?: Script[]; room?: number; ble?: boolean }, run: (ip: string, scripts: Script[], calls: string[]) => Promise<void>) {
  const scripts = o.scripts ?? [], calls: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", d => body += d).on("end", () => {
      const { method, params: p } = JSON.parse(body), s = scripts.find(x => x.id === p.id);
      calls.push(method);
      const done = (result: unknown) => res.end(JSON.stringify({ id: 1, result })), fail = (message: string) => { res.statusCode = 500; res.end(JSON.stringify({ error: { message } })); };
      if (method === "Script.List") return done({ scripts: scripts.map(({ id, name, running, enable }) => ({ id, name, running, enable })) });
      if (method === "BLE.GetConfig") return done({ enable: o.ble ?? true });
      if (method === "Script.Create") { scripts.push({ id: 9, name: p.name, code: "", running: false, enable: false }); return done({ id: 9 }); }
      if (!s) return fail("no such script");
      if (method === "Script.GetCode") { const data = s.code.slice(p.offset, p.offset + 500); return done({ data, left: s.code.length - p.offset - data.length }); }
      if (method === "Script.PutCode") { if (s.running) return fail("running"); if (p.code.length > 1024) return fail("too long"); s.code = p.append ? s.code + p.code : p.code; return done({ len: s.code.length }); }
      if (method === "Script.SetConfig") { s.enable = p.config.enable; return done({}); }
      if (method === "Script.Start") { if (scripts.filter(x => x.running).length >= (o.room ?? 3)) return fail("too many"); s.running = true; return done({}); }
      if (method === "Script.Stop") { s.running = false; return done({}); }
      if (method === "Script.Delete") { scripts.splice(scripts.indexOf(s), 1); return done({}); }
      if (method === "Script.Eval") return done({ result: "undefined" });
      fail("unknown");
    });
  }).listen(0, "127.0.0.1");
  await new Promise(r => server.once("listening", r));
  try { await run(`127.0.0.1:${(server.address() as AddressInfo).port}`, scripts, calls); } finally { server.close(); }
}
const own = (id: number, name = `Mine ${id}`): Script => ({ id, name, code: "x", running: true, enable: true });

test("each Shelly gets the script once, a changed list of sensors changes it, and it goes again", () => shelly({}, async (ip, scripts, calls) => {
  await listenOn(ip, ["02000000000a"]);
  assert.deepEqual(scripts, [{ id: 9, name: "Tiberius Bluetooth", code: scriptFor(["02000000000a"]), running: true, enable: true }]);
  calls.length = 0;
  await listenOn(ip, ["02000000000a"]);
  assert.ok(!calls.includes("Script.PutCode") && calls.includes("Script.Eval"));
  await listenOn(ip, ["02000000000a", "02000000000b"]);
  assert.ok(scripts[0].running && scripts[0].code.includes("02:00:00:00:00:0b"));
  await listenOn(ip, []);
  assert.deepEqual(scripts, []);
}));

test("nothing is left on a Shelly that has no room, and Home Assistant's own script is enough", async () => {
  await shelly({ scripts: [own(1), own(2), own(3)] }, async (ip, scripts) => { await listenOn(ip, ["02000000000a"]); assert.deepEqual(scripts.map(s => s.id), [1, 2, 3]); });
  await shelly({ scripts: [own(1, "aioshelly_ble_integration")] }, async (ip, scripts) => { await listenOn(ip, ["02000000000a"]); assert.equal(scripts.length, 1); });
  await shelly({ ble: false }, async (ip, scripts) => { await listenOn(ip, ["02000000000a"]); assert.equal(scripts.length, 0); });
});

test("the script tells what its sensors say, once, and starts listening again when it was stopped", () => {
  for (const wall of [false, true]) {
    const told: unknown[] = []; let on = false, hears: ((ev: number, res: unknown) => void) | undefined, tick = () => {};
    const start = () => { on = true; }, subscribe = (f: typeof hears) => { hears = f; };
    const Scanner = { SCAN_RESULT: 2, isRunning: () => on, ...(wall ? { start, subscribe } : { Start: start, Subscribe: subscribe }) };
    vm.runInNewContext(scriptFor(["02000000000a"]), { BLE: { Scanner }, Shelly: { emitEvent: (...x: unknown[]) => told.push(JSON.parse(JSON.stringify(x))) }, Timer: { set: (_: number, __: boolean, f: () => void) => { tick = f; } }, btoa: (s: string) => `<${s}>` });
    for (const [addr, advData] of [[ADDR, "a"], [ADDR, "a"], ["02:00:00:00:00:0f", "z"], [ADDR, "b"]]) hears!(2, { addr, rssi: -50, advData });
    assert.deepEqual(told, [["tiberius.ble", [ADDR, -50, "<a>"]], ["tiberius.ble", [ADDR, -50, "<b>"]]]);
    on = false; hears = undefined; tick();
    assert.ok(on && hears);
  }
});
