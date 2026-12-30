import { shared } from "@/lib/shared";
import { describeError } from "@/lib/errors";
import { homepodSpotify } from "./homepod";
import { call, saveSpotify, searchSpotify, type ConnectDevice, type Playback } from "./spotify";
import type { Integration, SpotifyConfig } from "./store";
import type { ConnectInfo, Speaker } from "./types";

// The first time a HomePod plays Spotify it must be chosen in the Spotify app, on the same network: Spotify has no other
// sign-in for a speaker. Everything around that is done here, on the server, as the page sleeps while the phone shows
// Spotify: a song starts in the app that was just opened (its devices button needs one), and once the HomePod is
// connected the music is on it. It becomes the chosen player only when none was chosen yet.

const LONGEST = 5 * 60_000, TICK = 1000;
type On = "phone" | "computer";
interface Wait { until: number; phase: NonNullable<ConnectInfo["phase"]>; on: On }
const waits = shared("spotify connect", () => new Map<number, Wait>());

export const connectInfo = (i: Integration): ConnectInfo => ({ phase: waits.get(i.id)?.phase ?? null, speakers: homepodSpotify() });

export function startConnecting(i: Integration, on: On) {
  const had = waits.get(i.id), until = Date.now() + LONGEST;
  if (had) { Object.assign(had, { until, on }); return; }
  const w: Wait = { until, phase: "open", on };
  waits.set(i.id, w);
  connectHomePods(w, {
    pods: homepodSpotify,
    get: path => call(i, "GET", path),
    put: (path, body) => call(i, "PUT", path, body),
    song: async () => (await searchSpotify(i, "top hits")).find(s => s.kind === "playlist" || s.kind === "song")?.play.split("|")[0],
    chosen: player => saveSpotify(i, { ...(i.config as SpotifyConfig).player ? {} : { player }, removed: (i.config as SpotifyConfig).removed?.filter(n => n !== player.name) }),
    sleep: ms => new Promise(r => setTimeout(r, ms)),
  }).catch(err => console.error(`[integration:spotify] Connecting a HomePod: ${describeError(err)}`)).finally(() => waits.delete(i.id));
}

export interface Steps {
  pods: () => Speaker[];
  get: (path: string) => Promise<unknown>;
  put: (path: string, body?: unknown) => Promise<unknown>;
  song: () => Promise<string | undefined>;
  chosen: (player: { id: string; name: string }) => Promise<unknown>;
  sleep: (ms: number) => Promise<unknown>;
}

const APPS: Record<On, string[]> = { phone: ["Smartphone", "Tablet"], computer: ["Computer"] };
// The website is a player too, but it can't find speakers on the network
const isApp = (d: ConnectDevice) => !!d.id && !d.is_restricted && [...APPS.phone, ...APPS.computer].includes(d.type) && !/^web player/i.test(d.name);

export async function connectHomePods(w: Wait, s: Steps) {
  const waiting = () => s.pods().filter(p => p.state === "pair" || p.state === "wait").map(p => p.name);
  const list = async () => (await s.get("/me/player/devices") as { devices?: ConnectDevice[] } | null)?.devices ?? [];
  const playing = async () => { const p = await s.get("/me/player") as Playback | null; return p?.is_playing ? p : null; };
  // Spotify not answering for a moment isn't the end: choosing the HomePod in the app works all the same
  const quiet = <T>(p: Promise<T>) => p.catch(() => null);

  let open = waiting();
  const before = new Set((await quiet(list()) ?? []).map(d => d.id));
  for (let n = 0; open.length && Date.now() < w.until; n++) {
    const still = waiting(), ready = s.pods().filter(p => p.state === "ready" && open.includes(p.name));
    for (const p of ready) await quiet(moveTo(p.name));
    open = [...new Set([...still, ...open.filter(name => !ready.some(r => r.name === name))])];
    if (!open.length) break;
    // The app comes into Spotify's list a few seconds after it opens. One that was there already counts once no other came
    if (w.phase === "open" && n % 3 === 2) {
      if (await quiet(playing())) w.phase = "playing";
      else {
        const apps = (await quiet(list()) ?? []).filter(isApp), old = apps.filter(d => APPS[w.on].includes(d.type));
        const app = apps.find(d => !before.has(d.id)) ?? (n > 6 ? old.find(d => d.is_active) ?? (old.length === 1 ? old[0] : undefined) : undefined);
        if (app) w.phase = await quiet(start(app.id!)) ? "playing" : "press";
      }
    }
    await s.sleep(TICK);
  }

  // What played last goes on; an app that has nothing to go on with gets a song
  async function start(id: string) {
    const on = async () => { for (let n = 0; n < 3; n++) { await s.sleep(TICK); if (await quiet(playing())) return true; } return false; };
    await quiet(s.put(`/me/player/play?device_id=${id}`));
    if (await on()) return true;
    const uri = await s.song();
    if (!uri) return false;
    await s.put(`/me/player/play?device_id=${id}`, uri.includes(":track:") ? { uris: [uri] } : { context_uri: uri });
    return on();
  }

  // Spotify moves the music itself when a speaker is chosen in its app. When it didn't, it is moved
  async function moveTo(name: string) {
    let saved = false;
    for (let n = 0; n < 12; n++) {
      const pod = (await quiet(list()) ?? []).find(d => d.id && d.name === name);
      if (pod) {
        if (!saved) { await s.chosen({ id: pod.id!, name }); saved = true; }
        if (pod.is_active) return;
        if (n >= 3) { await s.put("/me/player", { device_ids: [pod.id], play: true }); return; }
      }
      await s.sleep(TICK);
    }
  }
}
