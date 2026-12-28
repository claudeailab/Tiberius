import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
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
