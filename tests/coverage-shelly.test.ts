import { strict as assert } from "node:assert";
import { test } from "node:test";
import { a1Readings, a2Packet, a2Readings, mp1Controls, mp1Meter, mp1Packet } from "@/lib/integrations/broadlink";
import { toDevice } from "@/lib/integrations/shelly";
import { addedDevices, bleEvent, heardRow, namesIn, press, pressedAt, versionIn, virtualsOf, type ShellyAdded } from "@/lib/integrations/shelly-added";
import type { Device } from "@/lib/integrations/types";

const said = (d: Pick<Device, "readings">) => Object.fromEntries(d.readings.map(r => [r.key, `${r.label}: ${r.value}`]));
const status = (parts: Record<string, unknown>, gen = "G2") => ({ ...parts, _dev_info: { id: "aa01", gen, online: true } });
const link = { id: "aa01", name: "Hall", gen: "G2", ip: "192.0.2.10" };

test("a button without a state shows its presses, and parts have the names given to them", () => {
  const s = status({ "input:0": { id: 0, state: null }, "input:1": { id: 1, state: true }, "temperature:100": { id: 100, tC: 61 }, "temperature:101": { id: 101, tC: null }, "voltmeter:100": { id: 100, voltage: 4.2 } });
  const names = namesIn({ "temperature:100": { name: "Boiler" }, "input:1": { name: "Gate" }, sys: { name: "x" } }, false);
  const d = toDevice(link, s, "local", [], { names, version: "1.7.1" });
  assert.deepEqual(said(d), { "input:0:press": "Button 1: Not pressed", "input:1": "Gate: On", "temperature:100": "Boiler temperature: 61 °C", "voltmeter:100:voltage": "Voltmeter voltage: 4.2 V" });
  assert.deepEqual(d.report!.more, [{ label: "Temperature 101 t c", value: "—" }]);
  assert.ok(d.details.some(x => x.label === "Firmware" && x.value === "1.7.1"));
  press("aa01/input:0", "double_push", undefined, () => {});
  assert.equal(said(toDevice(link, s, "local"))["input:0:press"], "Button 1: Pressed twice");
  assert.deepEqual(namesIn({ relays: [{ name: null }, { name: "Pump" }] }, true), { "switch:1": "Pump" });
});

test("the firmware a device has is read from its settings, as the cloud passes them on", () => {
  const of = (fw_id?: string) => versionIn({ sys: { device: { fw_id } } });
  assert.deepEqual([of("20220527-091739/0.10.2-beta4-gecc3a61"), of("20250604-102203/1.6.2-gbc2d3e1"), of("20270101-000000/3.0.0"), of(), versionIn(null)], ["0.10.2-beta4", "1.6.2", "3.0.0", undefined, undefined]);
});

test("a colour light has its switch, brightness, power and energy, and keeps its old readings", () => {
  const d = toDevice(link, status({ "rgbw:0": { id: 0, output: true, brightness: 40, rgb: [1, 2, 3], apower: 12.5, aenergy: { total: 900 } } }), "local");
  assert.deepEqual([d.kind, d.power, d.energy], ["light", 12.5, 900]);
  assert.deepEqual(d.controls.slice(0, 2).map(c => c.key), ["rgbw:0", "rgbw:0:brightness"]);
  assert.ok(["rgbw:0:output", "rgbw:0:apower"].every(k => said(d)[k]));
  assert.deepEqual(d.report!.more, [{ label: "Rgbw 0 rgb", value: "1, 2, 3" }]);
});

test("a Gen1 gas sensor", () => {
  const d = toDevice({ ...link, gen: "G1" }, status({ gas_sensor: { sensor_state: "normal", alarm_state: "mild" }, concentration: { ppm: 1200, is_valid: true } }, "G1"), "local");
  assert.deepEqual(said(d), { gas: "Gas: Detected", gas_leak: "Gas leak: Mild", gas_level: "Gas level: 1200 ppm" });
});

const added: ShellyAdded[] = [
  { key: "blutrv:200", name: "Radiator", addr: "02:00:00:00:00:01" }, { key: "bthomedevice:201", name: "Remote", addr: "02:00:00:00:00:02", model: "SBBT-004CUS" },
  { key: "bthomesensor:202", addr: "02:00:00:00:00:02", what: "temperature", unit: "°C" }, { key: "bthomesensor:203", addr: "02:00:00:00:00:09", what: "humidity", unit: "%" }, { key: "text:204", name: "Note" }, { key: "presencezone:205", name: "Sofa" },
];

test("devices added to a Shelly say everything too", () => {
  const s = { "blutrv:200": { id: 200, target_C: 21, current_C: 19, errors: ["not_calibrated"], paired: true }, "bthomedevice:201": { id: 201, battery: 90, rssi: null, last_updated_ts: 1770000000 }, "bthomesensor:202": { value: null }, "bthomesensor:203": { value: 40 }, "text:204": { value: "" }, "presencezone:205": { value: true } };
  const [valve, remote] = addedDevices(link, { name: "Hall", online: true, via: "local" }, s, added, () => false);
  assert.equal(said(valve).errors, "Problem: Not calibrated");
  assert.deepEqual(valve.report, { more: [{ label: "Paired", value: "Yes" }], missed: [] });
  assert.deepEqual([remote.kind, said(remote).press], ["remote", "Last press: Not pressed"]);
  assert.deepEqual(remote.report!.more.map(r => r.label), ["Rssi", "Temperature", "Last heard"]);
  const own = virtualsOf(s, added, false);
  assert.deepEqual([said(own), own.more], [{ "bthomesensor:203": "Humidity: 40 %" }, [{ label: "Note", value: "—" }]]);
  assert.equal(said(toDevice(link, status(s), "local", added))["presencezone:205:value"], "Sofa: On");
});

test("a Bluetooth press is told once, though two Shellys hear it", () => {
  const from = bleEvent(added, { component: "bthomedevice:201", idx: 2 })!, told: (string | undefined)[] = [], at = `ble:${from.addr}`;
  for (let n = 0; n < 2; n++) press(at, "single_push", from.button, () => told.push(pressedAt(at)));
  press(at, "btn_down", from.button, () => told.push("no"));
  assert.deepEqual(told, ["Button 3 pressed"]);
  assert.equal(bleEvent(added, { component: "switch:0" }), null);
  assert.deepEqual([heardRow("soon"), heardRow(undefined), heardRow("2026-01-31 12:00:00").length], [[], [], 1]);
});

test("Broadlink's power strip and air sensors", () => {
  assert.equal(mp1Packet(2, true).toString("hex"), "0d00a5a55a5ab6c00200030000020200");
  assert.equal(mp1Packet(2, false).toString("hex"), "0d00a5a55a5ab4c00200030000020000");
  const on = Buffer.alloc(16); on[14] = 0b0101;
  assert.deepEqual(mp1Controls(on).map(c => c.type === "switch" && c.on), [true, false, true, false]);
  // 230.5 V, 1.2345 A, 284.55 W, 123.45 kWh: digits, the last first
  const meter = Buffer.alloc(32);
  meter.set(Buffer.from("0523", "hex"), 17); meter.set(Buffer.from("452301", "hex"), 19); meter.set(Buffer.from("558402", "hex"), 22); meter.set(Buffer.from("45230100", "hex"), 25);
  const m = mp1Meter(meter);
  assert.deepEqual([m.power, m.energy, m.readings[0].value, m.readings[1].value], [284.55, 123450, "1.2345 A", "230.5 V"]);
  assert.throws(() => mp1Meter(Buffer.alloc(20)));
  assert.deepEqual(a1Readings(Buffer.from("00000000150328050200010009000000", "hex")).map(r => r.value), ["21.3 °C", "40.5 %", "Normal", "Good", "Level 9"]);
  const air = Buffer.alloc(32); air.writeUInt16BE(12, 0x0f); air.writeUInt16BE(22, 0x13);
  assert.deepEqual(a2Readings(air).map(r => r.value).slice(0, 4), ["22 °C", "0 %", "0 µg/m³", "12 µg/m³"]);
  assert.equal(a2Packet().toString("hex"), "0a00a5a55a5ab9c0010b0000");
});

test("a relay or lamp says that it is one, also in a wall display", () => {
  const parts = (d: Device) => d.controls.flatMap(c => c.type === "switch" && c.part ? [[c.key, c.part]] : []);
  const wall = toDevice({ ...link, code: "SAWD-0A1XX10EU1" }, status({ "switch:0": { id: 0, output: true } }), "local");
  assert.deepEqual([wall.kind, parts(wall)], ["display", [["switch:0", "relay"]]]);
  assert.deepEqual(parts(toDevice(link, status({ "cover:0": { id: 0, current_pos: 5 }, "light:0": { id: 0, output: true } }), "local")), [["light:0", "light"]]);
});
