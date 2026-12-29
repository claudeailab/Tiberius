import { strict as assert } from "node:assert";
import { test } from "node:test";
import { applySpec, measuredBy, renamed, reportOf, toDevice, withShadow } from "@/lib/integrations/tuya";
import { isOn, powerSwitchesOf } from "@/lib/integrations/state";
import { withRemote } from "@/lib/integrations/tuya-remotes";

const device = (id: string, values: Record<string, unknown>, category = "zndb") => toDevice({ id, name: "Meter", online: true, category, status: Object.entries(values).map(([code, value]) => ({ code, value })) }, "cloud");
const number = (code: string, unit: string, scale = 2) => ({ code, type: "Integer", values: JSON.stringify({ unit, scale }) });

test("a meter's totals are the device's power and energy, whatever their unit is written like", () => {
  const spec = { status: [number("add_ele", "kW·h"), number("forward_energy_total", "kW.h"), number("power_total", "kW", 3), number("cur_power", "W", 1)] };
  const of = (values: Record<string, unknown>) => { const d = applySpec(device("m1", values), spec); return [d.power, d.energy]; };
  assert.deepEqual(of({ add_ele: 150, cur_power: 605 }), [60.5, 1500]);
  assert.deepEqual(of({ forward_energy_total: 250, power_total: 1200 }), [1200, 2500]);
  const phase = (watts: number) => { const b = Buffer.alloc(8); b.writeUInt16BE(2301, 0); b.writeUIntBE(watts, 5, 3); return b.toString("base64"); };
  assert.deepEqual(of({ phase_a: phase(100), phase_b: phase(250) }), [350, undefined]);
});

test("what no control or reading shows is in the report, but never a login", () => {
  const cover = device("c1", { control: "stop", percent_control: 100, work_state: "opening", wifi_password: "", stream_token: { a: "hidden" } }, "cl");
  assert.deepEqual(reportOf(cover).more.map(r => r.value), ["opening", "—"]);
  assert.ok(!JSON.stringify(reportOf(cover)).includes("hidden"));
  const ac = { id: "r1", name: "AC", keys: [], at: 0, ac: { modes: [{ value: "0", label: "Cool" }], winds: [], min: 16, max: 30 } };
  const remote = withRemote(device("r1", { switch: true, temp: 22, fan: "low" }, "infrared_ac"), ac, { id: "h1", name: "Hub" });
  assert.deepEqual(reportOf(remote).more.map(r => r.value), ["true", "22", "low"]);
});

test("values only the device's own list has become scaled readings, under the names given in the app", () => {
  const listed = { switch_1: true, switch_2: false }, d = device("s1", listed, "kg");
  const full = applySpec(withShadow(d, [{ code: "switch_1", value: true }, { code: "probe", value: 235 }, { code: "timers", value: "{}" }, { code: "control_x", value: 1 }], listed), { status: [number("probe", "°C", 1)] });
  assert.deepEqual(full.readings.map(r => [r.key, r.value]), [["probe", "23.5 °C"]]);
  const named = renamed(full, { switch_2: "Garden", probe: "Pond" });
  assert.deepEqual([...named.controls, ...named.readings].map(x => x.label), ["Power", "Garden", "Pond"]);
  assert.equal(renamed(device("s2", { switch_1: true }, "cz"), { switch_1: "Lamp" }).controls[0].label, "Power");
});

test("only a socket's meter is asked to measure again, by numbers known to be safe", () => {
  const status = [["switch_1", 1], ["cur_current", 18], ["cur_power", 19], ["cur_voltage", 23]].map(([code, dp_id]) => ({ code: String(code), dp_id: Number(dp_id), type: "Integer", values: "{}" }));
  assert.deepEqual(measuredBy({ id: "s1", name: "Socket", status }), [18, 19]);
});

test("a socket's protection or a heater's backlight is a setting, not another outlet", () => {
  const of = (controls: [string, boolean][]) => ({ ...toDevice({ id: "a", name: "A", online: true, category: "cz", status: [] }, "local"), controls: controls.map(([key, on]) => ({ type: "switch" as const, key, label: key, on })) });
  const keys = (d: ReturnType<typeof of>) => powerSwitchesOf(d).map(c => c.key);
  const socket = of([["switch_1", false], ["overcharge_switch", true], ["child_lock", false]]);
  assert.deepEqual(keys(socket), ["switch_1"]);
  assert.equal(isOn(socket), false);
  assert.deepEqual(keys(of([["switch", true], ["backlight", true]])), ["switch"]);
  assert.deepEqual(keys(of([["switch_1", true], ["switch_2", true], ["switch_usb1", true]])), ["switch_1", "switch_2", "switch_usb1"]);
  assert.deepEqual(keys(of([["switch:0", true], ["switch:1", false]])), ["switch:0", "switch:1"]);
});
