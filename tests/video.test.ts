import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { canHold } from "../src/lib/integrations/camera-hold";
import { flvSplitter } from "../src/lib/integrations/flv";
import type { Device } from "../src/lib/integrations/types";
import { stills, video, videos } from "../src/lib/integrations/video";

const tag = (first: number, kind: number, body: string, type = 9) => {
  const data = Buffer.concat([Buffer.from([first, kind, 0, 0, 0]), Buffer.from(body)]), head = Buffer.alloc(11), after = Buffer.alloc(4);
  head[0] = type;
  head.writeUIntBE(data.length, 1, 3);
  after.writeUInt32BE(11 + data.length);
  return Buffer.concat([head, data, after]);
};
const START = Buffer.from([0x46, 0x4c, 0x56, 1, 5, 0, 0, 0, 9, 0, 0, 0, 0]);
const setup = tag(0x17, 0, "setup"), key = (n: number) => tag(0x17, 1, `key${n}`), next = (n: number) => tag(0x27, 1, `next${n}`), sound = tag(0xaf, 1, "sound", 8);
const words = (b: Buffer) => b.toString("latin1").match(/setup2?|key\d|next\d|sound/g) ?? [];

test("a camera's FLV is cut into its parts, however its bytes arrive", () => {
  const all = Buffer.concat([START, tag(0x02, 0, "about", 18), setup, sound, key(1), next(1), sound, next(2), key(2)]);
  for (const step of [1, 7, all.length]) {
    const split = flvSplitter(), parts = [];
    for (let at = 0; at < all.length; at += step) parts.push(...split(all.subarray(at, at + step)));
    assert.deepEqual(parts.map(p => [p.kind, p.key, words(p.data).join()]), [["init", false, "setup"], ["fragment", true, "key1"], ["fragment", false, "next1"], ["fragment", false, "next2"], ["fragment", true, "key2"]]);
    assert.equal(parts[0].data.toString("latin1", 0, 3), "FLV");
  }
});

test("a camera that changes its video tells those who are watching with the next whole picture", () => {
  const split = flvSplitter();
  const parts = split(Buffer.concat([START, setup, key(1), tag(0x17, 0, "setup2"), key(2), setup, setup, key(3)]));
  assert.deepEqual(parts.filter(p => p.kind === "fragment").map(p => words(p.data).join()), ["key1", "setup2,key2", "setup,key3"]);
});

test("newer FLV names its codec, and what no page plays is refused", () => {
  const split = flvSplitter(), named = (kind: number, frame: number) => tag(0x80 | frame << 4 | kind, 0x68, "vc1");
  assert.deepEqual(split(Buffer.concat([START, named(0, 1), named(1, 1), named(3, 2)])).map(p => [p.kind, p.key]), [["init", false], ["fragment", true], ["fragment", false]]);
  assert.throws(() => flvSplitter()(Buffer.concat([START, tag(0x12, 0, "old")])));
});

const camera = (name: string) => {
  const out = new PassThrough();
  let asked = 0;
  return { out, asked: () => asked, video: () => video(name, "9:x", "flv", async signal => { asked++; signal.addEventListener("abort", () => out.destroy(), { once: true }); return out; }) };
};
// A video that ends makes its last picture with FFmpeg: over before the next test takes the clock into its hands
const settled = () => new Promise(r => setTimeout(r, 500));
const read = async (stream: NodeJS.ReadableStream) => { await new Promise(r => setImmediate(r)); return words((stream.read() as unknown as Buffer) ?? Buffer.alloc(0)).join(); };

test("who comes later starts at the last whole picture, from the same connection", async () => {
  const c = camera("9:late"), signal = new AbortController().signal, first = c.video().join(signal);
  c.out.write(Buffer.concat([START, setup, key(1), next(1), key(2), next(2)]));
  assert.equal(await read((await first).stream), "setup,key2,next2");
  const later = await c.video().join(signal);
  assert.equal(await read(later.stream), "setup,key2,next2");
  c.out.write(next(3));
  await new Promise(r => setImmediate(r));
  assert.equal(await read(later.stream), "next3");
  assert.equal(c.asked(), 1);
  c.video().stop();
  assert.equal(videos.has("9:late"), false);
  await settled();
});

test("a video nobody holds or watches ends after a while, a held one doesn't", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = camera("9:held"), v = c.video(), release = v.hold(), leave = new AbortController();
  c.out.write(Buffer.concat([START, setup, key(1)]));
  await v.ready;
  const seen = await v.join(leave.signal);
  leave.abort();
  await new Promise(r => seen.stream.on("close", r));
  for (let n = 0; n < 9; n++) { c.out.write(next(1)); await new Promise(r => setImmediate(r)); t.mock.timers.tick(15_000); }
  assert.equal(videos.has("9:held"), true);
  c.out.write(next(1));
  await new Promise(r => setImmediate(r));
  release();
  release();
  t.mock.timers.tick(15_000);
  c.out.write(next(1));
  await new Promise(r => setImmediate(r));
  assert.equal(videos.has("9:held"), true);
  t.mock.timers.tick(15_001);
  assert.equal(videos.has("9:held"), false);
  t.mock.timers.reset();
  await settled();
});

test("a camera that stops sending is let go, so it is opened again", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const c = camera("9:silent"), v = c.video();
  v.hold();
  c.out.write(Buffer.concat([START, setup, key(1)]));
  await v.ready;
  t.mock.timers.tick(20_001);
  assert.equal(videos.has("9:silent"), false);
  t.mock.timers.reset();
  await settled();
});

test("the last picture of a video that ended is kept", { skip: !!spawnSync("ffmpeg", ["-version"]).error && "no ffmpeg here" }, async () => {
  const flv = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=5", "-t", "1", "-c:v", "libx264", "-f", "flv", "pipe:1"]);
  const c = camera("9:end"), v = c.video();
  c.out.end(flv);
  await v.ready;
  for (let n = 0; n < 100 && !stills.has("9:x"); n++) await new Promise(r => setTimeout(r, 50));
  assert.equal(stills.get("9:x")?.data.readUInt16BE(0), 0xffd8);
});

test("only cameras at home with a power supply are held", () => {
  const d = (more: Partial<Device> = {}) => ({ live: true, readings: [], ...more }) as unknown as Device;
  assert.equal(canHold("rtsp", d()), true);
  assert.equal(canHold("reolink", d()), true);
  assert.equal(canHold("reolink", d({ readings: [{ key: "battery", label: "Battery", value: "80 %" }] })), false);
  assert.equal(canHold("tuya", d()), false);
  assert.equal(canHold("frigate", d()), false);
});
