import { Room, closeRoom, openRoom } from "@/lib/airplay/in-step";
import { shared } from "@/lib/shared";
import { esphomeJoiners, joinRoom, leaveRoom, type Joiner } from "./esphome";
import { playTogether, spotifyPods } from "./homepod";
import { togetherValue } from "./media";
import type { SpotifyConfig } from "./store";
import type { SpeakerSet } from "./types";

// Spotify on a HomePod and on other speakers at once. Spotify itself plays on one player only; the HomePod is it, and the others
// (an Echo Dot with TECHO5) get the same sound from Tiberius, for the same moment. Each speaker is ticked by itself
// wherever a player can be chosen (PlaysOn.tsx: pages, dashboards, flows, scenes); the value for it is media.ts's

type Together = NonNullable<SpotifyConfig["together"]>;
const now = shared("together", () => ({ room: null as Room | null, pod: "", again: null as NodeJS.Timeout | null }));
const AGAIN = 5000;                                       // a speaker or HomePod that isn't there yet
export const LATEST = 500;                                // ms

const joinersNow = () => esphomeJoiners().sort((a, b) => a.name.localeCompare(b.name));

// The speakers that can be ticked together: the HomePods among Spotify's players, and those that play along. A removed one is only
// there while it plays
export function speakerSet(sources: { value: string; label: string }[], shown: (name: string, ref: string) => boolean): SpeakerSet | undefined {
  const leads = spotifyPods().flatMap(p => { const s = sources.find(x => x.label === p.name); return s ? [{ value: s.value, label: p.name, pod: p.id }] : []; });
  const others = joinersNow().filter(j => shown(j.name, j.ref)).map(j => ({ ref: j.ref, label: j.name }));
  return leads.length && others.length ? { leads, others, how: "For several at once: together:<pod of one lead>+<ref>+<ref>, with any of the others" } : undefined;
}

// What is chosen now, when Spotify plays on that HomePod
export function togetherNow(c: SpotifyConfig, player: string | undefined): { value: string; label: string; also: Joiner[] } | null {
  const pod = c.together && spotifyPods().find(p => p.id === c.together!.pod);
  if (!pod || pod.name !== player) return null;
  const all = joinersNow(), also = all.filter(j => c.together!.with.some(w => w.ref === j.ref));
  return also.length ? { value: togetherValue(pod.id, also.map(j => j.ref)), label: [pod.name, ...also.map(j => j.name)].join(" + "), also } : null;
}

// Makes it so, again and again without harm: after a restart of Tiberius, of a speaker, or with another address
export async function keepTogether(c: SpotifyConfig): Promise<Together | null> {
  if (now.again) clearTimeout(now.again);
  now.again = null;
  const t = c.together;
  if (!t || (now.room && now.pod !== t.pod)) stopTogether();
  if (!t) return null;
  const room = now.room ??= new Room(), port = await openRoom(room);
  if (now.room !== room) return t;                        // another choice meanwhile
  now.pod = t.pod;
  const all = esphomeJoiners();
  for (const ip of [...room.speakers.keys()]) if (!all.some(j => j.ip === ip && t.with.some(w => w.ref === j.ref))) room.remove(ip);
  let missing = !playTogether(t.pod, room);
  const kept = t.with.map(w => {
    const j = all.find(x => x.ref === w.ref && x.there && x.ip);
    if (!j) { missing = true; return w; }
    room.later(j.ip, c.later?.[w.ref] ?? 0);              // it is let in before it is told to come
    const was = joinRoom(w.ref, port);
    return w.sendspin === undefined && was ? { ...w, sendspin: was.sendspin } : w;
  });
  if (missing) { now.again = setTimeout(() => { keepTogether(c).catch(err => console.error("[speakers together]", err)); }, AGAIN); now.again.unref(); }
  return { ...t, with: kept };
}

// The other speakers are let go, as they were before
export function leaveTogether(t: Together | undefined, except: string[] = []) {
  for (const w of t?.with ?? []) if (!except.includes(w.ref)) leaveRoom(w.ref, { sendspin: !!w.sendspin });
}
export function stopTogether() {
  if (now.again) clearTimeout(now.again);
  now.again = null;
  if (!now.room) return;
  playTogether(now.pod, null);
  closeRoom(now.room);
  now.room = null;
}
