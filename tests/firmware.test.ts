import assert from "node:assert/strict";
import { test } from "node:test";
import { DONE_SHOWN, begin, firmwareOf, follow, shownUpdate, updateWords, type Installing } from "@/lib/integrations/firmware";
import { deviceFacts } from "@/lib/notifications/facts";
import type { Device } from "@/lib/integrations/types";

const S = 1000, MINUTE = 60 * S;
const at = (value: string, more: Partial<Device> & { progress?: number } = {}) => ({ id: "x", name: "Lamp", kind: "light", online: true, details: [], controls: [], ...more,
  readings: [{ key: "firmware", label: "Firmware", value, progress: more.progress }, { key: "version", label: "Firmware version", value: "1.0", group: "diagnostic" }] }) as unknown as Device;
const NEW = at("Update available: 1.1"), BUSY = at("Updating…", { progress: 40 }), OFF = at("Updating…", { online: false }), OK = at("Up to date");

// What is shown at each step
function steps(list: [number, Device][], start = true) {
  let u: Installing | null = start ? begin(NEW, 0) : null;
  return list.map(([t, d]) => { u = follow(u, d, t); return u && shownUpdate(u).state; });
}

test("firmware: an update from the press to its end, as every maker tells it", () => {
  assert.deepEqual([NEW, BUSY, OK].map(d => firmwareOf(d)?.state), ["newer", "busy", "current"]);
  // Says how far it is, restarts, comes back with the new one
  assert.deepEqual(steps([[5 * S, NEW], [10 * S, BUSY], [60 * S, OFF], [100 * S, NEW], [110 * S, OK]]), ["installing", "installing", "restarting", "restarting", "done"]);
  // Says nothing until it has it
  assert.deepEqual(steps([[5 * MINUTE, NEW], [6 * MINUTE, OK]]), ["installing", "done"]);
  // An even newer one is offered after it: this one is installed
  assert.deepEqual(steps([[60 * S, at("Update available: 1.2")]]), ["done"]);
  // Gives up: still the old one a while after it was busy, or never a word
  assert.deepEqual(steps([[10 * S, BUSY], [30 * S, NEW], [3 * MINUTE, NEW]]), ["installing", "installing", "failed"]);
  assert.deepEqual(steps([[19 * MINUTE, NEW], [21 * MINUTE, NEW]]), ["installing", "failed"]);
  assert.deepEqual(steps([[60 * S, OFF], [30 * MINUTE, OFF]]), ["restarting", "failed"]);
  // Started on the device itself; and nothing at all
  assert.deepEqual(steps([[0, OK], [1, BUSY], [2, OK]], false), [null, "installing", "done"]);
  // Started elsewhere, in two steps: it says in between which one it is getting
  let u: Installing | null = null;
  for (const [t, d] of [[0, BUSY], [30 * S, NEW], [40 * S, BUSY], [90 * S, OK]] as const) u = follow(u, d, t);
  assert.deepEqual([u!.state, updateWords(shownUpdate(u!)).text], ["done", "It has 1.1 now"]);
  // Shown for a while, then gone
  assert.deepEqual(steps([[1, OK], [DONE_SHOWN - S, OK], [DONE_SHOWN + S, OK]]), ["done", "done", null]);
});

test("firmware: the words, and the notification that goes with it to the end", () => {
  const u = follow(begin(NEW, 0), BUSY, 1)!;
  assert.equal(updateWords(u).title, "Installing 1.1 · 40 %");
  assert.match(updateWords({ ...u, state: "done" }).text, /1\.1/);
  const key = (d: Device) => deviceFacts({ id: 1, number: 1 }, [d]).map(f => f.key), before = key(NEW);
  for (const d of [BUSY, OFF, OK]) assert.deepEqual(key({ ...d, updating: shownUpdate(u) }), before);   // the same row, and no "offline" while it restarts
  assert.deepEqual(key(OK), []);
});
