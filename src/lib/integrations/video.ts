import { PassThrough, type Readable } from "stream";
import { shared } from "@/lib/shared";
import { ffmpeg, started } from "./ffmpeg";
import { flvSplitter } from "./flv";
import { splitter, typeOf } from "./fmp4";

// A camera's video, given to everyone who looks at it. The camera sends it once, however many screens show it. What came
// since its last whole picture is kept, so who comes later sees something at once: a camera sends a whole picture only
// every few seconds. A camera on a dashboard is held (camera-ready.ts): its video is there before anyone looks.

const LINGER = 30_000;                 // another page, or the next picture, finds the video still open
const BEHIND = 16 * 1024 * 1024;       // more unsent than this: the page isn't keeping up
const FIRST = 20_000, SILENT = 20_000; // no whole picture at the start, or nothing at all later: the camera is gone

const FORMATS = {
  mp4: { split: splitter, type: typeOf },
  flv: { split: flvSplitter, type: () => "video/x-flv" },
};

export interface Live { type: string; stream: Readable }
export interface Video { playing: boolean; ready: Promise<void>; stop: () => void; hold: () => () => void; join: (signal: AbortSignal) => Promise<Live> }
export const videos = shared("camera videos", () => new Map<string, Video>());

// The last picture of each camera ("integration:device"), shown while its video starts
export interface Still { at: number; type: string; data: Buffer }
export const stills = shared("camera stills", () => new Map<string, Still>());

// The video under this key (it begins with the integration's id), opened when it isn't there. begin: asks the camera, until the signal ends it
export function video(key: string, still: string, format: keyof typeof FORMATS, begin: (signal: AbortSignal) => Promise<Readable>): Video {
  const there = videos.get(key);
  if (there) return there;
  const viewers = new Set<PassThrough>(), split = FORMATS[format].split(), gone = new AbortController();
  let init: Buffer | null = null, type = "", since: Buffer[] = [], size = 0, using = 0, over = false;
  let idle: ReturnType<typeof setTimeout> | undefined, slow: ReturnType<typeof setTimeout> | undefined;
  const rest = () => { clearTimeout(idle); if (!over && !viewers.size && !using) idle = setTimeout(v.stop, LINGER); };
  const need = () => { using++; clearTimeout(idle); let on = true; return () => { if (on) { on = false; using--; rest(); } }; };
  const end = () => {
    if (over) return;
    over = true;
    v.playing = false;
    clearTimeout(idle);
    clearTimeout(slow);
    if (videos.get(key) === v) videos.delete(key);
    for (const s of viewers) s.end();
    gone.abort();
    if (init && since.length) toJpeg(format, Buffer.concat([init, since[0]])).then(data => { if (data.length) stills.set(still, { at: Date.now(), type: "image/jpeg", data }); }, () => {});
  };
  const v: Video = {
    playing: false,
    stop: () => gone.abort(),
    ready: begin(gone.signal).then(out => new Promise<void>((ok, no) => {
      const finish = (why: string) => { no(new Error(why)); out.destroy(); end(); };
      const wait = (ms: number, why: string) => { clearTimeout(slow); slow = setTimeout(() => finish(why), ms); };
      out.once("close", () => finish("the stream ended"));
      out.on("error", () => finish("the stream ended"));
      if (gone.signal.aborted) return finish("the stream ended");
      gone.signal.addEventListener("abort", () => finish("the stream ended"), { once: true });
      wait(FIRST, "The camera sent no picture");
      out.on("data", (chunk: Buffer) => {
        try {
          for (const p of split(chunk)) {
            if (p.kind === "init") { init = p.data; type = FORMATS[format].type(p.data); continue; }
            if (p.key) { since = []; size = 0; }
            if (p.key || since.length) { since.push(p.data); size += p.data.length; }
            if (size > BEHIND) { since = []; size = 0; }
            for (const s of viewers) { s.write(p.data); if (s.writableLength > BEHIND) s.destroy(); }
            if (p.key && init && !v.playing) { v.playing = true; ok(); }
          }
          if (v.playing) wait(SILENT, "The camera stopped sending");
        } catch (err) { finish((err as Error).message); }
      });
    })),
    hold: need,
    join: async signal => {
      const done = need();
      try {
        await v.ready;
        signal.throwIfAborted();
        if (over) throw new Error("the stream ended");
        const s = new PassThrough(), left = () => s.destroy();
        const leave = () => { signal.removeEventListener("abort", left); if (viewers.delete(s)) rest(); };
        s.write(init!);
        for (const part of since) s.write(part);
        viewers.add(s);
        signal.addEventListener("abort", left);
        s.on("close", leave);
        s.on("error", leave);
        return { type, stream: s };
      } finally { done(); }
    },
  };
  v.ready.catch(end);
  videos.set(key, v);
  return v;
}

// The first picture of a piece of video
export async function toJpeg(format: keyof typeof FORMATS, input: Buffer | Readable): Promise<Buffer> {
  const run = ffmpeg(["-f", format, "-i", "pipe:0"], ["-frames:v", "1", "-vf", "scale='min(1280,iw)':-2", "-q:v", "4", "-f", "mjpeg"]);
  if (Buffer.isBuffer(input)) run.child.stdin!.end(input);
  else { input.on("error", () => {}); input.pipe(run.child.stdin!); }
  try {
    await started(run);
    const chunks: Buffer[] = [];
    for await (const chunk of run.out) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  } finally { run.child.kill("SIGKILL"); }
}

// An integration deleted, or its login changed: nothing more from the old one
export function forgetVideos(integrationId: number, keep: (key: string) => boolean = () => false) {
  for (const [key, v] of videos) if (key.startsWith(`${integrationId}:`) && !keep(key)) v.stop();
}
export function forgetStills(integrationId: number) {
  for (const key of stills.keys()) if (key.startsWith(`${integrationId}:`)) stills.delete(key);
}
