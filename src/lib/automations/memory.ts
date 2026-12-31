// What flows keep between runs, also over a restart: the variables (flow 0, by name) and when a "Not too often" card last
// said Yes (its flow, by the card's id). Those made on Configuration → Variables have their name under flow -1: they stay while no flow
// names them. Read once, then written through
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { flow_values } from "@/lib/db/schema";
import { shared } from "@/lib/shared";
import { variableKey, variablesIn, type FlowSummary } from "./flow-types";

const g = shared("flow memory", () => ({ kept: null as Promise<Map<string, string>> | null, writes: Promise.resolve() as Promise<unknown> }));
const id = (flow: number, name: string) => `${flow}:${name}`, MADE = -1;

const load = () => g.kept ??= db.select().from(flow_values).then(
  rows => new Map(rows.map(r => [id(r.flowId, r.name), r.value])),
  err => { g.kept = null; throw err; });

export const recall = async (flow: number, name: string): Promise<string | undefined> => (await load()).get(id(flow, name));

// next: from what is kept to what takes its place (undefined: it stays). Nothing comes in between, so two that count at once both count
export async function keep(flow: number, name: string, next: (was: string | undefined) => string | undefined): Promise<{ was?: string; value?: string }> {
  const kept = await load(), was = kept.get(id(flow, name)), value = next(was);
  if (value === undefined || value === was) return { was, value: was };
  kept.set(id(flow, name), value);
  // One after the other, so the last one stays
  await (g.writes = g.writes.catch(() => {}).then(() => db.insert(flow_values).values({ flowId: flow, name, value }).onDuplicateKeyUpdate({ set: { value } })));
  return { was, value };
}

export const variable = (name: string) => recall(0, variableKey(name));

export const makeVariable = (name: string) => keep(MADE, variableKey(name), () => name);
export async function forgetVariable(name: string) {
  const kept = await load(), key = variableKey(name);
  for (const flow of [0, MADE]) kept.delete(id(flow, key));
  await (g.writes = g.writes.catch(() => {}).then(() => db.delete(flow_values).where(and(inArray(flow_values.flowId, [0, MADE]), eq(flow_values.name, key)))));
}

// Every variable there is, by name: those that flows name and those made on their page. value: none, never set. flows: who names it
export interface VariableShown { name: string; words: string[]; value?: string; flows: string[] }
export async function allVariables(flows: Pick<FlowSummary, "name" | "graph">[]): Promise<VariableShown[]> {
  const kept = await load(), named = variablesIn(flows.flatMap(f => f.graph.cards)), keys = new Set(named.map(v => variableKey(v.name)));
  const made = [...kept].filter(([k]) => k.startsWith(id(MADE, "")) && !keys.has(k.slice(id(MADE, "").length))).map(([, name]) => ({ name, words: [] as string[] }));
  const uses = flows.map(f => ({ name: f.name, keys: new Set(variablesIn(f.graph.cards).map(v => variableKey(v.name))) }));
  return [...named, ...made].map(v => ({ ...v, value: kept.get(id(0, variableKey(v.name))), flows: uses.filter(u => u.keys.has(variableKey(v.name))).map(u => u.name) })).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

// What no flow names any more is forgotten, unless it was made by hand. flows: all of them, also those that are off
export async function tidyMemory(flows: FlowSummary[]) {
  const kept = await load();
  if (!kept.size) return;
  const used = new Set([...variablesIn(flows.flatMap(f => f.graph.cards)).map(v => id(0, variableKey(v.name))), ...flows.flatMap(f => f.graph.cards.filter(c => c.type === "limit").map(c => id(f.id, c.id))), ...[...kept.keys()].filter(k => k.startsWith(id(MADE, ""))).flatMap(k => [k, id(0, k.slice(id(MADE, "").length))])]);
  for (const k of [...kept.keys()].filter(k => !used.has(k))) {
    const at = k.indexOf(":");
    kept.delete(k);
    await db.delete(flow_values).where(and(eq(flow_values.flowId, Number(k.slice(0, at))), eq(flow_values.name, k.slice(at + 1))));
  }
}
