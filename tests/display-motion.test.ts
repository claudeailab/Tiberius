// A light on a wall display's relay: motion in front of the display says nothing about the light
import { test } from "node:test";
import assert from "node:assert/strict";
import { noticesOf } from "@/lib/dashboards/notices";
import { colorOf, entityAlerting, resolve, type DeviceMap } from "@/lib/dashboards/entities";
import { refKey, type Page } from "@/lib/dashboards/types";
import { attentionText } from "@/lib/integrations/state";
import type { Device, IntegrationSummary } from "@/lib/integrations/types";

const ref = { integrationId: 1, deviceId: "d" };
const home = (kind: Device["kind"], on: boolean, moving: boolean, pressed = false): DeviceMap => ({ [refKey(ref)]: { integration: { id: 1, name: "Shelly" } as IntegrationSummary, device: {
  id: "d", name: "Hall Display", kind, online: true, changedAt: null, details: [],
  controls: kind === "display" ? [{ type: "switch", key: "switch:0", label: "Hall Light", on, part: "relay" }, { type: "switch", key: "ui:auto", label: "Auto brightness", on: true }] : [],
  readings: [{ key: "motion:0:motion", label: "Motion", value: moving ? "Detected" : "Clear", group: "sensor", track: true }, { key: "input:0", label: "Wall switch", value: pressed ? "On" : "Off", group: "sensor", track: true }],
} as unknown as Device } });
const page = (entity: object) => ({ id: "p", name: "Floorplan", cards: [{ id: "c", type: "tile", alert: "auto", entity, x: 0, y: 0, w: 1, h: 1 }] }) as unknown as Page;
const told = (m: DeviceMap, entity: object = ref) => noticesOf(page(entity), m, null).map(n => `${n.kind} ${n.count}`);

test("motion or a button on the display leaves its light as it is", () => {
  for (const m of [home("display", false, true), home("display", false, false, true)]) {
    const r = resolve(ref, m);
    assert.deepEqual([r.state, r.on, colorOf({ color: "state" }, r)], ["Off", false, null]);
    assert.deepEqual(told(m), []);
    assert.equal(entityAlerting(ref, "auto", m), false);
    assert.equal(entityAlerting(ref, "on", m), false);
    assert.equal(attentionText(m[refKey(ref)].device), null);
  }
});

test("the light that is really on counts as a light", () => {
  assert.deepEqual(told(home("display", true, true)), ["light 1"]);
  assert.equal(resolve(ref, home("display", true, false)).state, "On");
});

test("a card of the display's motion itself, and any other motion sensor, still tell", () => {
  assert.deepEqual(told(home("display", false, true), { ...ref, reading: "motion:0:motion" }), ["alert 1"]);
  assert.deepEqual(told(home("sensor", false, true)), ["alert 1"]);
});
