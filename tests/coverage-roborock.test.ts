import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_DATETIME } from "@/lib/datetime";
import { cloudSaid, recordOf, roborockDevice, roomsIn, type RoborockLink } from "@/lib/integrations/roborock";

const link: RoborockLink = { duid: "v1", name: "Vacuum", pv: "1.0", key: "k" };
const read = (values: unknown[], seldom: Record<string, unknown> = {}, more: Partial<RoborockLink> = {}) => {
  const d = roborockDevice({ ...link, ...more }, values as never, "local", "192.0.2.9", { seldom, rooms: { 77: "Kitchen" }, prefs: DEFAULT_DATETIME });
  return { ...d, said: d.readings.map(r => `${r.label}: ${r.value}`), rest: d.report!.more.map(r => `${r.label}: ${r.value}`) };
};
const status = [{ state: 8, battery: 100, dock_type: 3, dust_collection_status: 0, wash_phase: 2 }];

test("the last cleaning's times, those before it, and what only decides on a button", () => {
  const d = read([status, new Error("get_consumable: no answer"), [3600, 2_000_000, 3, [1_766_900_000, 1_766_800_000]], undefined, undefined, undefined, [[1_766_900_000, 1_766_900_600, 600, 5_000_000, 0, 1]]]);
  assert.ok(["Last cleaning started: 28/12/2025 05:33", "Last cleaning ended: 28/12/2025 05:43", "Last cleaning: 10 min · 5 m²", "Cleanings: 3"].every(x => d.said.includes(x)), d.said.join());
  assert.deepEqual(d.rest, ["Dock type: 3", "Dust collection status: 0", "Wash phase: 2", "Last cleaning rest: 0, 1", "Earlier cleanings: 27/12/2025 01:46"]);
  assert.deepEqual(d.report!.missed, [{ what: "Consumables", why: "get_consumable: no answer" }]);
});

test("a cleaning in parts is one", () => {
  assert.deepEqual(recordOf([{ begin: 1, end: 2, duration: 1, area: 5 }, { begin: 3, end: 6, duration: 3, area: 6 }]), { begin: 1, end: 6, duration: 4, area: 11 });
});

test("rooms, routines and settings, only what the model answers", () => {
  const d = read([status, { strainer_work_times: 10 }], {
    get_room_mapping: [[16, "77", 1], [17, "78", 2]], get_dust_collection_mode: { mode: 2 }, get_wash_towel_mode: new Error("get_wash_towel_mode: not supported by this model"), get_led_status: [1],
    get_valley_electricity_timer: { start_hour: 23, start_minute: 0, end_hour: 7, end_minute: 30, enabled: 1 }, get_network_info: { mac: "02:00:00:00:00:01", ssid: "invented", rssi: -50 }, get_flow_led_status: new Error("get_flow_led_status: no answer"),
  }, { routines: [{ id: 5, name: "After dinner" }] });
  const labels = d.controls.map(c => c.label);
  assert.ok(["Clean Kitchen", "After dinner", "Emptying", "Status light", "Charge off-peak only", "Reset dock filter"].every(x => labels.includes(x)), labels.join());
  assert.ok(!labels.includes("Mop washing") && labels.filter(x => x.startsWith("Clean ")).length === 1);
  assert.ok(d.said.includes("Off-peak hours: 23:00 to 07:30") && d.said.includes("Wi-Fi signal: -50 dBm"));
  assert.deepEqual(d.report!.missed.map(m => m.what), ["Status light"]);
  assert.ok(!JSON.stringify(d).includes("invented"));
});

test("a model with another protocol shows what the cloud knows", () => {
  const said = cloudSaid({ 121: 8, 122: 90, 120: 0, 136: 1, 101: { 25: 1 }, 10001: "{\"f\":1}" }, [{ id: 136, code: "clean_times" }]);
  assert.deepEqual(said, { error_code: "0", state: "8", battery: "90", clean_times: "1" });
  const of = (more: Partial<RoborockLink>) => roborockDevice({ ...link, said, ...more }, null, null, undefined, { seldom: {}, rooms: {}, prefs: DEFAULT_DATETIME });
  const d = of({ pv: "B01", online: true });
  assert.deepEqual([d.online, d.controls.length, d.readings.map(r => `${r.label}: ${r.value}`)], [true, 0, ["State: Charging", "Battery: 90 %", "Error: None"]]);
  assert.deepEqual(d.report!.more, [{ label: "Cloud clean times", value: "1" }]);
  assert.deepEqual([of({ online: true }).online, of({ online: true }).report!.more.length], [false, 4]);
});

test("rooms by their number on the map", () => {
  assert.deepEqual([...roomsIn([16, "77"], { 77: "Kitchen" })], [[16, "Kitchen"]]);
  assert.deepEqual([...roomsIn("unknown_method", {})], []);
});
