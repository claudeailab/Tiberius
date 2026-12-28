import assert from "node:assert/strict";
import { test } from "node:test";
import { HOSTNAME, follow } from "@/lib/integrations/esphome-name";
import { alsoKey, applyMedia, mediaControls } from "@/lib/integrations/media";
import { grouped, isSpeaker, mostUsed, updateOf } from "@/lib/integrations/speaker";
import { choicesOf, setsOf, togetherOf } from "@/lib/integrations/together";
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

test("playing together: a player for each set of speakers", () => {
  const dot = { ref: "7:echo", name: "Echo Dot" }, two = { ref: "8:echo", name: "Bedroom" };
  assert.deepEqual(choicesOf([{ id: "AA", name: "HomePod" }], [dot, two]).map(c => c.label), ["HomePod + Echo Dot", "HomePod + Bedroom", "HomePod + Echo Dot + Bedroom"]);
  assert.deepEqual(togetherOf(choicesOf([{ id: "AA:BB", name: "HomePod" }], [dot])[0].value), { pod: "AA:BB", refs: ["7:echo"] });
  assert.equal(togetherOf("0d1848b0364d"), null);
  assert.equal(setsOf([1, 2, 3, 4]).length, 5);
});

test("each speaker that plays along has its own volume", () => {
  const media = { state: "playing", supports: ["volume", "source"], volume: 20, source: "together:a+7:echo", sources: [], also: [{ ref: "7:echo", name: "Echo Dot", volume: 30, there: true }] } as NonNullable<Device["media"]>;
  assert.equal(mediaControls(media).find(c => c.key === alsoKey("7:echo"))?.label, "Volume of Echo Dot");
  const louder = applyMedia({ ...device([]), media }, "volume:7:echo", 45);
  assert.deepEqual([louder.media?.volume, louder.media?.also?.[0].volume], [20, 45]);
  assert.equal(applyMedia(louder, "source", "phone").media?.also, undefined);
});
