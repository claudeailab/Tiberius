import assert from "node:assert/strict";
import { test } from "node:test";
import { resampler } from "../src/lib/airplay/in-step";

// A tone in packets of 352 frames, as the HomePod gets it
const tone = (hz: number, frames: number) => { const b = Buffer.alloc(frames * 4); for (let i = 0; i < frames; i++) { const v = Math.round(12_000 * Math.sin(2 * Math.PI * hz * i / 44_100)); b.writeInt16LE(v, i * 4); b.writeInt16LE(-v, i * 4 + 2); } return b; };

test("44.1 kHz becomes 48 kHz without a gap, a shift or another tone", () => {
  for (const hz of [440, 9000]) {
    const convert = resampler(), whole = tone(hz, 352 * 200), parts: Buffer[] = [];
    for (let n = 0; n < 200; n++) parts.push(convert(whole.subarray(n * 1408, (n + 1) * 1408)));
    const out = Buffer.concat(parts), frames = out.length / 4;
    assert.ok(Math.abs(frames - 352 * 200 * 160 / 147) < 20, `${frames} frames`);
    let worst = 0;
    for (let i = 100; i < frames - 100; i++) worst = Math.max(worst, Math.abs(out.readInt16LE(i * 4) - 12_000 * Math.sin(2 * Math.PI * hz * i / 48_000)), Math.abs(out.readInt16LE(i * 4) + out.readInt16LE(i * 4 + 2)));
    assert.ok(worst < 40, `${hz} Hz: off by ${worst}`);
  }
});
