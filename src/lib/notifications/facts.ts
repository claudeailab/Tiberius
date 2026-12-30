import type { FlowSummary } from "@/lib/automations/flow-types";
import { firmwareOf, updateWords } from "@/lib/integrations/firmware";
import { attentionOf, faultReading, isNetworkClient, trackedOf } from "@/lib/integrations/state";
import type { Device, Reading } from "@/lib/integrations/types";
import { deviceHref } from "@/lib/integrations/href";
import type { Section } from "@/lib/permissions";

// What is so now and worth telling, from what every integration, device and flow says about itself: for the Notifications page
// (notices.ts) and what is sent to the iPhones (watch.ts). No device and no maker is named here

const MINUTE = 60_000, DAY = 86_400_000;
export type Area = "alert" | "problem" | "update";
// What a fact is about, where it stands, and how long it must last before it counts (a device that comes and goes)
const KINDS = {
  danger: { area: "alert", lasts: 0 },
  fault: { area: "alert", lasts: 0 },
  offline: { area: "problem", lasts: 10 * MINUTE },
  integrations: { area: "problem", lasts: 5 * MINUTE },
  flow: { area: "problem", lasts: 0 },
  sign_in: { area: "problem", lasts: 0 },
  firmware: { area: "update", lasts: 0 },
  tiberius: { area: "update", lasts: 60 * MINUTE },   // one that updates itself has nothing to tell
} satisfies Record<string, { area: Area; lasts: number }>;
export type FactKind = keyof typeof KINDS;
export const areaOf = (f: Fact): Area => KINDS[f.kind].area;
export const lastsOf = (f: Fact): number => f.lasts ?? KINDS[f.kind].lasts;
// What runs on a battery sleeps, and a sleeping one that isn't reached for hours is everyday; it says something at least once a
// day (Zigbee2MQTT's own rule is 25 hours too)
const SLEEPS = 25 * 60 * MINUTE;
const onBattery = (d: Device) => d.kind === "sensor" || d.kind === "remote" ? [...d.readings, ...d.details].some(r => /^battery\b/i.test(r.label)) : false;

// key: "kind|what|which", the same for as long as it is so. name: for one message about several
export interface Fact { key: string; kind: FactKind; name: string; title: string; body: string; href: string; need: Section; lasts?: number }
const OF_DEVICES = new Set(["danger", "fault", "offline", "firmware"]);

// A leak, smoke, gas, a device forced open. A door or motion is everyday: a flow tells about those
const DANGER = /leak|water|flood|smoke|gas\b|carbon|monoxide|tamper|alarm/i;
const isDanger = (r: Reading) => DANGER.test(`${r.key} ${r.label}`) && attentionOf(r) === true && !/^on$/i.test(r.value);

// New firmware, and the same one while it is installed and shortly after: what the row says follows it to its end
function updateOf(d: Device): { which: string; body: string } | null {
  if (d.updating) { const { title, text } = updateWords(d.updating); return { which: d.updating.which, body: `${title}. ${text}` }; }
  const f = firmwareOf(d);
  return f?.state === "newer" ? { which: `${f.key} ${f.version ?? ""}`.trim(), body: f.version ? `${f.label} ${f.version} is available` : `New ${f.label.toLowerCase()} is available` } : null;
}

// What a fact is about, from its key
export function aboutOf(key: string): { kind: FactKind; id: number; device?: string } {
  const [kind, what] = key.split("|"), at = what.indexOf(":");
  return { kind: kind as FactKind, id: parseInt(what) || 0, ...(at > 0 && OF_DEVICES.has(kind) && { device: what.slice(at + 1) }) };
}

export function deviceFacts(integration: { id: number; number: number }, devices: Device[]): Fact[] {
  return devices.flatMap(d => {
    if (isNetworkClient(d)) return [];   // phones and computers come and go
    const of = (kind: FactKind, which: string, title: string, body: string): Fact => ({ key: `${kind}|${integration.id}:${d.id}|${which}`, kind, name: d.name, title, body, href: deviceHref(integration.number, d.id), need: "devices" });
    const update = updateOf(d), firmware = update ? [of("firmware", update.which, d.name, update.body)] : [];
    if (!d.online && d.updating) return firmware;   // it restarts
    if (!d.online) return onBattery(d) ? [{ ...of("offline", "", `Nothing heard from ${d.name}`, "Not once in a day. Its battery may be empty, or it is out of reach"), lasts: SLEEPS }] : [of("offline", "", `${d.name} is offline`, "It doesn't answer. It may have no power, or no connection")];
    const fault = faultReading(d);
    return [
      ...trackedOf(d).filter(isDanger).map(r => of("danger", r.key, `${d.name}: ${r.label}`, r.value)),
      ...fault ? [of("fault", fault.key, d.name, `${fault.label}: ${fault.value}`)] : [],
      ...firmware,
    ];
  });
}

// An integration that stopped answering, or whose sign-in ends within two weeks
export function integrationFacts(i: { id: number; number: number; name: string; status: string; statusMessage: string | null; signInEnds?: string }, now: number, date: (at: string) => string): Fact[] {
  const of = (kind: FactKind, title: string, body: string): Fact => ({ key: `${kind}|${i.id}|`, kind, name: i.name, title, body, href: `/integrations/${i.number}`, need: "integrations" });
  if (i.status === "error") return [of("integrations", `${i.name} needs attention`, i.statusMessage ?? "It isn't answering")];
  return i.signInEnds && Date.parse(i.signInEnds) - now < 14 * DAY ? [of("sign_in", `${i.name}: sign in again`, `The sign-in ends on ${date(i.signInEnds)}`)] : [];
}

export const flowFacts = (flows: Pick<FlowSummary, "id" | "number" | "name" | "enabled" | "lastResult">[]): Fact[] => flows.filter(f => f.enabled && f.lastResult === "failed").map(f => (
  { key: `flow|${f.id}|`, kind: "flow", name: f.name, title: `Flow ${f.name} failed`, body: "Its last run didn't finish. Runs says why", href: `/flows/${f.number}`, need: "flows" }));

const parts = (v: string) => v.split(".").map(Number);
export const isNewer = (there: string, here: string) => /^\d+\.\d+\.\d+$/.test(there) && parts(there).reduce((r, n, i) => r || n - parts(here)[i], 0) > 0;

// Which of the things told before nobody can tell about now: a device of an integration that doesn't answer or wasn't read yet.
// Those stay as they were
export const unknownTo = (all: Set<string>, read: Set<string>) => (key: string) => {
  const [kind, what] = key.split("|"), id = what.split(":")[0];
  return OF_DEVICES.has(kind) && all.has(id) && !read.has(id);
};
