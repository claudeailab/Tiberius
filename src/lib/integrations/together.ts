import { Room, closeRoom, openRoom } from "@/lib/airplay/in-step";
import { shared } from "@/lib/shared";
import { esphomeJoiners, joinRoom, leaveRoom, type Joiner } from "./esphome";
import { playTogether, spotifyPods } from "./homepod";
import type { SpotifyConfig } from "./store";

// Spotify on a HomePod and on other speakers at once. Spotify itself plays on one player only; the HomePod is it, and the others
// (an Echo Dot with TECHO5) get the same sound from Tiberius, for the same moment. In the list of players each choice is a
// player of its own, "HomePod + Echo Dot", so it works wherever a player can be chosen: pages, dashboards, flows, voice

type Together = NonNullable<SpotifyConfig["together"]>;
const now = shared("together", () => ({ room: null as Room | null, pod: "", again: null as NodeJS.Timeout | null }));
const AGAIN = 5000;                                       // a speaker or HomePod that isn't there yet
export const LATEST = 500;                                // ms

const START = "together:";
const valueOf = (pod: string, refs: string[]) => `${START}${pod}+${refs.join("+")}`;
export function togetherOf(value: string): { pod: string; refs: string[] } | null {
  const [pod, ...refs] = value.startsWith(START) ? value.slice(START.length).split("+") : [];
  return pod && refs.length ? { pod, refs } : null;
}

// Every set of up to three speakers; with more of them each one, and all
export function setsOf<T>(all: T[]): T[][] {
  if (all.length > 3) return [...all.map(x => [x]), all];
  return Array.from({ length: 2 ** all.length - 1 }, (_, n) => all.filter((_x, i) => (n + 1) & (1 << i))).sort((a, b) => a.length - b.length);
}
export function choicesOf(pods: { id: string; name: string }[], others: Pick<Joiner, "ref" | "name">[]) {
  return pods.flatMap(p => setsOf(others).map(set => ({ value: valueOf(p.id, set.map(o => o.ref)), label: [p.name, ...set.map(o => o.name)].join(" + ") })));
}
const joinersNow = () => esphomeJoiners().sort((a, b) => a.name.localeCompare(b.name));
export const togetherChoices = () => choicesOf(spotifyPods(), joinersNow());

// What is chosen now, when Spotify plays on that HomePod
export function togetherNow(c: SpotifyConfig, player: string | undefined): { value: string; label: string; also: Joiner[] } | null {
  const pod = c.together && spotifyPods().find(p => p.id === c.together!.pod);
  if (!pod || pod.name !== player) return null;
  const all = joinersNow(), also = all.filter(j => c.together!.with.some(w => w.ref === j.ref));
  return also.length ? { value: valueOf(pod.id, also.map(j => j.ref)), label: [pod.name, ...also.map(j => j.name)].join(" + "), also } : null;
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
