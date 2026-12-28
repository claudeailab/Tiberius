import { listDashboards } from "@/lib/dashboards/store";
import { describeError } from "@/lib/errors";
import { shared } from "@/lib/shared";
import { canHold } from "./camera-hold";
import { devices } from "./hub";
import { logProblem } from "./log";
import { reolinkVideo } from "./reolink";
import { rtspHeld } from "./rtsp";
import { getIntegration } from "./store";
import { type Video } from "./video";

// The cameras on dashboards are held open, so a dashboard shows them at once: a video that is opened first waits for the
// camera's next whole picture, up to 10 seconds. Only cameras on the home's own network with a power supply, and not
// those whose card says otherwise. One that doesn't answer is asked again less and less often.

const EVERY = 30_000, LATEST = 15 * 60_000;
interface Held { video: Video; release: () => void }
const g = shared("cameras held", () => ({ held: new Map<string, Held>(), waits: new Map<string, { until: number; wait: number }>(), timer: null as ReturnType<typeof setInterval> | null }));

async function check() {
  const wanted = new Set((await listDashboards()).flatMap(d => d.layout.pages).flatMap(p => p.cards).flatMap(c => c.type === "camera" && c.ready !== false && c.entity ? [`${c.entity.integrationId}:${c.entity.deviceId}`] : []));
  for (const [key, h] of g.held) if (!wanted.has(key)) { h.release(); g.held.delete(key); }
  for (const key of g.waits.keys()) if (!wanted.has(key)) g.waits.delete(key);
  await Promise.all([...wanted].map(async key => {
    const [id, device] = [Number(key.slice(0, key.indexOf(":"))), key.slice(key.indexOf(":") + 1)];
    const known = devices(id)?.devices.find(d => d.id === device), i = await getIntegration(id), before = g.held.get(key);
    if (!i || !known || !canHold(i.config.provider, known)) { before?.release(); g.held.delete(key); return; }
    const waits = g.waits.get(key);
    if (!known.online || (waits && waits.until > Date.now())) return;
    try {
      const camera = i.config.provider === "rtsp" ? i.config.cameras.find(c => c.id === device) : null;
      const video = i.config.provider === "reolink" ? reolinkVideo(i, Number(device)) : camera ? await rtspHeld(id, camera) : null;
      if (before && before.video !== video) { before.release(); g.held.delete(key); }   // it ended, or its address changed
      if (!video || g.held.has(key)) return;
      g.held.set(key, { video, release: video.hold() });
      await video.ready;
      g.waits.delete(key);
      logProblem(`${key}:held`, "", null);
    } catch (err) {
      const wait = Math.min(LATEST, (waits?.wait ?? EVERY) * 2);
      g.waits.set(key, { until: Date.now() + wait, wait });
      logProblem(`${key}:held`, `[integration:${i.config.provider}] ${known.name} isn't kept ready`, describeError(err));
    }
  }));
}

export function keepCamerasReady() {
  if (g.timer) return;
  let busy = false;
  const look = () => {
    if (busy) return;
    busy = true;
    check().catch(err => console.error(`[cameras] not looked at: ${describeError(err)}`)).finally(() => { busy = false; });
  };
  g.timer = setInterval(look, EVERY);
  for (const soon of [3_000, 8_000, 15_000]) setTimeout(look, soon);   // after a start the devices are still being read
}
