// Shared by the server and the pages (no Node imports): a media player's controls and readings, made from its
// MediaState the same way for every platform (see MediaState in types.ts for the keys and values)
import type { Device, DeviceControl, MediaCommand, MediaKey, MediaState, Reading, Song, SpeakerSet } from "./types";

// The command that plays something found in Spotify's search; it is no control of the player's own list
export const PLAY_FOUND = "spotify:play";
export const mediaKey = (key: MediaCommand) => `media:${key}`;
// The volume of another speaker that plays the same (MediaState.also)
export const alsoKey = (ref: string) => `media:volume:${ref}`;
export const alsoRef = (key: string) => key.startsWith("media:volume:") ? key.slice(13) : null;
// The volume of all the speakers that play the same, at once. It is the loudest one's; the others keep their share of it, so
// the balance between rooms stays, and none gets louder than what was asked for
export const ALL_VOLUMES = "media:volume:all";
type Volumes = Pick<MediaState, "volume" | "also">;
const heard = (m: Volumes) => [m.volume, ...(m.also ?? []).map(a => a.there ? a.volume : null)];   // the main player first; null: can't be set
export const loudest = (m: Volumes) => { const v = heard(m).filter(x => typeof x === "number"); return v.length ? Math.max(...v) : null; };
export function allTo<T extends Volumes>(m: T, value: number): T {
  const top = loudest(m), to = (v: number) => !top ? value : v && value && Math.max(1, Math.round(v * value / top));   // silent stays silent, quiet stays heard
  return { ...m, ...typeof m.volume === "number" ? { volume: to(m.volume) } : {}, ...m.also ? { also: m.also.map(a => a.there && a.volume !== null ? { ...a, volume: to(a.volume) } : a) } : {} };
}
export const isMediaKey = (key: string) => key.startsWith("media:");
// "media:volume" → "volume"; null for any other control
export function parseMediaKey(key: string): MediaKey | null {
  return isMediaKey(key) ? key.slice(6) as MediaKey : null;
}

// ---- Several speakers at once (together.ts): "together:<HomePod>+<speaker>+<speaker>" ----

const START = "together:";
// The longest value (or its words) a control can be set to: many speakers with long names fit
export const MAX_VALUE = 1000;
export const togetherValue = (pod: string, refs: string[]) => `${START}${[pod, ...refs].join("+")}`;
export function togetherOf(value: string): { pod: string; refs: string[] } | null {
  const [pod, ...refs] = value.startsWith(START) ? value.slice(START.length).split("+") : [];
  return pod && refs.length ? { pod, refs } : null;
}

// What a player can be chosen from: single players, and speakers that go together
export interface PlayerChoice { options: { value: string; label: string }[]; speakers?: SpeakerSet }
// The single player a value stands for (a HomePod for several speakers), and those that play along
export function chosenIn(c: PlayerChoice, value: string): { lead?: string; refs: string[] } {
  const t = togetherOf(value);
  return t ? { lead: c.speakers?.leads.find(l => l.pod === t.pod)?.value, refs: t.refs } : { lead: c.options.find(o => o.value === value)?.value, refs: [] };
}
// The words for a value, also for several speakers; undefined: it can't be chosen
export function optionLabel(c: { options?: PlayerChoice["options"]; speakers?: SpeakerSet }, value: unknown): string | undefined {
  const t = typeof value === "string" && togetherOf(value);
  if (!t) return c.options?.find(o => o.value === value)?.label;
  const names = [c.speakers?.leads.find(l => l.pod === t.pod)?.label, ...t.refs.map(ref => c.speakers?.others.find(o => o.ref === ref)?.label)];
  return names.every(Boolean) ? names.join(" + ") : undefined;
}
// The value once a box was ticked or cleared. A single player takes the place of the one before; a speaker that plays along
// comes with a HomePod. The last one can't be cleared: it plays somewhere
export function ticked(c: PlayerChoice, value: string, id: string): string {
  const { lead, refs } = chosenIn(c, value), podOf = (v?: string) => c.speakers?.leads.find(l => l.value === v)?.pod;
  const other = c.speakers?.others.some(o => o.ref === id);
  if (!other && id === lead) return value;
  const pod = podOf(other ? lead : id) ?? (other ? c.speakers!.leads[0]?.pod : undefined);
  if (!pod) return other ? value : id;
  const next = !other ? refs : refs.includes(id) ? refs.filter(r => r !== id) : [...refs, id];
  return next.length ? togetherValue(pod, next.sort()) : c.speakers!.leads.find(l => l.pod === pod)!.value;
}

export const REPEAT_OPTIONS = [{ value: "off", label: "Off" }, { value: "all", label: "All" }, { value: "one", label: "One" }];
export const MEDIA_LABELS: Record<MediaKey, string> = {
  play: "Play", pause: "Pause", next: "Next track", previous: "Previous track", seek: "Position",
  volume: "Volume", shuffle: "Shuffle", repeat: "Repeat", source: "Plays on",
};

const STATES: Record<MediaState["state"], string> = { playing: "Playing", paused: "Paused", idle: "Idle", off: "Off" };
export const mediaStateText = (m: MediaState) => STATES[m.state];

// What plays, in one line: the same words wherever a player is shown
export const mediaTitle = (m?: MediaState) => m?.title ?? (m?.state === "playing" || m?.state === "paused" ? "No song details" : "Nothing playing");

// The player that leads when several play: the HomePod
export const leadName = (m: MediaState) => m.speakers?.leads.find(l => l.pod === togetherOf(m.source ?? "")?.pod)?.label ?? "the player";

// The controls a media player lists. Position has no value: it moves all the time, so it isn't history
export function mediaControls(m: MediaState): DeviceControl[] {
  const has = (k: MediaKey) => m.supports.includes(k);
  const c: DeviceControl[] = [];
  for (const k of ["play", "pause", "previous", "next"] as const) if (has(k)) c.push({ type: "button", key: mediaKey(k), label: MEDIA_LABELS[k] });
  if (has("volume")) c.push({ type: "number", key: mediaKey("volume"), label: m.also?.length ? `Volume of ${leadName(m)}` : MEDIA_LABELS.volume, value: m.volume ?? null, min: 0, max: 100, step: 1, unit: "%" });
  // Listed as soon as several can be chosen: a flow or scene may choose them and set this next
  if (has("volume") && m.speakers) c.push({ type: "number", key: ALL_VOLUMES, label: "Volume of all speakers", value: loudest(m), min: 0, max: 100, step: 1, unit: "%" });
  for (const a of m.also ?? []) if (a.volume !== null) c.push({ type: "number", key: alsoKey(a.ref), label: `Volume of ${a.name}`, value: a.volume, min: 0, max: 100, step: 1, unit: "%" });
  if (has("seek") && m.duration) c.push({ type: "number", key: mediaKey("seek"), label: MEDIA_LABELS.seek, value: null, min: 0, max: Math.round(m.duration), step: 1, unit: "s" });
  if (has("shuffle")) c.push({ type: "switch", key: mediaKey("shuffle"), label: MEDIA_LABELS.shuffle, on: !!m.shuffle });
  if (has("repeat")) c.push({ type: "select", key: mediaKey("repeat"), label: MEDIA_LABELS.repeat, value: m.repeat ?? "off", options: REPEAT_OPTIONS });
  if (has("source") && m.sources?.length) c.push({ type: "select", key: mediaKey("source"), label: MEDIA_LABELS.source, value: optionLabel({ options: m.sources, speakers: m.speakers }, m.source) ? m.source! : "", options: m.sources, ...(m.speakers ? { speakers: m.speakers } : {}) });
  return c;
}

// State is history (Playing, Paused); what is playing is shown but not recorded on every song
export function mediaReadings(m: MediaState): Reading[] {
  const r: Reading[] = [{ key: "media_state", label: "State", value: mediaStateText(m), group: "sensor", track: true, words: Object.values(STATES) }];
  const now = [m.title, m.artist].filter(Boolean).join(" · ");
  if (now) r.push({ key: "media_title", label: "Now playing", value: now, group: "sensor" });
  return r;
}

// Where the song is now: the position read, moved on by the time since while it plays
export function positionNow(m: MediaState, now = Date.now()) {
  if (m.position === undefined) return null;
  const p = m.state === "playing" && m.at ? m.position + (now - m.at) / 1000 : m.position;
  return m.duration ? Math.min(p, m.duration) : p;
}

export const withMedia = (d: Device, m: MediaState): Device =>
  ({ ...d, media: m, controls: mediaControls(m), readings: [...mediaReadings(m), ...d.readings.filter(r => !r.key.startsWith("media_"))] });

// What a command changes, as shown before the player answers
function changeOf(m: MediaState, key: MediaCommand, value: unknown): Partial<MediaState> {
  const other = alsoRef(mediaKey(key));
  if (mediaKey(key) === ALL_VOLUMES) { if (typeof value !== "number") return {}; const { volume, also } = allTo(m, value); return { volume, ...also ? { also } : {} }; }
  if (other) return typeof value === "number" ? { also: m.also?.map(a => a.ref === other ? { ...a, volume: value } : a) } : {};
  if (key === "play" || key === "pause") return { state: key === "play" ? "playing" : "paused", position: positionNow(m) ?? undefined, at: Date.now() };
  if (key === "seek" && typeof value === "number") return { position: value, at: Date.now() };
  if (key === "volume" && typeof value === "number") return { volume: value };
  if (key === "shuffle" && typeof value === "boolean") return { shuffle: value };
  if (key === "repeat" && typeof value === "string") return { repeat: value as MediaState["repeat"] };
  if (key === "source" && typeof value === "string") {
    const with_ = togetherOf(value)?.refs.map(ref => m.also?.find(a => a.ref === ref) ?? { ref, name: m.speakers?.others.find(o => o.ref === ref)?.label ?? ref, volume: null, there: true });
    return { source: value, on: optionLabel({ options: m.sources, speakers: m.speakers }, value), ...m.also || with_ ? { also: with_ } : {} };
  }
  return {};
}

// The player as it will be after a command
export const applyMedia = (d: Device, key: MediaCommand, value?: unknown): Device => d.media ? withMedia(d, { ...d.media, ...changeOf(d.media, key, value) }) : d;

// A command from a page: shown at once, sent, and put back if the player refused it: only what this command changed,
// and only while nothing newer replaced it
export async function sendMedia(
  d: Device, key: MediaCommand, value: boolean | number | string | undefined, valueLabel: string | undefined,
  run: (d: Device, key: string, label: string, value?: boolean | number | string, valueLabel?: string) => Promise<boolean>,
  update: (f: (d: Device) => Device) => void,
) {
  const before = d.media, change = before ? changeOf(before, key, value) : {};
  const fields = Object.keys(change) as (keyof MediaState)[];
  if (fields.length) update(now => now.media ? withMedia(now, { ...now.media, ...change }) : now);
  const ok = await run(d, mediaKey(key), d.controls.find(c => c.key === mediaKey(key))?.label ?? MEDIA_LABELS[key as MediaKey], value, valueLabel);
  if (!ok && before && fields.length) update(now => now.media && fields.every(f => now.media![f] === change[f])
    ? withMedia(now, { ...now.media, ...Object.fromEntries(fields.map(f => [f, before[f]])) }) : now);
  return ok;
}

// Something chosen from a search, shown before the player answers
export const startSong = (d: Device, s: Song): Device => d.media ? withMedia(d, { ...d.media, state: "playing", title: s.title, artist: s.by, album: s.album, artwork: s.artwork, duration: s.duration, position: 0, at: Date.now() }) : d;

// After these the player plays something else (or elsewhere): worth reading again a moment later
export const changesTrack = (key: MediaCommand) => key === "next" || key === "previous" || key === "source" || key === "play";
