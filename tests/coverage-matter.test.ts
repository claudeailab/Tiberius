import assert from "node:assert/strict";
import { test } from "node:test";
import { matterCommand, matterDevices, pressOf, type MatterEndpoint, type Struct } from "@/lib/integrations/matter-clusters";

const endpoint = (number: number, type: number, clusters: Record<string, Struct>): MatterEndpoint => {
  const all: Record<string, Struct> = { descriptor: { deviceTypeList: [{ deviceType: type }] }, ...clusters };
  return { number, clusters: Object.keys(all), state: c => all[c] };
};
const root = (more: Record<string, Struct> = {}) => endpoint(0, 0x16, { basicInformation: { productName: "Thing" }, ...more });
const read = (...endpoints: MatterEndpoint[]) => {
  const [d] = matterDevices(endpoints, { id: "a", names: {}, online: true, pressed: () => undefined });
  return { ...d, said: d.readings.map(r => `${r.label}: ${r.value}`), rest: d.report!.more.map(r => `${r.label}: ${r.value}`) };
};

test("a button that can't count its presses still tells one", () => {
  assert.equal(pressOf("switch", "InitialPress", {}, { momentarySwitch: true }), "Pressed");
  assert.equal(pressOf("switch", "InitialPress", {}, { momentarySwitchRelease: true }), null);
  assert.equal(pressOf("switch", "ShortRelease", {}, { momentarySwitchRelease: true }), "Pressed");
  assert.equal(pressOf("switch", "ShortRelease", {}, { momentarySwitchRelease: true, momentarySwitchMultiPress: true }), null);
  assert.equal(pressOf("switch", "MultiPressComplete", { totalNumberOfPressesCounted: 2 }, { momentarySwitchMultiPress: true }), "Pressed twice");
});

test("a dimmable plug is dimmed, another device's level is listed", () => {
  assert.equal((read(root(), endpoint(1, 0x10b, { levelControl: { currentLevel: 127, maxLevel: 254 } })).controls[0] as { value: number }).value, 50);
  assert.deepEqual(read(root(), endpoint(1, 0x303, { levelControl: { currentLevel: 127 } })).rest, ["Level control current level: 127"]);
});

test("a lamp that only knows xy has its color", () => {
  const lamp = endpoint(1, 0x10d, { colorControl: { colorCapabilities: { xy: true }, currentX: 45875, currentY: 19660 } });
  assert.deepEqual(read(root(), lamp).controls.map(c => c.label), ["Hue", "Saturation"]);
  const to = matterCommand([lamp], "hue:1", 120) as { command: string; fields: Struct };
  assert.deepEqual([to.command, Math.round(Number(to.fields.colorX) / 6553.6), Math.round(Number(to.fields.colorY) / 6553.6)], ["moveToColor", 3, 6]);
});

test("a washing machine, a filter, a vacuum's error", () => {
  const washer = endpoint(1, 0x73, { operationalState: { operationalState: 1, operationalError: { errorStateId: 0 }, phaseList: ["Wash", "Rinse"], currentPhase: 1, countdownTime: 601, acceptedCommandList: [0, 3] }, hepaFilterMonitoring: { condition: 40, changeIndication: 1, acceptedCommandList: [0] } });
  const d = read(root(), washer);
  assert.deepEqual(d.said, ["State: Running", "Error: None", "Phase: Rinse", "Time left: 11 min", "HEPA filter: 40 %", "HEPA filter state: Replace soon"]);
  assert.deepEqual(d.controls.map(c => c.label), ["Pause", "Resume", "Reset HEPA filter"]);
  assert.deepEqual(d.controls.map(c => matterCommand([washer], c.key, undefined)).map(c => "command" in c && c.command), ["pause", "resume", "resetCondition"]);
  assert.ok(read(root(), endpoint(1, 0x74, { rvcOperationalState: { operationalState: 3, operationalError: { errorStateId: 0x41 } } })).said.includes("Error: Stuck"));
});

test("faults are told, and what is fine is listed", () => {
  assert.deepEqual(read(root({ generalDiagnostics: { activeHardwareFaults: [2], activeRadioFaults: [], rebootCount: 3, bootReason: 1 } })).said, ["Fault: Sensor"]);
  const d = read(root({ generalDiagnostics: { activeHardwareFaults: [] }, threadNetworkDiagnostics: { channel: 15, routingRole: 5 } }), endpoint(1, 0x76, { powerSource: { batPercentRemaining: 180, batChargeLevel: 0, batReplacementNeeded: false }, thermostat: { temperatureSetpointHold: 0 } }));
  assert.deepEqual(d.said, ["Battery: 90 %"]);
  assert.deepEqual(d.rest, ["Replace battery: No", "Power source bat charge level: 0", "Thermostat temperature setpoint hold: 0", "Faults: None", "Channel: 15", "Role in the Thread network: Router"]);
});

test("a car charger's highest current is no secret", () => {
  assert.deepEqual(read(root(), endpoint(1, 0x50c, { energyEvse: { userMaximumChargeCurrent: 16000, userName: "invented" } })).rest, ["Energy evse user maximum charge current: 16000"]);
});

test("a plug or lamp in a device that is something else is a part of it; a fan's own switch isn't", () => {
  const parts = (...e: MatterEndpoint[]) => read(root(), ...e).controls.flatMap(c => c.type === "switch" ? [c.part ?? "own"] : []);
  assert.deepEqual(parts(endpoint(1, 0x202, { windowCovering: {} }), endpoint(2, 0x100, { onOff: { onOff: true } }), endpoint(3, 0x10a, { onOff: { onOff: true } })), ["light", "relay"]);
  assert.deepEqual(parts(endpoint(1, 0x2b, { onOff: { onOff: true } })), ["own"]);
});
