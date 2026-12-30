import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { db } from "@/lib/db";
import type { LinkData } from "@/lib/integrations/links";
import { listRoborockDevices } from "@/lib/integrations/roborock";
import { updateButton, updateNote } from "@/lib/integrations/firmware";
import { listShellyDevices, toDevice } from "@/lib/integrations/shelly";
import type { Integration } from "@/lib/integrations/store";
import { listTuyaDevices } from "@/lib/integrations/tuya";
import type { Device } from "@/lib/integrations/types";

// Made-up accounts whose device is renamed in the maker's app: the integration's Check reads the new name at once, any other
// reading leaves it to the list that is read now and then
const account = { name: "", channel: "", down: false, silent: false }, asked: string[] = [];
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
const status = () => ({ id: "aa0000000003", mac: "AA0000000003", "switch:0": { id: 0, output: true, apower: 5 }, "switch:1": { id: 1, output: false }, sys: { mac: "AA0000000003", available_updates: { stable: { version: "2.2.2" } } } });
const real = globalThis.fetch;
const integration = (id: number, config: unknown) => ({ id, name: "Account", config, status: "connected" }) as unknown as Integration;
const links = () => (globalThis as { __tiberiusLinks?: Map<number, LinkData> }).__tiberiusLinks ??= new Map();
const names = (list: Device[]) => list.map(d => d.name);

before(() => {
  const none: unknown = new Proxy(() => none, { get: (_, key) => key === "then" ? (done: (rows: unknown[]) => void) => done([]) : none });
  Object.assign(db, { select: none, insert: none, update: none });
  globalThis.fetch = (async (to: string | URL, init?: RequestInit) => {
    const { hostname, pathname } = new URL(String(to));
    asked.push(pathname);
    if (hostname === "192.0.2.3") {
      if (account.silent) throw new Error("no answer");
      if (pathname === "/rpc/Shelly.GetStatus") return json(status());
      const { method } = JSON.parse(String(init?.body)) as { method: string };
      return json({ id: 1, result: method === "Shelly.GetConfig" ? { "switch:0": { name: account.channel } } : method === "Shelly.GetComponents" ? { components: [], total: 0 } : { ver: "1.7.1" } });
    }
    if (account.down) throw new Error("no way out");
    if (pathname === "/device/all_status") return json({ isok: true, data: { devices_status: { a: { ...status(), wifi: { sta_ip: "192.0.2.3" }, _dev_info: { id: "aa0000000003", gen: "G2", code: "X", online: true } } } } });
    if (pathname === "/interface/device/list") return json({ isok: true, data: { devices: { a: { id: "aa0000000003", name: account.name } } } });
    if (pathname === "/v1.0/token") return json({ success: true, result: { access_token: "t", expire_time: 7200 } });
    if (pathname === "/v1.0/iot-01/associated-users/devices") return json({ success: true, result: { devices: [{ id: "t1", name: account.name, online: true, category: "cz", status: [{ code: "switch", value: true }] }], has_more: false } });
    if (pathname === "/api/v1/getHomeDetail") return json({ code: 200, data: { rrHomeId: 1 } });
    if (pathname.endsWith("/user/homes/1")) return json({ success: true, result: { devices: [{ duid: "r1", name: account.name, pv: "A01", online: true }], products: [], rooms: [] } });
    return json({ success: true, result: [] });
  }) as typeof fetch;
});
after(() => { globalThis.fetch = real; });

const accounts = [
  { of: "Shelly", list: listShellyDevices, i: integration(71, { provider: "shelly", method: "key", host: "cloud.example.com", authKey: "k" }) },
  { of: "Tuya", list: listTuyaDevices, i: integration(72, { provider: "tuya", method: "api", region: "eu", accessId: "a", accessSecret: "s" }) },
  { of: "Roborock", list: listRoborockDevices, i: integration(73, { provider: "roborock", email: "alex@example.com", baseUrl: "https://cloud.example.com", user: { token: "t", rriot: { u: "u", s: "s", h: "h", k: "k", r: { a: "https://home.example.com" } } } }) },
];
for (const { of, list, i } of accounts) test(`${of}: Check reads the names again`, async () => {
  Object.assign(account, { name: "Wall Display", channel: "Lamp", down: false });
  assert.deepEqual(names(await list(i)), ["Wall Display"]);
  account.name = "Living Room Display";
  account.channel = "Ceiling";
  // Read through the cloud, a Tuya device brings its name along; one on the local network has the list's
  if (of === "Tuya") { await list(i); assert.equal(links().get(i.id)!.tuya![0].name, "Wall Display"); }
  else assert.deepEqual(names(await list(i)), ["Wall Display"]);
  const [device] = await list(i, true);
  assert.equal(device.name, "Living Room Display");
  if (of === "Tuya") assert.equal(links().get(i.id)!.tuya![0].name, "Living Room Display");
  if (of === "Shelly") assert.ok(device.controls.some(c => c.label === "Ceiling"), "the name of its channel");
  assert.deepEqual(names(await list(i)), ["Living Room Display"]);
});

test("Shelly: a Check without the cloud still reads what is on the local network", async () => {
  account.down = true;
  asked.length = 0;
  const [device] = await listShellyDevices(accounts[0].i, true);
  assert.deepEqual([device.name, device.via, device.online], ["Living Room Display", "local", true]);
  assert.ok(asked.includes("/interface/device/list") || asked.includes("/device/all_status"));
});

test("Shelly: an answer missed once doesn't take its Update button away", async () => {
  Object.assign(account, { down: false, silent: true });
  const [device] = await listShellyDevices(accounts[0].i);
  assert.equal(device.via, "cloud");
  assert.equal(updateButton(device)?.key, "sys:update");
  assert.equal(updateNote(device), undefined);
});

test("Shelly: one never reached on the local network says who can update it", () => {
  const far = toDevice({ id: "bb0000000004", name: "Garage", gen: "G2" }, { ...status(), _dev_info: { id: "bb0000000004", gen: "G2", code: "X", online: true } }, "cloud");
  assert.equal(updateButton(far), undefined);
  assert.match(updateNote(far)!, /Shelly app/);
});
