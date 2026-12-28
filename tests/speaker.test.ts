import assert from "node:assert/strict";
import { test } from "node:test";
import { HOSTNAME, follow } from "@/lib/integrations/esphome-name";
import { ALL_VOLUMES, MAX_VALUE, allTo, alsoKey, applyMedia, mediaControls, optionLabel, ticked, togetherOf } from "@/lib/integrations/media";
import { grouped, isSpeaker, mostUsed, updateOf } from "@/lib/integrations/speaker";
import type { Device, DeviceControl } from "@/lib/integrations/types";

const sw = (key: string, label: string) => ({ type: "switch", key, label, on: false }) as DeviceControl;
const button = (key: string, label: string) => ({ type: "button", key, label }) as DeviceControl;
const device = (controls: DeviceControl[], readings: Device["readings"] = []) => ({ id: "echo", name: "Echo", controls, readings }) as unknown as Device;

test("a speaker's most used: lists, then switches in their order, then buttons", () => {
  const d = device([sw("talks", "Conversation"), { type: "select", key: "wake", label: "Wake word", value: "", options: [] }, sw("set:mute:1", "Mute"), sw("a", "Echo: Alarms on"), sw("m", "Echo microphone: Microphone mute"), button("s", "Snooze alarm"), button("x", "Stop alarm"), button("b", "Bluetooth pairing"), button("sys:update:1", "Install update")], [{ key: "update:1", label: "Update", value: "Available: v1.2.3", group: "sensor" }]);
  const m = mostUsed(d);
  assert.ok(isSpeaker(d));
  assert.deepEqual([m.selects, m.toggles, m.buttons].map(l => l.map(c => c.key)), [["wake"], ["talks", "m", "a"], ["x", "s"]]);
  assert.equal(updateOf(d)?.version, "v1.2.3");
  assert.equal(grouped(d.controls).find(g => g.title === "Calls and Bluetooth")?.controls[0].key, "b");
});

test("a network name as the device takes it, and the address that follows it", () => {
  for (const ok of ["echo-kitchen", "a", "e2"]) assert.ok(HOSTNAME.test(ok), ok);
  for (const no of ["Echo", "-echo", "echo-", "echo dot", "", "a".repeat(32)]) assert.ok(!HOSTNAME.test(no), no);
  assert.equal(follow("echo.local", "echo", "kitchen"), "kitchen.local");
  assert.equal(follow("192.0.2.70", "echo", "kitchen"), "192.0.2.70");
});

test("playing together: each speaker is ticked by itself", () => {
  const choice = { options: [{ value: "h1", label: "HomePod" }, { value: "h2", label: "Bath" }, { value: "tv", label: "TV" }], speakers: { how: "", leads: [{ value: "h1", label: "HomePod", pod: "AA:1" }, { value: "h2", label: "Bath", pod: "AA:2" }], others: Array.from({ length: 10 }, (_, n) => ({ ref: `7:dot${n}`, label: `Dot ${n}` })) } };
  let v = ticked(choice, "h1", "7:dot3");
  assert.deepEqual(togetherOf(v), { pod: "AA:1", refs: ["7:dot3"] });
  v = ticked(choice, v, "7:dot1");
  assert.equal(optionLabel(choice, v), "HomePod + Dot 1 + Dot 3");
  assert.equal(optionLabel(choice, ticked(choice, v, "h2")), "Bath + Dot 1 + Dot 3");
  assert.equal(ticked(choice, v, "tv"), "tv");                              // a TV plays alone
  assert.equal(ticked(choice, v, "h1"), v);                                 // it plays somewhere
  assert.equal(ticked(choice, ticked(choice, v, "7:dot1"), "7:dot3"), "h1");   // back to the HomePod alone
  assert.equal(optionLabel(choice, ticked(choice, "tv", "7:dot0")), "HomePod + Dot 0");   // a speaker that plays along brings a HomePod
  assert.equal(optionLabel(choice, "together:AA:1+7:gone"), undefined);
  assert.equal(togetherOf("0d1848b0364d"), null);
});

test("ten speakers fit in one choice, also their names", () => {
  const others = Array.from({ length: 10 }, (_, n) => ({ ref: `12345:AA:BB:CC:DD:EE:${n}0`, label: `Upstairs children's bedroom speaker ${n}` }));
  const choice = { options: [{ value: "h1", label: "Kitchen" }], speakers: { leads: [{ value: "h1", label: "Kitchen", pod: "aabbccddeeff" }], others, how: "" } };
  const v = others.reduce((v, o) => ticked(choice, v, o.ref), "h1");
  assert.equal(togetherOf(v)?.refs.length, 10);
  assert.ok(v.length < MAX_VALUE && optionLabel(choice, v)!.length < MAX_VALUE);
});

test("one volume for all speakers keeps the balance between them", () => {
  const m = { volume: 20, also: [{ ref: "a", name: "A", volume: 40, there: true }, { ref: "b", name: "B", volume: 0, there: true }, { ref: "c", name: "C", volume: 90, there: false }] };
  const at = (v: number, from = m) => { const n = allTo(from, v); return [n.volume, ...n.also.map(a => a.volume)]; };
  assert.deepEqual(at(80), [40, 80, 0, 90]);              // the loudest is what was asked for; silent stays silent; one that doesn't answer isn't touched
  assert.deepEqual(at(100), [50, 100, 0, 90]);
  assert.deepEqual(at(1), [1, 1, 0, 90]);
  assert.deepEqual(at(0), [0, 0, 0, 90]);
  assert.deepEqual(at(30, allTo(m, 0)), [30, 30, 30, 90]);   // all silent: all alike
  const media = { state: "playing", supports: ["volume"], volume: 20, also: [m.also[0]], speakers: { leads: [], others: [], how: "" } } as unknown as NonNullable<Device["media"]>;
  assert.equal((mediaControls(media).find(c => c.key === ALL_VOLUMES) as { value: number }).value, 40);
  const down = applyMedia({ ...device([]), media }, "volume:all", 20).media!;
  assert.deepEqual([down.volume, down.also![0].volume], [10, 20]);
});

test("each speaker that plays along has its own volume", () => {
  const media = { state: "playing", supports: ["volume", "source"], volume: 20, source: "together:a+7:echo", sources: [], also: [{ ref: "7:echo", name: "Echo Dot", volume: 30, there: true }] } as NonNullable<Device["media"]>;
  assert.equal(mediaControls(media).find(c => c.key === alsoKey("7:echo"))?.label, "Volume of Echo Dot");
  const louder = applyMedia({ ...device([]), media }, "volume:7:echo", 45);
  assert.deepEqual([louder.media?.volume, louder.media?.also?.[0].volume], [20, 45]);
  assert.equal(applyMedia(louder, "source", "phone").media?.also, undefined);
});
