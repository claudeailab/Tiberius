import type { FlowSummary } from "@/lib/automations/flow-types";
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
export const lastsOf = (f: Fact): number => KINDS[f.kind].lasts;

// key: "kind|what|which", the same for as long as it is so. name: for one message about several
export interface Fact { key: string; kind: FactKind; name: string; title: string; body: string; href: string; need: Section }
const OF_DEVICES = new Set(["danger", "fault", "offline", "firmware"]);

// A leak, smoke, gas, a device forced open. A door or motion is everyday: a flow tells about those
const DANGER = /leak|water|flood|smoke|gas\b|carbon|monoxide|tamper|alarm/i;
const isDanger = (r: Reading) => DANGER.test(`${r.key} ${r.label}`) && attentionOf(r) === true && !/^on$/i.test(r.value);

// "Update available: 1.2" of a device, "0.15.1 available" of a service, "Available" of a Zigbee device's Update
const NEWER = /^update available(?:: (.+))?$|^(?:(.+) )?available$/i;
function updateOf(d: Device): { key: string; label: string; version?: string } | null {
  for (const r of d.readings) {
    const m = /firmware|update/i.test(`${r.key} ${r.label}`) && NEWER.exec(r.value);
    if (m) return { key: r.key, label: r.label, version: m[1] ?? m[2] };
  }
  return null;
}

export function deviceFacts(integration: { id: number; number: number }, devices: Device[]): Fact[] {
  return devices.flatMap(d => {
    if (isNetworkClient(d)) return [];   // phones and computers come and go
    const of = (kind: FactKind, which: string, title: string, body: string): Fact => ({ key: `${kind}|${integration.id}:${d.id}|${which}`, kind, name: d.name, title, body, href: deviceHref(integration.number, d.id), need: "devices" });
    if (!d.online) return [of("offline", "", `${d.name} is offline`, "It hasn't answered for 10 minutes")];
    const fault = faultReading(d), update = updateOf(d);
    return [
      ...trackedOf(d).filter(isDanger).map(r => of("danger", r.key, `${d.name}: ${r.label}`, r.value)),
      ...fault ? [of("fault", fault.key, d.name, `${fault.label}: ${fault.value}`)] : [],
      ...update ? [of("firmware", `${update.key} ${update.version ?? ""}`.trim(), d.name, update.version ? `${update.label} ${update.version} is available` : `New ${update.label.toLowerCase()} is available`)] : [],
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
