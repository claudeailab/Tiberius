import assert from "node:assert/strict";
import { test } from "node:test";
import { SERVICES, areaGroup, entitiesOf, homeEntities, type Data } from "@/lib/companion/entities";
import { newId, slug } from "@/lib/companion/ids";
import type { Device } from "@/lib/integrations/types";

const device = (d: Partial<Device>): Device => ({ id: "d", name: "Kitchen", kind: "other", online: true, controls: [], readings: [], details: [], ...d });
const find = (d: Device, domain: string, name?: string) => { const e = entitiesOf(1, d).find(x => x.domain === domain && (!name || x.name === name)); assert.ok(e, `${domain} ${name ?? ""}: ${entitiesOf(1, d).map(x => `${x.domain} ${x.name}`).join(", ")}`); return e; };
const sent = (d: Device, domain: string, service: string, data: Data = {}, name?: string) => find(d, domain, name).can[service](data).map(o => "control" in o ? `${o.control.key}=${o.value}` : JSON.stringify(o));
const sw = (key: string, on: boolean, label = "Power") => ({ type: "switch" as const, key, label, on });
const pct = (key: string, value: number | null, min = 0, max = 100, label = "Brightness") => ({ type: "number" as const, key, label, value, min, max, step: 1 });
const btn = (key: string, label = key) => ({ type: "button" as const, key, label });

test("a socket is a switch, and one named after a lamp is a light", () => {
  const plug = device({ name: "Heater", kind: "plug", controls: [sw("switch:0", false)] });
  assert.equal(find(plug, "switch").name, "Heater");
  assert.deepEqual(sent(plug, "switch", "toggle"), ["switch:0=true"]);
  assert.equal(find(device({ name: "Hall lamp", kind: "switch", controls: [sw("switch:0", true)] }), "light").state, "on");
});

test("brightness goes with its own lamp, turns it on, and 0 % turns it off", () => {
  const two = device({ kind: "light", controls: [sw("light:0", true, "Sink"), pct("light:0:brightness", 40), sw("light:1", false, "Table"), pct("light:1:brightness", 70)] });
  assert.equal(find(two, "light", "Kitchen Sink").attributes.brightness, 102);
  assert.deepEqual(sent(two, "light", "turn_on", { brightness_pct: 25 }, "Kitchen Table"), ["light:1=true", "light:1:brightness=25"]);
  assert.deepEqual(sent(two, "light", "turn_on", { brightness_step_pct: -10 }, "Kitchen Sink"), ["light:0:brightness=30"]);
  assert.deepEqual(sent(two, "light", "turn_on", { brightness_step_pct: -60 }, "Kitchen Sink"), ["light:0=false"]);
  const tuya = device({ kind: "light", controls: [sw("switch_led", true), pct("bright_value", 505, 10, 1000)] });
  assert.equal(find(tuya, "light").attributes.brightness, 128);
  assert.deepEqual(sent(tuya, "light", "turn_on", { brightness_pct: 100 }), ["bright_value=1000"]);
  const matter = device({ kind: "light", controls: [sw("switch:3", true), pct("brightness:3", 50, 1)] });
  assert.deepEqual(sent(matter, "light", "turn_on", { brightness_pct: 1 }), ["brightness:3=1"]);
});

test("covers of every platform open, close, stop and go to a position", () => {
  for (const [base, place] of [["cover:0", "cover:0:position"], ["control", "percent_control"], ["cover:blind", "cover:blind:position"]]) {
    const c = device({ kind: "cover", controls: [btn(`${base}:open`, "Open"), btn(`${base}:stop`, "Stop"), btn(`${base}:close`, "Close"), pct(place, 30, 0, 100, "Position")] });
    const e = find(c, "cover");
    assert.deepEqual([e.name, e.state, e.attributes.current_position], ["Kitchen", "open", 30]);
    assert.deepEqual(sent(c, "cover", "toggle"), [`${base}:close=undefined`]);
    assert.deepEqual(sent(c, "cover", "set_cover_position", { position: 80 }), [`${place}=80`]);
    assert.ok(!entitiesOf(1, c).some(x => x.domain === "button" || x.domain === "number"));
  }
  const two = device({ kind: "cover", controls: ["control", "control_2"].flatMap(k => [btn(`${k}:open`, k.endsWith("2") ? "Open 2" : "Open"), btn(`${k}:close`)]).concat([]), readings: [{ key: "work_state", label: "State", value: "Closed" }, { key: "work_state_2", label: "State 2", value: "Open" }] });
  assert.deepEqual(entitiesOf(1, two).filter(e => e.domain === "cover").map(e => e.state), ["closed", "open"]);
  assert.throws(() => sent(device({ kind: "cover", controls: [btn("cover:0:open"), btn("cover:0:close")] }), "cover", "set_cover_position", { position: 50 }), /no position/);
});

test("a lock is locked and unlocked", () => {
  const lock = device({ name: "Gate", controls: [btn("lock:1", "Lock"), btn("unlock:1", "Unlock")], readings: [{ key: "lock_state:1", label: "Lock", value: "Locked" }] });
  assert.equal(find(lock, "lock").state, "locked");
  assert.deepEqual(sent(lock, "lock", "unlock"), ["unlock:1=undefined"]);
});

test("air conditioners and thermostats: Home Assistant's modes, degrees as people see them", () => {
  const options = [["cool", "Cool"], ["heat", "Heat"], ["fan", "Fan only"], ["auto", "Automatic"]].map(([value, label]) => ({ value, label }));
  const ac = device({ kind: "ac", ac: { whole: true, modes: {} }, controls: [sw("ac:power", false), { ...pct("ac:temp", 24, 18, 32, "Target temperature"), unit: "°C" }, { type: "select", key: "ac:mode", label: "Mode", value: "cool", options }] });
  const e = find(ac, "climate");
  assert.deepEqual([e.state, e.attributes.temperature, e.attributes.hvac_modes], ["off", 24, ["off", "cool", "heat", "fan_only", "auto"]]);
  assert.deepEqual(sent(ac, "climate", "set_hvac_mode", { hvac_mode: "fan_only" }), ["ac:mode=fan"]);   // one signal: it turns on with it
  assert.deepEqual(sent(ac, "climate", "set_hvac_mode", { hvac_mode: "off" }), ["ac:power=false"]);
  assert.deepEqual(sent(ac, "climate", "set_temperature", { temperature: 50 }), ["ac:temp=32"]);
  const matter = device({ controls: [{ ...pct("heat_to:1", 2150, 700, 3000, "Heat to"), step: 50, unit: "°C", scale: 2 }, { ...pct("cool_to:1", 2600, 1600, 3200, "Cool to"), step: 50, unit: "°C", scale: 2 },
    { type: "select", key: "thermostat_mode:1", label: "Mode", value: "3", options: [["0", "Off"], ["1", "Automatic"], ["3", "Cool"], ["4", "Heat"]].map(([value, label]) => ({ value, label })) }], readings: [{ key: "local_temperature:1", label: "Temperature", value: "22.4 °C" }] });
  const m = find(matter, "climate");
  assert.deepEqual([m.state, m.attributes.temperature, m.attributes.current_temperature], ["cool", 26, 22.4]);
  assert.deepEqual(sent(matter, "climate", "set_temperature", { temperature: 24.5 }), ["cool_to:1=2450"]);
  assert.deepEqual(sent(matter, "climate", "turn_off"), ["thermostat_mode:1=0"]);
});

test("lists are by their words, and go round", () => {
  const d = device({ controls: [{ type: "select", key: "mode_x", label: "Program", value: "c", options: [{ value: "a", label: "Eco" }, { value: "c", label: "Quick" }] }] });
  assert.equal(find(d, "input_select").state, "Quick");
  assert.deepEqual(sent(d, "input_select", "select_next"), ["mode_x=a"]);
  assert.deepEqual(sent(d, "input_select", "select_option", { option: "eco" }), ["mode_x=a"]);
  assert.throws(() => sent(d, "input_select", "select_option", { option: "Slow" }), /isn't one of Eco, Quick/);
});

test("what a device reports: numbers with one unit, two states, words, and offline", () => {
  const d = device({ power: 1234.5, readings: [{ key: "door", label: "Door", value: "Open" }, { key: "t", label: "Temperature", value: "21.5 °C" }, { key: "phase", label: "Phase A", value: "1.2 kW" }, { key: "s", label: "State", value: "Docked", words: ["Docked", "Cleaning", "Idle"] }] });
  assert.deepEqual(entitiesOf(1, d).map(e => [e.domain, e.name, e.state, e.attributes.unit_of_measurement ?? ""]), [
    ["binary_sensor", "Kitchen Door", "on", ""], ["sensor", "Kitchen Temperature", "21.5", "°C"], ["sensor", "Kitchen Phase A", "1200", "W"], ["sensor", "Kitchen State", "Docked", ""], ["sensor", "Kitchen Power", "1234.5", "W"], ["binary_sensor", "Kitchen online", "on", ""]]);
  const away = entitiesOf(1, { ...d, online: false });
  assert.equal(away.at(-1)!.state, "off");
  assert.ok(away.slice(0, -1).every(e => e.state === "unavailable"));
});

test("a player, scenes, flows and the lights of an area", () => {
  const player = device({ kind: "media", media: { state: "playing", title: "Song", volume: 30, supports: ["pause", "volume"] }, controls: [btn("media:pause", "Pause"), pct("media:volume", 30, 0, 100, "Volume")] });
  assert.deepEqual(sent(player, "media_player", "media_play_pause"), ["media:pause=undefined"]);
  assert.deepEqual(sent(player, "media_player", "volume_set", { volume_level: 0.45 }), ["media:volume=45"]);
  const home = homeEntities([{ id: 4, name: "Movie" }], [{ id: 7, name: "Night", enabled: true, graph: { cards: [{ id: "a", type: "time", x: 0, y: 0, params: {} }, { id: "b", type: "device_set", x: 0, y: 0, params: {} }], wires: [{ from: "a", to: "b" }] } }, { id: 8, name: "Empty", enabled: false, graph: { cards: [], wires: [] } }] as never);
  assert.deepEqual(home.map(e => [e.domain, e.state, JSON.stringify((e.can.toggle ?? e.can.turn_on)({}))]), [["scene", "unknown", '[{"scene":4}]'], ["input_boolean", "on", '[{"enable":7,"on":false}]'], ["input_boolean", "off", '[{"enable":8,"on":true}]'], ["script", "off", '[{"flow":7}]']]);
  assert.equal(areaGroup({ id: 1, name: "Hall" }, [{ id: "light.a", state: "off" }, { id: "light.b", state: "on" }]).state, "on");
});

test("everything an entity can do is a service Companion is told about", () => {
  const all = [device({ kind: "light", controls: [sw("light:0", true)] }), device({ controls: [btn("lock"), btn("unlock"), btn("x"), pct("n", 1)] }), device({ kind: "cover", controls: [btn("cover:0:open"), btn("cover:0:close")] })].flatMap(d => entitiesOf(1, d));
  for (const e of all) for (const s of Object.keys(e.can)) assert.ok(SERVICES[e.domain]?.[s] ?? SERVICES.homeassistant[s], `${e.domain}.${s}`);
});

test("names become ids, Greek ones too, and none twice", () => {
  assert.equal(slug("Φως Κουζίνας"), "fos_koyzinas");
  assert.equal(newId("light", "Kitchen (left)", new Set()), "light.kitchen_left");
  assert.equal(newId("light", "Kitchen", new Set(["light.kitchen", "light.kitchen_2"])), "light.kitchen_3");
  assert.equal(newId("switch", "客厅", new Set()), "switch.device");
});
