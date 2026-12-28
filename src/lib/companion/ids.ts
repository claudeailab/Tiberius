import { inArray, like } from "drizzle-orm";
import { db } from "@/lib/db";
import { companion_entities } from "@/lib/db/schema";
import { shared } from "@/lib/shared";
import type { Entity } from "./entities";

// The entity ids Companion's buttons are made with: light.kitchen, from the device's name when it was first seen. They are kept, so
// a device that is renamed keeps its buttons

const known = shared("companion ids", () => ({ byRef: new Map<string, string>(), taken: new Set<string>(), read: null as Promise<void> | null }));

const GREEK: Record<string, string> = { α: "a", β: "v", γ: "g", δ: "d", ε: "e", ζ: "z", η: "i", θ: "th", ι: "i", κ: "k", λ: "l", μ: "m", ν: "n", ξ: "x", ο: "o", π: "p", ρ: "r", σ: "s", ς: "s", τ: "t", υ: "y", φ: "f", χ: "ch", ψ: "ps", ω: "o" };
export const slug = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[α-ω]/g, c => GREEK[c] ?? c).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 70).replace(/_+$/, "");

// domain.name, with a number when another one has it
export function newId(domain: string, name: string, taken: { has(id: string): boolean }): string {
  const base = `${domain}.${slug(name) || "device"}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  return id;
}

function read() {
  return known.read ??= db.select().from(companion_entities).then(rows => {
    for (const r of rows) { known.byRef.set(r.ref, r.entityId); known.taken.add(r.entityId); }
  }).catch(err => { known.read = null; throw err; });
}

export async function withIds<T extends Entity>(list: T[]): Promise<(T & { id: string })[]> {
  await read();
  const fresh: { entityId: string; ref: string }[] = [];
  const all = list.filter(e => e.ref.length <= 255).map(e => {
    let id = known.byRef.get(e.ref);
    if (!id) {
      id = newId(e.domain, e.name, known.taken);
      known.byRef.set(e.ref, id);
      known.taken.add(id);
      fresh.push({ entityId: id, ref: e.ref });
    }
    return { ...e, id };
  });
  for (let n = 0; n < fresh.length; n += 500) await db.insert(companion_entities).ignore().values(fresh.slice(n, n + 500));
  return all;
}

// It is, or was, something of this home
export const isGiven = (id: string) => known.taken.has(id);

function drop(refs: string[]) {
  for (const ref of refs) { const id = known.byRef.get(ref); known.byRef.delete(ref); if (id) known.taken.delete(id); }
}

// A removed integration's devices give their names back
export async function forgetEntityIds(integrationId: number) {
  await read();
  drop([...known.byRef.keys()].filter(ref => ref.split("|")[1]?.startsWith(`${integrationId}:`)));
  await db.delete(companion_entities).where(like(companion_entities.ref, `%|${integrationId}:%|%`));
}

// Scenes, flows and areas that were deleted
export async function keepOnly(domains: string[], refs: Set<string>) {
  const gone = [...known.byRef.keys()].filter(ref => domains.includes(ref.split("|")[0]) && !refs.has(ref));
  if (!gone.length) return;
  drop(gone);
  await db.delete(companion_entities).where(inArray(companion_entities.ref, gone));
}
