import type { Part } from "./fmp4";

// Flash video, as Reolink cameras and FFmpeg send it: cut into its parts like fragmented MP4 (fmp4.ts), so that one
// stream serves several viewers. Only the picture is kept: no page here plays the sound.

const HEADER = Buffer.from([0x46, 0x4c, 0x56, 1, 1, 0, 0, 0, 9, 0, 0, 0, 0]);   // "FLV", version 1, video only
const TAG = 11, VIDEO = 9, AVC = 7, HEVC = 12;
const NEWER = 0x80;   // Enhanced RTMP: the codec by its name, and the kind of packet where the codec's number was

export function flvSplitter() {
  let kept: Buffer = Buffer.alloc(0), begun = false, setup: Buffer | null = null, changed: Buffer | null = null;
  return (chunk: Buffer): Part[] => {
    const b = kept.length ? Buffer.concat([kept, chunk]) : chunk, parts: Part[] = [];
    let at = 0;
    if (!begun) {
      if (b.length < 9) { kept = b; return parts; }
      if (b.toString("latin1", 0, 3) !== "FLV") throw new Error("the video couldn't be read");
      if (b.length < b.readUInt32BE(5) + 4) { kept = b; return parts; }
      at = b.readUInt32BE(5) + 4;
      begun = true;
    }
    while (at + TAG <= b.length) {
      const size = TAG + b.readUIntBE(at + 1, 3) + 4;
      if (at + size > b.length) break;
      const tag = b.subarray(at, at + size);
      at += size;
      if ((tag[0] & 31) !== VIDEO || size < TAG + 6) continue;
      const newer = !!(tag[TAG] & NEWER), kind = newer ? tag[TAG] & 15 : tag[TAG + 1];
      if (!newer && ![AVC, HEVC].includes(tag[TAG] & 15)) throw new Error("no page plays this kind of video");
      if (kind === 0) {
        // How the pictures that follow are made; another one later: the camera changed its video
        const next = Buffer.from(tag);
        if (setup && !setup.subarray(TAG).equals(next.subarray(TAG))) changed = next;
        setup = next;
        parts.push({ kind: "init", data: Buffer.concat([HEADER, next]), key: false });
      } else if (kind === 1 || (newer && kind === 3)) {
        const key = (tag[TAG] >> 4 & 7) === 1;
        parts.push({ kind: "fragment", data: changed && key ? Buffer.concat([changed, tag]) : Buffer.from(tag), key });
        if (key) changed = null;
      }
    }
    kept = Buffer.from(b.subarray(at));
    return parts;
  };
}
