import { getRawSetting, setRawSetting } from "@/lib/encryption";
import { describeError } from "@/lib/errors";
import { shared } from "@/lib/shared";
import { canHold, missed, type Missed } from "./camera-hold";
import { devices } from "./hub";
import { logProblem } from "./log";
import { reolinkVideo } from "./reolink";
import { rtspHeld } from "./rtsp";
import { listIntegrations } from "./store";
import { type Video } from "./video";

// Every camera is held open, so its video is there at once wherever it is opened: one that is opened first waits for the
// camera's next whole picture, up to 10 seconds. Only cameras on the home's own network with a power supply, and not
// those told otherwise on their page. One that doesn't answer is asked again less and less often.

const EVERY = 30_000;
interface Held { video: Video; release: () => void }
const g = shared("cameras held", () => ({ held: new Map<string, Held>(), waits: new Map<string, Missed>(), timer: null as ReturnType<typeof setInterval> | null, busy: false, again: false }));

// Those that open only when someone looks ("integration:device")
const RESTING = "cameras_resting";
const resting = async () => JSON.parse(await getRawSetting(RESTING) || "[]") as string[];
export const heldReady = async (integrationId: number, deviceId: string) => !(await resting()).includes(`${integrationId}:${deviceId}`);
export async function setReady(cameras: string[], ready: boolean) {
  const others = (await resting()).filter(k => !cameras.includes(k));
  await setRawSetting(RESTING, JSON.stringify(ready ? others : [...others, ...cameras]));
  look();
}
export async function forgetReady(integrationId: number) {
  const all = await resting(), left = all.filter(k => !k.startsWith(`${integrationId}:`));
  if (left.length < all.length) await setRawSetting(RESTING, JSON.stringify(left));
}

async function check() {
  const off = new Set(await resting());
  const wanted = new Map((await listIntegrations()).flatMap(i => (devices(i.id)?.devices ?? []).filter(d => canHold(i.config.provider, d) && !off.has(`${i.id}:${d.id}`)).map(known => [`${i.id}:${known.id}`, { i, known }] as [string, { i: typeof i; known: typeof known }])));
  for (const [key, h] of g.held) if (!wanted.has(key)) { h.release(); g.held.delete(key); }
  for (const key of g.waits.keys()) if (!wanted.has(key)) g.waits.delete(key);
  await Promise.all([...wanted].map(async ([key, { i, known }]) => {
    const id = i.id, device = known.id, before = g.held.get(key);
    const waits = g.waits.get(key);
    if (!known.online || (waits && waits.until > Date.now())) return;
    try {
      const camera = i.config.provider === "rtsp" ? i.config.cameras.find(c => c.id === device) : null;
      const video = i.config.provider === "reolink" ? reolinkVideo(i, Number(device)) : camera ? await rtspHeld(id, camera) : null;
      if (before && before.video !== video) { before.release(); g.held.delete(key); }   // it ended, or its address changed
      if (!video || g.held.has(key)) return;
      g.held.set(key, { video, release: video.hold() });
      await video.ready;
      if (g.waits.get(key)?.told) console.log(`[integration:${i.config.provider}] ${known.name}: its video starts at once again`);
      g.waits.delete(key);
      logProblem(`${key}:held`, "", null);
    } catch (err) {
      const now = missed(waits);
      g.waits.set(key, now);
      if (now.told) logProblem(`${key}:held`, `[integration:${i.config.provider}] ${known.name}: its video can't be kept open, so it starts a few seconds later. It is tried again by itself`, describeError(err));
    }
  }));
}

// One look at a time; asked for during one, another follows it
function look() {
  if (g.busy) { g.again = true; return; }
  g.busy = true;
  check().catch(err => console.error(`[cameras] not looked at: ${describeError(err)}`)).finally(() => { g.busy = false; if (g.again) { g.again = false; look(); } });
}

export function keepCamerasReady() {
  if (g.timer) return;
  g.timer = setInterval(look, EVERY);
  for (const soon of [3_000, 8_000, 15_000]) setTimeout(look, soon);   // after a start the devices are still being read
}
