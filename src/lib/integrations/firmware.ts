import type { Device, FirmwareUpdate } from "./types";

// Firmware, as every maker's devices tell it: which is new, the button that installs it, and an installation from the press to
// its end. Shared by the server (hub.ts follows the installations) and the pages (no Node imports)

const MINUTE = 60_000;
// "Update available: 1.2" of a device, "0.15.1 available" of a service, "Available" of a Zigbee device's Update
const NEWER = /^update available(?:: (.+))?$|^(?:(.+) )?available$/i;

export interface Firmware { state: "busy" | "newer" | "current"; key: string; label: string; version?: string; progress?: number }
export function firmwareOf(d: Device): Firmware | null {
  let newer: Firmware | null = null, current: Firmware | null = null;
  for (const r of d.readings) {
    if (!/firmware|update/i.test(`${r.key} ${r.label}`) || /version/i.test(r.label)) continue;
    const { key, label } = r, m = NEWER.exec(r.value);
    if (/^(updating|installing)/i.test(r.value)) return { state: "busy", key, label, progress: r.progress };
    if (m) newer ??= { state: "newer", key, label, version: m[1] ?? m[2] };
    else current ??= { state: "current", key, label };
  }
  return newer ?? current;
}

// The button that installs it, on the devices that let Tiberius do it
export const updateButton = (d: Device) => d.controls.find(c => c.type === "button" && /^update firmware$/i.test(c.label));

// New firmware that Tiberius can't install: why, and who can. The same words wherever it is shown
export const updateNote = (d: Device) => updateButton(d) ? undefined : d.updateNote ?? "Tiberius can't install it on this device. Its maker's app can";

// What the hub keeps of an installation. known: the device itself said that it is under way, or went away to restart, last at `last`
export interface Installing extends FirmwareUpdate { known: "" | "busy" | "away"; last: number; ended?: number }
// Shown after its end, unless it is closed before
export const DONE_SHOWN = 2 * MINUTE, FAILED_SHOWN = 30 * MINUTE;
const NEXT = 60_000;   // after an update another is offered: so long the first one's end still shows
const LONGEST = 20 * MINUTE;           // without a word from the device
const BACK = 90_000, BOOT = 5 * MINUTE; // still the old one after it said it was installing, and after it was away

export function begin(d: Device, now: number): Installing {
  const f = firmwareOf(d);
  return { state: "installing", at: new Date(now).toISOString(), version: f?.version, which: `${f?.key ?? "firmware"} ${f?.version ?? ""}`.trim(), known: "", last: now };
}

// The installation after the device's newest state; null: there is none, or it is over and was shown long enough
export function follow(was: Installing | null, d: Device, now: number): Installing | null {
  const f = d.online ? firmwareOf(d) : null;
  if (was?.ended) {
    if (f?.state === "busy") return { ...begin(d, now), version: was.state === "failed" ? was.version : undefined, known: "busy" };
    return now - was.ended > (was.state === "done" ? DONE_SHOWN : FAILED_SHOWN) || (was.state === "failed" && f?.state === "current") || (was.state === "done" && f?.state === "newer" && now - was.ended > NEXT) ? null : was;
  }
  if (!was) return f?.state === "busy" ? { ...begin(d, now), known: "busy", progress: f.progress } : null;   // started elsewhere
  const over = (state: "done" | "failed"): Installing => ({ ...was, state, progress: undefined, ended: now });
  if (!d.online) return now - was.last > LONGEST ? over("failed") : was.known === "away" ? was : { ...was, state: "restarting", progress: undefined, known: "away", last: now };
  if (f?.state === "busy") return { ...was, state: "installing", known: "busy", last: now, progress: f.progress };
  if (f?.state === "current" || (f?.state === "newer" && was.version && f.version !== was.version)) return over("done");
  const quiet = now - was.last, known = f?.version && !was.version ? { ...was, version: f.version } : was;   // started elsewhere: now it says which
  return quiet > (was.known === "busy" ? BACK : was.known === "away" ? BOOT : LONGEST) ? { ...over("failed"), version: known.version } : known;
}

export const shownUpdate = ({ state, at, progress, version, which }: Installing): FirmwareUpdate => ({ state, at, which, ...(progress !== undefined && { progress }), ...(version && { version }) });

// In words: what is going on, and the line under it
export function updateWords(u: FirmwareUpdate): { title: string; text: string } {
  const v = u.version ? ` ${u.version}` : "";
  if (u.state === "done") return { title: "Update installed", text: u.version ? `It has${v} now` : "The device says it is up to date" };
  if (u.state === "failed") return { title: "The update didn't finish", text: `The device still offers${v || " it"}. You can try again` };
  if (u.state === "restarting") return { title: `Installing${v}`, text: "The device is restarting. It comes back by itself" };
  return { title: `Installing${v}${u.progress === undefined ? "" : ` · ${Math.round(u.progress)} %`}`, text: "This takes a few minutes. Leave the device on" };
}
