import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { daysOf, rowsOf, type Notice } from "@/lib/notifications/rows";
import { aboutOf, deviceFacts, flowFacts, integrationFacts, isNewer, lastsOf, unknownTo } from "@/lib/notifications/facts";
import type { Device } from "@/lib/integrations/types";
import { KINDS, readPrefs } from "@/lib/notifications/kinds";
import { isPhoneKey, seal } from "@/lib/notifications/seal";

test("Tiberius tells only what was chosen, whatever is stored", () => {
  assert.deepEqual(KINDS.map(k => k.value), ["offline", "integrations"]);
  for (const stored of [null, "", "{", '{"doors":true}']) assert.deepEqual(readPrefs(stored), { offline: false, integrations: false });
  assert.deepEqual(readPrefs('{"offline":true,"quiet":1}'), { offline: true, integrations: false });
});

// As ios/Shared/Sealed.swift does it
function open(sealed: string, phone: crypto.ECDH) {
  const raw = Buffer.from(sealed, "base64"), theirs = raw.subarray(0, 65);
  const key = Buffer.from(crypto.hkdfSync("sha256", phone.computeSecret(theirs), Buffer.concat([theirs, phone.getPublicKey()]), "tiberius-notification", 32));
  const box = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(65, 77));
  box.setAuthTag(raw.subarray(-16));
  return JSON.parse(Buffer.concat([box.update(raw.subarray(77, -16)), box.final()]).toString());
}

test("a notification for an iPhone is sealed for that iPhone alone, and fits", () => {
  const phone = crypto.createECDH("prime256v1"), other = crypto.createECDH("prime256v1");
  phone.generateKeys();
  other.generateKeys();
  const key = phone.getPublicKey("base64"), message = { title: "Front door", body: "Open – 10 λεπτά 🚪" };
  assert.deepEqual(open(seal(message, key), phone), message);
  assert.notEqual(seal(message, key), seal(message, key));
  assert.throws(() => open(seal(message, key), other));
  const long = seal({ title: "t".repeat(900), body: "🚪".repeat(5000) }, key);
  assert.ok(long.length <= 3400, String(long.length));
  assert.match(open(long, phone).body, /^(🚪)+…$/u);
  assert.ok(isPhoneKey(key));
  for (const bad of ["", "AAAA", Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64")]) assert.ok(!isPhoneKey(bad));
});

const thing = (id: string, readings: [string, string, string, boolean?][], more: Partial<Device> = {}) => ({ id, name: id, model: "", kind: "sensor", online: true, controls: [], details: [], readings: readings.map(([key, label, value, track]) => ({ key, label, value, track })), ...more }) as unknown as Device;

test("what the Notifications page tells about devices", () => {
  const facts = deviceFacts({ id: 3, number: 2 }, [
    thing("Leak", [["leak", "Water leak", "Leak", true], ["battery", "Battery", "9 %"]]),
    thing("Door", [["contact", "Door", "Open", true], ["motion", "Motion", "Motion", true], ["battery", "Battery", "80 %"]]),
    thing("Plug", [["firmware", "Firmware", "Update available: 1.7.1"]]),
    thing("Camera", [["firmware", "Firmware", "Update available"]]),
    thing("Service", [["update", "Update", "0.17.0 available"]]),
    thing("Bulb", [["update", "Update", "Available"], ["x", "State", "Available"]]),
    thing("Fine", [["firmware", "Firmware", "Up to date"], ["leak", "Water leak", "Dry", true], ["fault", "Fault", "None"]]),
    thing("Away", [["battery", "Battery", "2 %"]], { online: false }),
    thing("client-1", [], { online: false, kind: "network" }),
  ]);
  assert.deepEqual(facts.map(f => [f.kind, f.name, f.body]), [
    ["danger", "Leak", "Leak"], ["fault", "Leak", "Battery: 9 %"],
    ["firmware", "Plug", "Firmware 1.7.1 is available"], ["firmware", "Camera", "New firmware is available"], ["firmware", "Service", "Update 0.17.0 is available"], ["firmware", "Bulb", "New update is available"],
    ["offline", "Away", "Not once in a day. Its battery may be empty, or it is out of reach"],
  ]);
  // A battery sleeps: hours without a word are everyday. A plug is always there
  const [plug] = deviceFacts({ id: 3, number: 2 }, [thing("Plug", [], { online: false, kind: "plug" })]), battery = facts.at(-1)!;
  assert.deepEqual([lastsOf(plug), lastsOf(battery)].map(ms => ms / 60_000), [10, 1500]);
  assert.doesNotMatch(`${plug.body} ${battery.body}`, /\d/);   // how long it is so grows: the page says it

  assert.equal(new Set(facts.map(f => f.key)).size, facts.length);
  const unknown = unknownTo(new Set(["3", "4"]), new Set(["4"]));
  assert.deepEqual([unknown(facts[0].key), unknown("offline|4:x|"), unknown("offline|9:x|"), unknown("flow|3|"), unknown("tiberius|1.0.0|")], [true, false, false, false, false]);
});

test("integrations, flows and a newer Tiberius", () => {
  const i = { id: 1, number: 1, name: "Music", status: "connected", statusMessage: null }, now = Date.parse("2026-01-01T00:00:00Z"), at = (days: number) => new Date(now + days * 86_400_000).toISOString();
  const kinds = (more: object) => integrationFacts({ ...i, ...more }, now, () => "15 January").map(f => f.kind);
  assert.deepEqual([kinds({}), kinds({ status: "error" }), kinds({ signInEnds: at(13) }), kinds({ signInEnds: at(15) })], [[], ["integrations"], ["sign_in"], []]);
  const flow = { id: 1, number: 1, name: "A", enabled: true, lastResult: "failed" };
  assert.equal(flowFacts([flow, { ...flow, enabled: false }, { ...flow, lastResult: "ok" }]).length, 1);
  assert.deepEqual(["0.1.10", "0.1.9", "0.1.8", "1.0.0", "", "x"].map(v => isNewer(v, "0.1.9")), [true, false, false, true, false, false]);
});

test("a notification's days, rows and what it is about", () => {
  const DAY = 86_400_000, now = Date.UTC(2026, 11, 30, 12), at = (days: number) => new Date(now - days * DAY);
  const days = daysOf([{ since: at(9.5), ended: at(8.2) }, { since: at(0.1), ended: null }], at(20), now);
  assert.equal(days.length, 30);
  assert.deepEqual(days.slice(0, 11), [...Array(10).fill(null), false]);   // nothing was kept then
  assert.deepEqual(days.flatMap((d, n) => d ? [29 - n] : []), [9, 8, 0]);
  assert.deepEqual(aboutOf("offline|4:x:y|"), { kind: "offline", id: 4, device: "x:y" });
  assert.deepEqual(aboutOf("flow|7|"), { kind: "flow", id: 7 });
  const n = (id: number, kind: Notice["kind"], area: Notice["area"]) => ({ id, kind, area }) as Notice;
  assert.deepEqual(rowsOf([n(1, "firmware", "update"), n(2, "offline", "problem"), n(3, "firmware", "update"), n(4, "danger", "alert")]).map(r => r.map(x => x.id)), [[4], [2], [1, 3]]);
});
