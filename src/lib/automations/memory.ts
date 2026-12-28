// What flows keep between runs, also over a restart: the variables (flow 0, by name) and when a "Not too often" card last
// said Yes (its flow, by the card's id). Read once, then written through
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { flow_values } from "@/lib/db/schema";
import { shared } from "@/lib/shared";
import { variableKey, variablesIn, type FlowSummary } from "./flow-types";

const g = shared("flow memory", () => ({ kept: null as Promise<Map<string, string>> | null, writes: Promise.resolve() as Promise<unknown> }));
const id = (flow: number, name: string) => `${flow}:${name}`;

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

// What no flow names any more is forgotten. flows: all of them, also those that are off
export async function tidyMemory(flows: FlowSummary[]) {
  const kept = await load();
  if (!kept.size) return;
  const used = new Set([...variablesIn(flows.flatMap(f => f.graph.cards)).map(v => id(0, variableKey(v.name))), ...flows.flatMap(f => f.graph.cards.filter(c => c.type === "limit").map(c => id(f.id, c.id)))]);
  for (const k of [...kept.keys()].filter(k => !used.has(k))) {
    const at = k.indexOf(":");
    kept.delete(k);
    await db.delete(flow_values).where(and(eq(flow_values.flowId, Number(k.slice(0, at))), eq(flow_values.name, k.slice(at + 1))));
  }
}
