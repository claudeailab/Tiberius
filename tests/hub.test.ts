import assert from "node:assert/strict";
import { test } from "node:test";
import { answered, whileReading } from "@/lib/integrations/answers";
import { arrived, closeUpdate, configureHub, controlled, devices, forget, publish, restart, start, startHub, subscribe, toBeAsked, watch, type HubChange, type PushEmit } from "@/lib/integrations/hub";
import type { Device, IntegrationDevices } from "@/lib/integrations/types";

const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

test("an integration restarted while it is read is asked at its own pace, not without end", async () => {
  let reads = 0, slow = true;
  configureHub(async () => {
    reads++;
    const since = Date.now();
    await wait(slow ? 600 : 5);
    return publish({ integration: { id: 1, number: 1, name: "x" }, devices: [{ id: "d", name: "d", online: true, controls: [], readings: [] }] } as unknown as IntegrationDevices, since);
  }, async () => ({ provider: "shelly", sources: [] }) as never);
  const unwatch = watch("test", [1]);
  await startHub([1]);
  await wait(200);
  restart(1);
  await wait(1500);
  slow = false; reads = 0;
  await wait(4000);
  unwatch(); forget(1);
  assert.ok(reads <= 1, `${reads} reads in 4 s`);
});

const device = (id: string, on: boolean) => ({ id, name: id, kind: "plug", online: true, controls: [{ type: "switch", key: "p", label: "Power", on }], readings: [], details: [] }) as unknown as Device;
const group = (id: number, devices: Device[], error?: string) => ({ integration: { id, number: id, name: "x" }, devices, ...(error ? { error } : {}) }) as unknown as IntegrationDevices;

test("a device that answered is told at once, while another of its integration is still asked", async () => {
  let emit: PushEmit | undefined;
  configureHub(async () => null, async () => ({ provider: "shelly", sources: [["x", (e: PushEmit) => { emit = e; return () => {}; }]] }) as never);
  await start(2);
  publish(group(2, [device("a", false), device("b", false)]), Date.now());
  assert.deepEqual(toBeAsked(2), ["a", "b"]);
  emit!.covers(["b"]);
  assert.deepEqual(toBeAsked(2), ["a"], "one that tells its changes itself needn't be asked");
  const heard: HubChange[] = [], stop = subscribe(c => { heard.push(c); });
  const since = Date.now() - 50;
  assert.equal(arrived(2, device("a", true), since), devices(2)!.devices[0]);
  await wait(5);
  assert.deepEqual(heard.map(c => [c.first, c.changed.map(d => d.id)]), [[false, ["a"]]]);
  // It said itself that it is off, after this read began: that is newer
  emit!.devices([device("b", true)]);
  arrived(2, device("b", false), since);
  assert.equal((devices(2)!.devices[1].controls[0] as { on: boolean }).on, true);
  // The end of the read says nothing new, and a failed one keeps them, to be asked again
  await wait(5); heard.length = 0;
  publish(group(2, [device("a", true), device("b", false)]), since);
  await wait(5);
  assert.equal(heard.length, 0);
  publish(group(2, [], "no answer"), Date.now());
  assert.deepEqual(toBeAsked(2), ["a", "b"]);
  stop(); forget(2);
});

test("how an update ended is closed for everyone, and one under way isn't", async () => {
  configureHub(async () => null, async () => ({ provider: "shelly", sources: [["x", () => () => {}]] }) as never);
  await start(4);
  const says = (value: string) => ({ ...device("a", true), readings: [{ key: "firmware", label: "Firmware", value }], controls: [{ type: "button", key: "u", label: "Update firmware" }] }) as unknown as Device;
  const now = () => devices(4)!.devices[0].updating?.state;
  publish(group(4, [says("Update available: 2")]), Date.now());
  controlled(4, "a", "u", undefined);
  closeUpdate(4, "a");
  assert.equal(now(), "installing");
  publish(group(4, [says("Up to date")]), Date.now() + 1);
  assert.equal(now(), "done");
  const heard: HubChange[] = [], stop = subscribe(c => { heard.push(c); });
  closeUpdate(4, "a");
  await wait(5);
  assert.deepEqual([now(), heard.length, heard[0]?.changed[0].updating], [undefined, 1, undefined]);
  stop(); forget(4);
});

test("the devices handed over while reading reach who asked, and nobody else", async () => {
  const heard: string[] = [];
  await Promise.all(["x", "y"].map(n => whileReading(d => { heard.push(`${n}:${d.id}`); }, async () => { await wait(5); answered(device(n, true)); })));
  answered(device("z", true));
  assert.deepEqual(heard.sort(), ["x:x", "y:y"]);
});
