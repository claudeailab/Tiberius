import assert from "node:assert/strict";
import { test } from "node:test";
import { mqttDevice, type Entity } from "@/lib/integrations/mqtt-entities";
import { valueOf } from "@/lib/integrations/mqtt-template";

const device = { identifiers: ["x1"], name: "Box" };
const read = (list: [string, Record<string, unknown>][], topics: Record<string, string>, ago = 0) => {
  const entities: Entity[] = list.map(([component, config], n) => ({ uid: `u${n}`, component, config: { device, ...config } }));
  const { device: d, sends } = mqttDevice("x", entities, { get: t => topics[t] === undefined ? undefined : { text: topics[t], at: Date.now() - ago, retained: false }, sent: () => undefined });
  return { ...d, sends, said: d.readings.map(r => `${r.label}: ${r.value}`), more: d.report!.more, missed: d.report!.missed };
};

test("fields of a message no one reads are listed, but never a secret", () => {
  const d = read([["sensor", { name: "Temperature", state_topic: "a", value_template: "{{ value_json.temperature | round(1) }}", unit_of_measurement: "°C" }], ["sensor", { name: "Red", state_topic: "a", value_template: "{% if value_json is defined %}{{ value_json['color'].get('r') }}{% endif %}" }]],
    { a: JSON.stringify({ temperature: 21.04, color: { r: 5, g: 6 }, last_seen: "now", voltage: 3000, network_key: [1, 2], password: "invented" }) });
  assert.deepEqual(d.said, ["Red: 5", "Temperature: 21 °C"].sort((a, b) => b.localeCompare(a)));
  assert.deepEqual(d.more, [{ label: "Last seen", value: "now" }, { label: "Voltage", value: "3000" }]);
});

test("attributes and topics without a control are listed", () => {
  const d = read([["sensor", { name: "Job", state_topic: "a", json_attributes_topic: "b" }], ["fan", { name: "Fan", command_topic: "c", color_mode_state_topic: "d" }]], { a: "busy", b: JSON.stringify({ steps: 4 }), d: "warm" });
  assert.deepEqual(d.more, [{ label: "Job steps", value: "4" }, { label: "Fan color mode", value: "warm" }]);
});

test("what has no value says why", () => {
  const sensor = { state_topic: "a" };
  const d = read([["sensor", { ...sensor, name: "Quiet", state_topic: "z" }], ["sensor", { ...sensor, name: "Broken", value_template: "{{ value | nonsense }}" }], ["sensor", { ...sensor, name: "Old", expire_after: 5 }], ["camera", { name: "Porch", topic: "p" }]], { a: "5" }, 60_000);
  assert.deepEqual(d.missed.map(m => m.what), ["Quiet", "Broken", "Old", "Porch"]);
  assert.match(d.missed[1].why, /template/);
  assert.match(d.missed[2].why, /for a while/);
  assert.match(d.missed[3].why, /pictures/);
});

test("dates, a fan's direction, a climate that is only read, an update", () => {
  const d = read([
    ["date", { name: "Filter day", state_topic: "day" }], ["sensor", { name: "Next", device_class: "timestamp", state_topic: "at" }],
    ["fan", { name: "Fan", command_topic: "c", direction_command_topic: "dc", direction_state_topic: "d" }], ["climate", { mode_state_topic: "m", temperature_state_topic: "t" }],
    ["update", { name: "Firmware", state_topic: "u" }],
  ], { day: "2026-02-01", at: "2026-02-01T10:00:00+02:00", d: "reverse", m: "heat", t: "21", u: JSON.stringify({ installed_version: "1", latest_version: "2", update_percentage: 30 }) });
  assert.deepEqual(d.said, ["Filter day: 01/02/2026", "Next: 01/02/2026 08:00", "Set to: 21 °C", "Mode: Heat", "Firmware: Updating…", "Firmware version: 1"]);
  assert.equal((d.controls.find(c => c.label === "Direction") as { value: string }).value, "reverse");
  assert.equal(d.readings.find(r => r.label === "Firmware")?.progress, 30);
});

test("times and defaults in templates", () => {
  const p = JSON.stringify({ t: 1_766_900_000 });
  assert.equal(valueOf("{{ value_json.t | timestamp_custom('%d.%m.%Y %H:%M') }}", p), "28.12.2025 05:33");
  assert.equal(valueOf("{{ value_json.t | as_datetime | as_timestamp | int }}", p), "1766900000");
  assert.equal(valueOf("{{ value_json.no | float(default=3) }}", p), "3");
  assert.equal(valueOf("{{ value_json.t | int }}", p), "1766900000");
});

test("a lamp or an outlet in a device is a part of it, a switch only by its name, a setting never", () => {
  const d = read([["cover", { name: "Gate", command_topic: "c" }], ["light", { name: "Lamp", command_topic: "l" }], ["switch", { name: "Relay 1", command_topic: "r" }], ["switch", { name: "Buzzer", command_topic: "b" }], ["switch", { name: "Relay delay", command_topic: "e", entity_category: "config" }]], {});
  assert.deepEqual([d.kind, d.controls.flatMap(c => c.type === "switch" && c.part ? [[c.label, c.part]] : [])], ["cover", [["Lamp", "light"], ["Relay 1", "relay"]]]);
});
