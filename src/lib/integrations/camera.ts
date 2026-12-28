import { Readable } from "stream";
import { NextResponse } from "next/server";
import { describeError } from "@/lib/errors";
import { reolinkSnapshot, reolinkVideo } from "./reolink";
import { frigateLive, frigateSnapshot } from "./frigate";
import { rtspLive, rtspSnapshot } from "./rtsp";
import { tuyaSnapshot, tuyaVideo } from "./tuya-camera";
import { shellyPicture } from "./shelly";
import { logProblem } from "./log";
import type { Integration } from "./store";
import { stills } from "./video";

// Failures answer 424, never 502 or 504: proxies in front of Tiberius (Cloudflare) replace those with their own page,
// and the reason is lost.
// A camera's picture and live video, fetched through Tiberius (the browser can't reach the camera or its login).
// Used by the devices' pages and by dashboards' wall screens. device: the camera's device id (Reolink: its channel;
// Frigate: its name; Tuya: its id; a camera by its address: its id). A Shelly Wall Display's picture is its screen; it has no video.

function camera(i: Integration | null, device: string) {
  if (!i || (i.config.provider !== "reolink" && i.config.provider !== "frigate" && i.config.provider !== "rtsp" && i.config.provider !== "tuya" && i.config.provider !== "shelly")) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  const channel = Number(device);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(device) || (i.config.provider === "reolink" && !(Number.isInteger(channel) && channel >= 0 && channel <= 255)) || (i.config.provider === "rtsp" && !i.config.cameras.some(c => c.id === device))) {
    return { error: NextResponse.json({ error: "Invalid camera" }, { status: 400 }) };
  }
  return { config: i.config, channel };
}

// Which camera, for the log: one by its address has its own name
const named = (i: Integration, device: string) => `${i.name} ${i.config.provider === "rtsp" ? i.config.cameras.find(c => c.id === device)?.name : device}`;

// seen: a display's picture the asker has already (X-Picture), to be answered with a newer one
export async function cameraSnapshot(i: Integration | null, device: string, seen?: string): Promise<Response> {
  const c = camera(i, device);
  if (!c.config) return c.error!;
  try {
    const shot: { data: Buffer; type: string; number?: string } = c.config.provider === "shelly" ? await shellyPicture(i!, device, seen) : c.config.provider === "reolink" ? await reolinkSnapshot(c.config, c.channel)
      : c.config.provider === "rtsp" ? await rtspSnapshot(i!.id, c.config.cameras.find(x => x.id === device)!) : c.config.provider === "tuya" ? await tuyaSnapshot(i!, device) : await frigateSnapshot(c.config, device);
    logProblem(`${i!.id}:${device}:snapshot`, "", null);
    if (c.config.provider !== "shelly") stills.set(`${i!.id}:${device}`, { at: Date.now(), type: shot.type, data: shot.data });
    return new NextResponse(new Uint8Array(shot.data), { headers: { "Content-Type": shot.type, "Cache-Control": "no-store", ...(shot.number ? { "X-Picture": shot.number } : {}) } });
  } catch (err) {
    const message = describeError(err);
    logProblem(`${i!.id}:${device}:snapshot`, `[integration:${c.config.provider}] ${named(i!, device)} snapshot`, message);
    return NextResponse.json({ error: message }, { status: 424 });
  }
}

// The last picture of a camera, at once and without asking it: shown while its video starts. X-Taken: when it is from
export function cameraStill(i: Integration | null, device: string): Response {
  const c = camera(i, device), still = c.config && stills.get(`${i!.id}:${device}`);
  if (!c.config) return c.error!;
  return still ? new NextResponse(new Uint8Array(still.data), { headers: { "Content-Type": still.type, "Cache-Control": "no-store", "X-Taken": new Date(still.at).toISOString() } }) : new NextResponse(null, { status: 204 });
}

// HTTP-FLV (Frigate, a camera by its address: fragmented MP4) for as long as the page keeps it open, by the address's options. large=1: the sharper
// video, where the camera has one (Reolink). hevc=1: the browser plays H.265 too
export async function cameraLive(i: Integration | null, device: string, signal: AbortSignal, options: URLSearchParams): Promise<Response> {
  const c = camera(i, device);
  if (!c.config) return c.error!;
  if (c.config.provider === "shelly") return NextResponse.json({ error: "A display's screen comes as pictures" }, { status: 424 });
  const problem = `${i!.id}:${device}:live`;
  try {
    const { type, stream } = c.config.provider === "frigate" ? await frigateLive(c.config, device, signal, options.get("hevc") === "1")
      : c.config.provider === "rtsp" ? await rtspLive(i!.id, c.config.cameras.find(x => x.id === device)!, signal, options.get("hevc") === "1")
      : await (c.config.provider === "reolink" ? reolinkVideo(i!, c.channel, options.get("large") === "1") : tuyaVideo(i!, device)).join(signal);
    logProblem(problem, "", null);
    return new Response(Readable.toWeb(stream) as ReadableStream, { headers: { "Content-Type": type, "Cache-Control": "no-store" } });
  } catch (err) {
    const message = describeError(err);
    if (!signal.aborted) logProblem(problem, `[integration:${c.config.provider}] ${named(i!, device)} live`, message);
    return NextResponse.json({ error: message }, { status: 424 });
  }
}
