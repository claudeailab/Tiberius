import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_DATETIME } from "@/lib/datetime";
import { frigateDevices, hear, type CameraConfig, type FrigateEvent, type FrigateRead, type Heard } from "@/lib/integrations/frigate";
import { answers, channelEntities, hostReadings, leftOut, type Ability, type CmdResult } from "@/lib/integrations/reolink";

const camera: CameraConfig = {
  enabled: true, friendly_name: "Front garden", objects: { track: ["person"] }, audio: { enabled: true, listen: ["bark"] }, detect: { enabled: true, width: 1280, height: 720, fps: 5 },
  zones: { path: { enabled: true, enabled_in_config: true } }, onvif: { host: "192.0.2.5" },
};
const event: FrigateEvent = { camera: "garden", label: "person", sub_label: "Alex", zones: ["path"], data: { top_score: 0.87, box: [1, 2] } };
const frigate = (more: Partial<FrigateRead> = {}) => frigateDevices({ host: "192.0.2.6:8971", config: { cameras: { garden: camera } }, stats: null, events: [event], reviews: [], seldom: { storage: {}, ptz: {}, profiles: {}, missed: [] }, prefs: DEFAULT_DATETIME, missed: [], ...more })[1];

test("what Frigate's live connection tells is kept by camera", () => {
  const heard = new Map<string, Heard>();
  hear(heard, "camera_activity", JSON.stringify({ garden: { motion: true, objects: [] } }));
  hear(heard, "garden/review_status", "ALERT");
  hear(heard, "garden/status/detect", "online");
  hear(heard, "garden/motion/state", "ON");
  const d = frigate({ heard }), value = (key: string) => d.readings.find(r => r.key === key)?.value;
  assert.deepEqual(["motion", "review", "stream:detect"].map(value), ["Detected", "Alert", "Running"]);
  hear(heard, "garden/motion", "OFF");
  assert.equal(heard.get("garden")!.motion, false);
});

test("a tracked object says who it is and where it has been", () => {
  const d = frigate(), value = (key: string) => d.readings.find(r => r.key === key)?.value;
  assert.equal(d.name, "Front garden");
  assert.deepEqual(["object:person", "object:bark", "zone:path", "recognized", "last_alert"].map(value), ["1", "0", "1", "Alex", "None in the last day"]);
  assert.match(d.report!.more.find(r => r.label === "Tracked now, 1: Person")!.value, /^sure 87 %/);
  assert.ok(d.controls.some(c => c.key === "zone:path" && c.type === "switch" && c.on));
});

test("only a camera that says it can move gets the buttons", () => {
  const moves = (more?: Partial<FrigateRead>) => frigate(more).controls.filter(c => /^(ptz|preset):/.test(c.key)).map(c => c.key);
  assert.deepEqual(moves(), []);
  assert.deepEqual(moves({ seldom: { storage: {}, profiles: {}, missed: [], ptz: { garden: { features: ["zoom"], presets: ["gate"] } } } }), ["ptz:ZoomInc", "ptz:ZoomDec", "preset:gate"]);
});

const ok = (cmd: string, value: CmdResult["value"], range?: CmdResult["range"]): CmdResult => ({ cmd, code: 0, value, range });
const able = (names: Record<string, number>): Ability => ({ abilityChn: [Object.fromEntries(Object.entries(names).map(([k, ver]) => [k, { ver }]))] });

test("Reolink: zoom, guard position and patrols", () => {
  const { controls } = channelEntities(able({ ptzType: 2 }), 0, [
    ok("GetZoomFocus", { ZoomFocus: { zoom: { pos: 4 }, focus: { pos: 100 } } }, { ZoomFocus: { zoom: { pos: { min: 0, max: 33 } } } }),
    ok("GetPtzGuard", { PtzGuard: { benable: 1, bexistPos: 1, timeout: 60 } }), ok("GetPtzPatrol", { PtzPatrol: [{ id: 0, enable: 1, name: "Round" }, { id: 1, enable: 0 }] }),
  ]);
  assert.deepEqual(controls.find(c => c.key === "lens:zoom"), { type: "number", key: "lens:zoom", label: "Zoom", value: 4, min: 0, max: 33, step: 1 });
  assert.ok(!controls.some(c => c.key === "lens:focus"));   // no limits, so it can't be set
  assert.deepEqual(controls.filter(c => /^(guard|patrol)/.test(c.key)).map(c => c.key), ["guard:set", "guard:go", "guard", "guard:wait", "patrol:0:start", "patrol:0:stop"]);
});

test("Reolink: older firmware's motion sensitivity, and settings it can't change", () => {
  const got = answers([ok("GetAlarm", { Alarm: { sens: [{ sensitivity: 10 }, { sensitivity: 12 }] } }), ok("GetImage", { Image: { bright: 128, hue: 5 } })]);
  const { controls } = channelEntities(able({ ispBright: 1 }), 0, got.results);
  assert.deepEqual(controls.map(c => [c.key, "value" in c && c.value]), [["mdsens", 40], ["image:bright", 128]]);
  assert.deepEqual(got.left(), [{ label: "Image hue", value: "5" }]);
});

test("Reolink: a card's space, and why some settings aren't there", () => {
  const readings = hostReadings({}, [ok("GetHddInfo", { HddInfo: [{ capacity: 128_000, size: 32_000, format: 1, mount: 1, storageType: 2 }] })]);
  assert.deepEqual(readings.map(r => [r.label, r.value]), [["SD card used", "75 %"], ["SD card free", "32 GB of 128 GB"]]);
  assert.deepEqual(leftOut(able({ supportIfttt: 1 }), 0, []).map(x => x.what), ["Email alerts", "FTP upload"]);
});

test("Reolink: the floodlight is a lamp in the camera, its other lights are settings", () => {
  const { controls } = channelEntities(able({}), 0, [ok("GetIrLights", { IrLights: { state: "Auto" } }), ok("GetWhiteLed", { WhiteLed: { state: 1 } })]);
  assert.deepEqual(controls.flatMap(c => c.type === "switch" && c.part ? [[c.key, c.part]] : []), [["flood", "light"]]);
});
