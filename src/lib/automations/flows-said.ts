import { describe } from "@/components/automations/flow-ui";
import { getDateTimePrefs } from "@/lib/datetime-server";
import { flowCatalog } from "./catalog";
import { CARD_TYPES, type FlowSummary } from "./flow-types";
import { listFlows } from "./flows";

// The flows of the list, each with what starts it and what it does as sentences. Names come from the devices as last known,
// so that the page doesn't wait for one
export type FlowSaid = FlowSummary & { when: string[]; then: string[] };
export async function flowsSaid(): Promise<FlowSaid[]> {
  const [flows, catalog, prefs] = await Promise.all([listFlows(), flowCatalog(true), getDateTimePrefs()]);
  return flows.map(f => {
    const say = (kind: "when" | "then") => [...f.graph.cards].filter(c => CARD_TYPES[c.type].kind === kind && c.type !== "delay" && c.type !== "wait_until").sort((a, b) => a.x - b.x || a.y - b.y).map(c => `${c.type === "scene" ? "Scene " : ""}${describe(c, catalog, prefs).replace(/^When /, "")}`);
    return { ...f, when: say("when"), then: say("then") };
  });
}
