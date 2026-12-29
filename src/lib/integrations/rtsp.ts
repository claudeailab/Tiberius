import { answered } from "./answers";
import crypto from "crypto";
import net from "net";
import tls from "tls";
import { describeError } from "@/lib/errors";
import { shared } from "@/lib/shared";
import { ffmpeg, started, TO_H264, type Run } from "./ffmpeg";
import { logProblem } from "./log";
import type { Integration, RtspCamera, RtspConfig } from "./store";
import type { Device, DeviceReport } from "./types";
import { forgetVideos, toJpeg, video, videos, type Live, type Video } from "./video";

// Any camera with an RTSP address, without a camera server in between. As little work as possible:
// - The camera sends its video once, however many screens show it (video.ts), and only while one does or a dashboard has it.
// - The video goes on as it came (H.264, and H.265 where the browser plays it): it is packed for the browser, not converted.
// - Whether the camera is there is asked with a few hundred bytes, no video; not at all while its video plays.

const PICTURE_AGE = 30_000, PICTURE_AGE_PLAYING = 4_000;   // a picture needs the camera's stream: taken seldom unless it plays anyway

// ---- Is it there, and what does it send ----

class Unreachable extends Error {}   // no answer at all; a refusal is one

type Answer = { status: number; headers: Map<string, string>; body: string };
const md5or = (algorithm: string) => (text: string) => crypto.createHash(/sha-?256/i.test(algorithm) ? "sha256" : "md5").update(text).digest("hex");

function authorization(challenge: string, c: RtspCamera): string {
  if (!/^digest/i.test(challenge)) return `Basic ${Buffer.from(`${c.username}:${c.password}`).toString("base64")}`;
  const of = (name: string) => challenge.match(new RegExp(`[\\s,]${name}="?([^",]*)"?`, "i"))?.[1] ?? "";
  const hash = md5or(of("algorithm")), qop = /auth/.test(of("qop")), cnonce = crypto.randomBytes(8).toString("hex");
  const a = hash(`${c.username}:${of("realm")}:${c.password}`), b = hash(`DESCRIBE:${c.url}`);
  const response = hash(qop ? `${a}:${of("nonce")}:00000001:${cnonce}:auth:${b}` : `${a}:${of("nonce")}:${b}`);
  return `Digest username="${c.username}", realm="${of("realm")}", nonce="${of("nonce")}", uri="${c.url}", response="${response}"`
    + (of("algorithm") ? `, algorithm=${of("algorithm")}` : "") + (of("opaque") ? `, opaque="${of("opaque")}"` : "") + (qop ? `, qop=auth, nc=00000001, cnonce="${cnonce}"` : "");
}

// RTSP's DESCRIBE: what the camera would send, in words. Nothing is played
function describe(c: RtspCamera): Promise<Answer> {
  const u = new URL(c.url.replace(/^rtsp/, "http")), secure = c.url.startsWith("rtsps:"), port = Number(c.url.match(/^rtsps?:\/\/[^/]*:(\d+)/)?.[1]) || (secure ? 322 : 554);
  return new Promise((resolve, reject) => {
    const socket = secure ? tls.connect({ host: u.hostname, port, rejectUnauthorized: false }) : net.connect(port, u.hostname);
    let got = "", asked = 0;
    const end = (err: Error | null, a?: Answer) => { clearTimeout(slow); socket.destroy(); if (err) reject(err); else resolve(a!); };
    const slow = setTimeout(() => end(new Unreachable("The camera doesn't answer at this address")), 6_000);
    const ask = (auth?: string) => socket.write(`DESCRIBE ${c.url} RTSP/1.0\r\nCSeq: ${++asked}\r\nUser-Agent: Tiberius\r\nAccept: application/sdp\r\n${auth ? `Authorization: ${auth}\r\n` : ""}\r\n`);
    socket.once(secure ? "secureConnect" : "connect", () => ask());
    socket.on("error", (err: NodeJS.ErrnoException) => end(new Unreachable(err.code === "ECONNREFUSED" ? `The camera takes no RTSP connection on port ${port} (is RTSP turned on in the camera?)` : `The camera can't be reached (${err.code ?? err.message})`)));
    socket.on("close", () => end(new Unreachable("The camera closed the connection")));
    socket.on("data", (d: Buffer) => {
      got += d.toString("latin1");
      const split = got.indexOf("\r\n\r\n");
      if (got.length > 200_000) return end(new Error("This isn't an RTSP camera"));
      if (split < 0) return;
      const [first, ...lines] = got.slice(0, split).split("\r\n");
      const status = Number(first.match(/^RTSP\/\d\.\d (\d{3})/)?.[1]);
      if (!status) return end(new Error("This isn't an RTSP camera"));
      const headers = new Map<string, string>();
      for (const l of lines) {
        const [, name, value] = l.match(/^([^:]+):\s*(.*)$/) ?? [];
        // A camera may offer several logins: Digest is the one that doesn't send the password
        if (name && !(headers.has(name.toLowerCase()) && !/^digest/i.test(value))) headers.set(name.toLowerCase(), value);
      }
      const length = Number(headers.get("content-length")) || 0, body = got.slice(split + 4);
      if (body.length < length) return;
      got = body.slice(length);
      if (status === 401 && asked === 1 && (c.username || c.password)) return void ask(authorization(headers.get("www-authenticate") ?? "", c));
      end(null, { status, headers, body: body.slice(0, length) });
    });
  });
}

// Everything the camera says about its stream (SDP, RFC 8866), without playing it
export interface StreamAbout { codec: string; size?: string; fps?: string; sound?: string; more: DeviceReport["more"] }
const SOUNDS: Record<string, string> = { "MPEG4-GENERIC": "AAC", "MP4A-LATM": "AAC", PCMA: "G.711 A-law", PCMU: "G.711 µ-law", OPUS: "Opus", MPA: "MP3" };
const FIXED: Record<string, string> = { 0: "PCMU/8000", 8: "PCMA/8000", 14: "MPA/90000", 26: "JPEG/90000" };   // these may go without an rtpmap

export function streamAbout(sdp: string, server?: string): StreamAbout | null {
  const [head, ...parts] = sdp.split(/\r?\n(?=m=)/), map = (m: string) => m.match(/a=rtpmap:\d+\s+(\S+)/i)?.[1] ?? FIXED[m.match(/^m=\w+ \S+ \S+ (\d+)/)?.[1] ?? ""];
  const video = parts.find(m => m.startsWith("m=video"));
  if (!video) return null;
  const codec = map(video)?.split("/")[0].toUpperCase() ?? "?", sps = video.match(codec === "H265" ? /sprop-sps=([^;,\s]+)/i : /sprop-parameter-sets=([^;,\s]+)/i)?.[1];
  const said = video.match(/a=framesize:\d+\s+(\d+)-(\d+)/i) ?? video.match(/a=x-dimensions:\s*(\d+)\s*,\s*(\d+)/i), size = said ? { width: Number(said[1]), height: Number(said[2]) } : sps ? sizeOf(Buffer.from(sps, "base64"), codec) : null;
  const rate = Number(video.match(/a=framerate:\s*([\d.]+)/i)?.[1] ?? video.match(/a=x-framerate:\s*([\d.]+)/i)?.[1]);
  const sounds = parts.filter(m => m.startsWith("m=audio")).flatMap(m => { const [name, hz] = map(m)?.split("/") ?? []; return name ? `${SOUNDS[name.toUpperCase()] ?? name}${Number(hz) ? `, ${Number(hz) / 1000} kHz` : ""}` : []; });
  const name = head.match(/^s=(.*)$/m)?.[1].trim();
  const more = [["Stream name", name && name !== "-" ? name : undefined], ["Camera's server", server?.trim()], ["Also sends", parts.some(m => m.startsWith("m=application")) ? "Data about the picture (ONVIF metadata)" : undefined], ["Highest bit rate", Number(video.match(/b=AS:(\d+)/)?.[1]) ? `${video.match(/b=AS:(\d+)/)![1]} kbps` : undefined]]
    .flatMap(([label, value]) => value && !/:\/\/[^/\s]*@/.test(value) ? [{ label: label!, value: shownAddress(value) }] : []);
  return { codec, ...(size ? { size: `${size.width}×${size.height}` } : {}), ...(rate > 0 ? { fps: `${Math.round(rate * 100) / 100} fps` } : {}), ...(sounds.length ? { sound: [...new Set(sounds)].join("; ") } : {}), more };
}

// The picture's size from the stream's parameters (H.264 7.3.2.1.1, H.265 7.3.2.2.1)
function sizeOf(nal: Buffer, codec: string): { width: number; height: number } | null {
  const b: number[] = [];
  for (let n = 0; n < nal.length; n++) if (!(nal[n] === 3 && n > 1 && !nal[n - 1] && !nal[n - 2])) b.push(nal[n]);   // a 3 after two zeros is only there to keep them apart
  let at = (codec === "H265" ? 2 : 1) * 8;
  const bit = () => { if (at >= b.length * 8) throw new Error("too short"); return b[at >> 3] >> 7 - (at++ & 7) & 1; };
  const bits = (n: number) => { let v = 0; while (n--) v = v * 2 + bit(); return v; };
  const ue = () => { let zeros = 0; while (!bit()) if (++zeros > 32) throw new Error("not a number"); return 2 ** zeros - 1 + bits(zeros); };
  const se = () => { const v = ue(); return v % 2 ? (v + 1) / 2 : -v / 2; };
  const cut = (width: number, height: number, x: number, y: number) => { const [l, r, t, d] = bit() ? [ue(), ue(), ue(), ue()] : [0, 0, 0, 0]; return { width: width - (l + r) * x, height: height - (t + d) * y }; };
  const real = (s: { width: number; height: number }) => s.width >= 16 && s.height >= 16 && s.width <= 16384 && s.height <= 16384 ? s : null;
  try {
    if (codec === "H265") {
      bits(4);
      const layers = bits(3);
      bits(1 + 96);
      const has = Array.from({ length: layers }, () => [bit(), bit()]);
      if (layers) bits(2 * (8 - layers));
      for (const [profile, level] of has) bits(profile * 88 + level * 8);
      ue();
      const chroma = ue();
      if (chroma === 3) bit();
      const width = ue(), height = ue();
      return real(cut(width, height, chroma === 1 || chroma === 2 ? 2 : 1, chroma === 1 ? 2 : 1));
    }
    if (codec !== "H264") return null;
    const profile = bits(8);
    bits(16);
    ue();
    let chroma = 1;
    if ([100, 110, 122, 244, 44, 83, 86, 118, 128].includes(profile)) {
      chroma = ue();
      if (chroma === 3) bit();
      ue(); ue(); bit();
      if (bit()) for (let n = 0; n < (chroma === 3 ? 12 : 8); n++) if (bit()) for (let k = 0, next = 8, last = 8; k < (n < 6 ? 16 : 64) && next; k++) { next = (last + se() + 256) % 256; last = next || last; }
    }
    ue();
    const order = ue();
    if (order === 0) ue();
    else if (order === 1) { bit(); se(); se(); for (let n = ue(); n > 0; n--) se(); }
    ue(); bit();
    const width = (ue() + 1) * 16, units = ue() + 1, frames = bit();
    if (!frames) bit();
    bit();
    const y = 2 - frames;
    return real(cut(width, units * 16 * y, chroma === 1 || chroma === 2 ? 2 : 1, (chroma === 1 ? 2 : 1) * y));
  } catch { return null; }
}

async function aboutOf(c: RtspCamera): Promise<StreamAbout> {
  const { status, headers, body } = await describe(c);
  if (status === 401 || status === 403) throw new Error(c.username || c.password ? "The camera refused the username or password" : "The camera wants a username and password");
  if (status === 404) throw new Error("The camera has no stream at this address: check the part after the IP address");
  if (status !== 200) throw new Error(`The camera refused the stream (RTSP ${status})`);
  const about = streamAbout(body, headers.get("server"));
  if (!about) throw new Error("This stream has no video");
  return about;
}

const abouts = shared("rtsp abouts", () => new Map<string, StreamAbout>());   // by stream key: what the camera said last
const keyOf = (id: number, c: RtspCamera) => `${id}:${crypto.createHash("sha256").update(`${c.url}\n${c.username}\n${c.password}`).digest("base64url")}`;
const WORDS: Record<string, string> = { H264: "H.264", H265: "H.265", JPEG: "MJPEG" };

// Why a camera isn't there now, by integration and camera
const problems = shared("rtsp problems", () => new Map<string, string>());
export const cameraProblem = (integrationId: number, cameraId: string) => problems.get(`${integrationId}:${cameraId}`);

export async function listRtsp(i: Integration, c: RtspConfig): Promise<Device[]> {
  // A camera removed, or its address or login changed: what plays from the old one ends
  const keys = c.cameras.map(x => keyOf(i.id, x));
  forgetVideos(i.id, k => keys.some(key => k.startsWith(key)));
  return Promise.all(c.cameras.map(async (x, n): Promise<Device> => {
    const key = keys[n], at = `${i.id}:${x.id}`;
    // One that isn't there is offline, and its page says why: the others go on
    if (videos.get(key)?.playing) problems.delete(at);
    else {
      try {
        // One lost answer isn't a camera gone offline: asked once more before it is said
        abouts.set(key, await aboutOf(x).catch(async err => {
          if (!(err instanceof Unreachable) || problems.has(at)) throw err;
          await new Promise(r => setTimeout(r, 2_000));
          return aboutOf(x);
        }));
        problems.delete(at);
      }
      catch (err) { problems.set(at, describeError(err)); }
    }
    const about = abouts.get(key), problem = problems.get(at);
    logProblem(`${at}:there`, `[integration:rtsp] ${x.name}`, problem ?? null);
    const device: Device = {
      id: x.id, name: x.name, kind: "camera", online: !problem, via: "local", ip: new URL(x.url.replace(/^rtsp/, "http")).hostname, live: "mp4", controls: [], readings: [],
      details: [{ label: "Stream", value: shownAddress(x.url) }, ...(about ? [{ label: "Video", value: WORDS[about.codec] ?? about.codec }] : []), ...([["Resolution", about?.size], ["Frame rate", about?.fps], ["Sound", about?.sound]] as const).flatMap(([label, value]) => value ? [{ label, value }] : []), ...(problem ? [{ label: "Connection", value: problem }] : [])],
      report: { more: about?.more ?? [], missed: [
        ...["Model and firmware", "Motion", "Pan, tilt and zoom"].map(what => ({ what, why: "Tiberius reads only the picture stream of a camera added by its address" })),
        ...(about ? [["Resolution", about.size], ["Frame rate", about.fps]].filter(([, v]) => !v).map(([what]) => ({ what: what!, why: "The camera doesn't say it when asked about its stream" })) : []),
      ] },
    };
    answered(device);
    return device;
  }));
}

// ---- The video ----

const MP4 = ["-f", "mp4", "-movflags", "empty_moov+default_base_moof+frag_every_frame", "-flush_packets", "1"];
// Many cameras' clocks jump (they set their time): each picture follows the one before by the camera's clock while that
// makes sense, else by a 15th of a second. Otherwise the video would stand still until the clock comes round
const STEP = "if(between(DTS-PREV_INDTS,0.005/TB,2/TB),DTS-PREV_INDTS,1/15/TB)", NEXT = `if(isnan(PREV_OUTDTS),0,PREV_OUTDTS+${STEP})`;
const STEADY = ["-bsf:v", `setts=dts='${NEXT}':pts='${NEXT}+max(PTS-DTS,0)'`];

// FFmpeg's video once it comes, until the signal ends it
async function outOf(run: Run, signal: AbortSignal) {
  signal.addEventListener("abort", () => run.child.kill("SIGKILL"), { once: true });
  await started(run, signal);
  return run.out;
}

const copied = (codec: string) => codec === "H264" || codec === "H265";
function direct(c: RtspCamera, codec: string, signal: AbortSignal) {
  const address = c.username || c.password ? c.url.replace("://", `://${encodeURIComponent(c.username)}:${encodeURIComponent(c.password)}@`) : c.url;
  // The address goes in on standard input, as a list of one: a program's arguments can be read by everyone on the machine
  const run = ffmpeg(["-f", "concat", "-safe", "0", "-protocol_whitelist", "pipe,rtsp,rtsps,rtp,tcp,tls,udp,crypto", "-analyzeduration", "1000000", "-i", "pipe:0"],
    [...(copied(codec) ? ["-c:v", "copy", ...(codec === "H265" ? ["-tag:v", "hvc1"] : []), ...STEADY] : TO_H264), ...MP4]);
  run.child.stdin!.end(["ffconcat version 1.0", `file '${address.replace(/[\r\n]/g, "").replace(/'/g, "'\\''")}'`,
    "option rtsp_transport tcp", "option allowed_media_types video", "option timeout 10000000", "option analyzeduration 1000000", ""].join("\n"));
  return outOf(run, signal);
}

// A stream's address as its page shows it: some cameras have their login in it ("?user=alex&password=…", "/user=alex_password=…")
export const shownAddress = (url: string) => url.replace(/((?:user(?:name)?|usr|login|pass(?:word|wd)?|pwd|pw|token|auth|key)=)([^&/?_]+)/gi, "$1•••");

// The video as it comes
async function rtspVideo(id: number, c: RtspCamera): Promise<{ codec: string; key: string; own: Video }> {
  const key = keyOf(id, c), about = abouts.get(key) ?? await aboutOf(c), { codec } = about;
  abouts.set(key, about);
  return { codec, key, own: video(key, `${id}:${c.id}`, "mp4", signal => direct(c, codec, signal)) };
}

// To be held open for a dashboard; null: its video has to be converted all the time, too much work while nobody looks
export async function rtspHeld(id: number, c: RtspCamera): Promise<Video | null> {
  const about = abouts.get(keyOf(id, c)) ?? await aboutOf(c);
  return copied(about.codec) ? (await rtspVideo(id, c)).own : null;
}

// hevc: the browser plays H.265. One that doesn't gets it converted, once for all of those, from the same connection to the camera
export async function rtspLive(id: number, c: RtspCamera, signal: AbortSignal, hevc: boolean): Promise<Live> {
  const { codec, key, own } = await rtspVideo(id, c);
  if (codec !== "H265" || hevc) return own.join(signal);
  return video(`${key}:h264`, `${id}:${c.id}`, "mp4", async gone => {
    const { stream } = await own.join(gone), run = ffmpeg(["-f", "mp4", "-i", "pipe:0"], [...TO_H264, ...MP4]);
    stream.on("error", () => {});
    stream.pipe(run.child.stdin!);
    return outOf(run, gone);
  }).join(signal);
}

const pictures = shared("rtsp pictures", () => new Map<string, { at: number; value: Promise<Buffer> }>());

// The last whole picture of the stream (opened for it when nothing plays), as a JPEG
export async function rtspSnapshot(id: number, c: RtspCamera): Promise<{ type: string; data: Buffer }> {
  const key = keyOf(id, c);
  let kept = pictures.get(key);
  if (!kept || Date.now() - kept.at > (videos.get(key)?.playing ? PICTURE_AGE_PLAYING : PICTURE_AGE)) {
    for (const [k, p] of pictures) if (Date.now() - p.at > PICTURE_AGE) pictures.delete(k);
    kept = { at: Date.now(), value: take(id, c) };
    kept.value.catch(() => {});
    pictures.set(key, kept);
  }
  return { type: "image/jpeg", data: await kept.value };
}

async function take(id: number, c: RtspCamera): Promise<Buffer> {
  const done = new AbortController(), { stream } = await rtspLive(id, c, done.signal, true);
  try { return await toJpeg("mp4", stream); }
  finally { done.abort(); }
}

export function forgetRtsp(id: number) {
  for (const all of [abouts, pictures, problems]) for (const k of all.keys()) if (k.startsWith(`${id}:`)) all.delete(k);
}
