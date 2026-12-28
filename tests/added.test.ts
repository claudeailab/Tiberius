import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { acControls, acNow, acOf, acText, codeFor, stateIn, withAc, type AcCode } from "@/lib/integrations/ac";
import type { LinkData } from "@/lib/integrations/links";
import { addedAction, addedDevices, componentsOf, virtualsOf } from "@/lib/integrations/shelly-added";
import { pressRemote, readHub, withRemote, type TuyaCall } from "@/lib/integrations/tuya-remotes";
import type { Device } from "@/lib/integrations/types";

// A Shelly that people added things to, two components a page
const code = (id: number, name: string, fn: string | null, of: number) => ({ key: `ircode:${id}`, status: { id, uid: `code-${id}` }, config: { id, name, function: fn, device_id: of, timings: [9000, -4500] } });
const parts = [
  { key: "irdevice:200", status: { id: 200, uid: "remote-1", last_emitted: [{ id: 201 }] }, config: { id: 200, name: "Hall AC", type: "ac" } },
  code(201, "cool_22", "cool_22", 200), code(202, "power", "power_on", 200), code(203, "power", "power_off", 200),
  { key: "boolean:200", status: { value: true }, config: { id: 200, name: "Guests" } },
  { key: "boolean:201", status: { value: false }, config: { id: 201, name: "Busy", meta: { ui: { view: "label", titles: ["Free", "Busy"] } } } },
  { key: "bthomedevice:200", status: { id: 200, battery: 80 }, config: { id: 200, name: "Back door", addr: "3C:2E:F5:00:00:01" }, attrs: { model_idname: "SBDW-002C" } },
  { key: "bthomesensor:200", status: { value: true }, config: { id: 200, obj_id: 45, addr: "3c:2e:f5:00:00:01" } },
];
const calls: { method: string; params: Record<string, unknown> }[] = [];
const shelly = createServer((req, res) => {
  let body = "";
  req.on("data", d => { body += d; });
  req.on("end", () => {
    const { method, params } = JSON.parse(body) as { method: string; params: { offset: number } }, from = params.offset;
    if (!method.startsWith("Shelly.")) calls.push({ method, params });
    const result = method === "Shelly.GetComponents" ? { components: parts.slice(from, from + 2), offset: from, total: parts.length } : method === "BTHome.GetObjectInfos" ? { objects: [{ obj_id: 45, obj_name: "window" }] } : null;
    res.end(JSON.stringify({ id: 1, result }));
  });
});
after(() => { shelly.close(); });
const status = Object.fromEntries(parts.map(p => [p.key, p.status]));

test("what was added to a Shelly: remotes with their buttons, Bluetooth devices and named controls", async () => {
  await new Promise<void>(r => shelly.listen(0, "127.0.0.1", r));
  const link = { id: "aa01", name: "IR controller", gen: "G2", ip: `127.0.0.1:${(shelly.address() as AddressInfo).port}` };
  const added = await componentsOf(link.ip);
  assert.ok(!JSON.stringify(added).includes("9000"), "signals aren't kept");
  const [remote, door, ...none] = addedDevices(link, { name: link.name, online: true, via: "local" }, status, added, () => false);
  assert.equal(none.length, 0);
  assert.deepEqual([remote.id, remote.name, remote.model, remote.kind, remote.through?.id], ["aa01-remote-1", "Hall AC", "Air conditioner remote", "remote", "aa01"]);
  assert.deepEqual(remote.controls.map(c => c.label), ["Power on", "Power off", "Cool 22"]);
  assert.equal(remote.readings[0].value, "Cool 22");
  assert.deepEqual(door.readings.map(r => `${r.label} ${r.value}`), ["Window Open", "Battery 80 %"]);
  assert.equal(addedDevices(link, { name: link.name, online: true, via: "local" }, status, added, () => true).length, 1, "a Bluetooth device that is there already isn't added again");
  assert.deepEqual(addedDevices(link, { name: link.name, online: true, via: "cloud" }, status, added, () => true).map(d => d.online), [false]);
  const own = virtualsOf(status, added, true);
  assert.deepEqual(own.controls.map(c => [c.key, c.label]), [["set:boolean:200", "Guests"]]);
  assert.deepEqual(own.readings.map(r => r.value), ["Free"]);

  ((globalThis as { __tiberiusLinks?: Map<number, LinkData> }).__tiberiusLinks ??= new Map()).set(1, { shelly: [link], shellyAdded: { aa01: added } });
  const there = async () => true;
  await addedAction(1, remote.id, remote.controls[2].key, undefined, there);
  await addedAction(1, "aa01", "set:boolean:200", false, there);
  assert.deepEqual(calls.filter(c => !c.method.startsWith("BTHome")), [{ method: "IRCode.Emit", params: { id: 201 } }, { method: "Boolean.Set", params: { id: 200, value: false } }]);
  await assert.rejects(addedAction(1, "aa01", "set:boolean:201", true, there), /isn't there/);
  await assert.rejects(addedAction(1, remote.id, remote.controls[0].key, undefined, async () => false), /doesn't answer/);
});

test("the remotes of a Tuya infrared hub", async () => {
  const sent: unknown[] = [];
  const call = (async (method: string, path: string, body?: unknown) => {
    if (method === "POST") { sent.push([path, body]); return true; }
    if (path.endsWith("/remotes")) return [{ remote_id: "r1", remote_name: "TV", category_id: 2 }, { remote_id: "r2", remote_name: "AC", category_id: 5 }];
    return path.includes("/r1/") ? { key_list: [{ key: "power", key_id: 1, key_name: "电源" }, { key: "volume_add", key_id: 3, key_name: "Volume+" }] }
      : { key_list: [], key_range: [{ mode: 0, temp_list: [16, 30].map(temp => ({ temp, fan_list: [{ fan: 0 }, { fan: 1 }] })) }] };
  }) as TuyaCall;
  const hub = await readHub(call, "h1"), [tv, ac] = hub.remotes, blank = { controls: [], readings: [], details: [] } as unknown as Device;
  const shown = withRemote({ ...blank, id: "r1" }, tv, { id: "h1", name: "Hub" });
  assert.deepEqual(shown.controls.map(c => c.label), ["Power", "Volume+"]);
  assert.deepEqual(withRemote(shown, tv, { id: "h1", name: "Hub" }).controls, shown.controls, "made twice is the same");
  assert.deepEqual(withRemote(blank, ac, { id: "h1", name: "Hub" }, { power: "1", temp: "22" }).controls.map(c => c.key), ["ac:power", "ac:temp", "ac:mode", "ac:wind"]);
  await pressRemote(call, "h1", tv, "ir:power", undefined);
  assert.deepEqual(await pressRemote(call, "h1", ac, "ac:temp", 22), { temp: "22" });
  assert.deepEqual(sent, [["/v2.0/infrareds/h1/remotes/r1/raw/command", { category_id: 2, key: "power", key_id: 1 }], ["/v2.0/infrareds/h1/air-conditioners/r2/command", { code: "temp", value: 22 }]]);
  await assert.rejects(pressRemote(call, "h1", ac, "ac:temp", 40), /Unsupported/);
  const refused = await readHub((async () => { throw new Error("No permissions. Your subscription to cloud development plan has expired"); }) as TuyaCall, "h1", hub);
  assert.equal(refused.remotes.length, 2, "what was known stays");
  assert.match(refused.problem!, /IR Control Hub Open Service/);
});

test("an air conditioner's codes become its mode, temperature and fan", () => {
  assert.deepEqual(stateIn("Cool 18°, fan auto"), { mode: "cool", temp: 18, wind: "auto" });
  assert.deepEqual(stateIn("heat_21_high"), { mode: "heat", temp: 21, wind: "high" });
  assert.deepEqual(stateIn("cool_22"), { mode: "cool", temp: 22 });
  assert.deepEqual(stateIn("Fan only, fan low"), { mode: "fan", wind: "low" });
  assert.deepEqual(stateIn("Auto 24°C, fan medium, swing on"), { mode: "auto", temp: 24, wind: "medium", swing: "on" });
  for (const x of ["Script smart", "Fan speed", "temp_up", "Fan", "power_on", "Cool mode boost"]) assert.equal(stateIn(x), null, x);
  const names = ["Script smart", "Script power", "Off", ...["auto", "low", "high"].flatMap(f => [18, 20, 22, 24].map(t => `Cool ${t}°, fan ${f}`)), "Heat 21°, fan auto", "Heat 24°, fan auto", "Dry, fan auto"];
  const codes = names.map((name, id): AcCode => ({ id, key: `ir:${id}`, name, label: name })), id = (n: string) => names.indexOf(n), ac = acOf(codes)!;
  assert.equal(acOf(codes.slice(0, 5)), null, "two states are two buttons");
  const never = acControls(ac, acNow(ac, []));
  assert.deepEqual(never.controls.map(c => `${c.key}|${c.label}`), ["ac:power|Power", "ac:temp|Target temperature", "ac:mode|Mode", "ac:wind|Fan speed", "ir:0|Smart", "ir:1|Power mode"]);
  assert.deepEqual(never.ac.modes, { cool: { temps: [18, 20, 22, 24], winds: ["auto", "low", "high"] }, heat: { temps: [21, 24], winds: ["auto"] }, dry: { temps: [], winds: ["auto"] } });
  // What was sent last, the newest first: off, after 22 with a low fan
  const off = acNow(ac, [id("Off"), id("Script smart"), id("Cool 22°, fan low"), id("Heat 24°, fan auto")]);
  assert.deepEqual(off, { on: false, mode: "cool", temp: 22, wind: "low" });
  const sends = (key: string, value: unknown, now: ReturnType<typeof acNow> = off) => { const x = codeFor(ac, now, key, value); return x && names[x.code.id]; };
  assert.equal(sends("ac:power", true), "Cool 22°, fan low", "on as it was");
  assert.equal(sends("ac:power", false), "Off");
  assert.equal(sends("ac:temp", 24), "Cool 24°, fan low");
  assert.equal(sends("ac:temp", 23), "Cool 22°, fan low", "the nearest there is");
  assert.equal(sends("ac:wind", "high"), "Cool 22°, fan high");
  assert.equal(sends("ac:mode", "heat"), "Heat 21°, fan auto");
  assert.equal(sends("ac:mode", "dry"), "Dry, fan auto");
  assert.equal(sends("ac:mode", "auto"), null);
  assert.equal(sends("ac:power", true, acNow(ac, [])), "Cool 24°, fan auto", "never sent anything");
  const d = { id: "x", name: "AC", kind: "ac", online: true, readings: [], details: [], ...acControls(ac, off) } as unknown as Device;
  assert.equal(acText(d), "Off");
  assert.equal(acText(withAc(d, "ac:temp", 24)), "Cool · 24 °C", "setting it turns it on");
  assert.equal(acText(withAc(d, "ac:mode", "heat")), "Heat · 21 °C");
});
