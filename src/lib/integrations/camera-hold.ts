import type { Device, ProviderKey } from "./types";

// Whether a camera's video can be kept open day and night: on the home's own network, and not from a battery. Tuya's
// comes from its cloud, which counts it; Frigate keeps its cameras open itself
export const canHold = (provider: ProviderKey, d: Device) =>
  (provider === "rtsp" || provider === "reolink") && !!d.live && !d.readings.some(r => r.key === "battery" || r.key === "sleep");

// A camera that didn't give its video is asked again: at the next look, then after 1, 2, 4… up to 15 minutes. It is
// reported only when that goes on for minutes (cameras refuse a connection now and then), and so is the end of it
export interface Missed { since: number; until: number; wait: number; told: boolean }
const FIRST = 25_000, LATEST = 15 * 60_000, WORTH_TELLING = 3 * 60_000;
export function missed(before: Missed | undefined, now = Date.now()): Missed {
  const wait = !before ? FIRST : before.wait === FIRST ? 60_000 : Math.min(LATEST, before.wait * 2), since = before?.since ?? now;
  return { since, until: now + wait, wait, told: now - since >= WORTH_TELLING };
}
