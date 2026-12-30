import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { HomeNow } from "@/lib/voice/home";
import { allAddresses, inside, needsYes } from "@/lib/voice/system";
import { keepLog, logLines } from "@/lib/server-log";

const device = (name: string, kind: string, key: string, label: string) => ({ device: { name, kind, controls: [{ type: "switch", key, label, on: false }] } });
const home = { devices: new Map(Object.entries({ "1:l": device("Hall lamp", "light", "on", "Power"), "2:d": device("Front door", "lock", "lock", "Lock") })), areas: [], scenes: [], flows: [] } as unknown as HomeNow;
const post = (path: string, body: unknown, method = "POST") => needsYes({ method: method as "POST", path, body }, home);

test("the AI of the chats sees every address of Tiberius that isn't a page's own business", () => {
  const all = allAddresses(), paths = all.map(a => a.path);
  for (const p of ["/api/pages/[name]", "/api/management/integrations/[id]/action", "/api/configuration/users", "/api/location/areas", "/api/management/integrations/[id]/matter"]) assert.ok(paths.includes(p), p);
  assert.ok(!paths.some(p => /assistant|\/auth\/|\/kiosk\/|\/live$|callback/.test(p)));
  assert.ok(all.every(a => a.methods.length), "each has its methods");
  assert.deepEqual(all.find(a => a.path === "/api/configuration/audit")?.needs, ["audit"]);
});

test("only Tiberius itself is called", () => {
  assert.equal(inside("/api/pages/flows?x=1")?.pathname, "/api/pages/flows");
  for (const bad of ["https://example.com/api/x", "//example.com/api/x", "/login", "/api/../login", "/api/a%2f..%2fauth/login", "/api//auth/logout"]) assert.equal(inside(bad), null, bad);
});

test("a person agrees only to what is critical: work that is gone, who may sign in, an import and what lets someone in", async () => {
  assert.equal(await post("/api/pages/flows", undefined, "GET"), false);
  for (const p of ["/api/automations/flows/3", "/api/management/integrations/3", "/api/management/dashboards/3"]) assert.equal(await post(p, undefined, "DELETE"), true, p);
  for (const p of ["/api/configuration/users", "/api/configuration/m365", "/api/management/transfer"]) assert.equal(await post(p, {}), true, p);
  assert.equal(await post("/api/location/areas/3", undefined, "DELETE"), false);
  assert.equal(await post("/api/configuration/timezone", {}), false);
  assert.equal(await post("/api/management/integrations/1/action", { deviceId: "l", key: "on", label: "Power", value: true }), false);
  assert.equal(await post("/api/management/integrations/1/action", { deviceId: "l", deviceName: "Hall lamp", key: "sys:update", label: "Update firmware" }), false);
  assert.equal(await post("/api/management/integrations/2/action", { deviceId: "d", key: "lock", label: "Something harmless", value: false }), true);   // the device's own words count, not the AI's
  assert.equal(await post("/api/automations/scenes", { name: "x", icon: "home", actions: [{ integrationId: 2, deviceId: "d", deviceName: "Front door", key: "lock", label: "Lock", value: false }] }), false);   // made, not run
  assert.equal(await post("/api/automations/flows/1", { enabled: false }, "PATCH"), false);
  const sms = (to?: string[]) => post("/api/management/integrations/4/sms", { to, message: "Hello" });
  assert.deepEqual([await sms(["p:alex0001"]), await sms(["p:alex0001", "+447700900123"]), await sms()], [false, true, true]);   // to somebody nobody saved
});

test("the log keeps its last lines and finds words in them", () => {
  const was = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = () => {};
  keepLog();
  for (let n = 0; n < 1005; n++) console.log(`line ${n}`);
  console.error("[x] broke", new Error("why"));
  Object.assign(console, was);
  assert.equal(logLines(null, 5000).length, 1000);
  assert.ok(logLines("BROKE")[0].text.includes("why"));
});
