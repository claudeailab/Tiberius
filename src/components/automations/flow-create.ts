// A new flow, or a copy of one, from the Flows page and the editor
import { toast } from "sonner";
import { copyName } from "@/lib/automations/flow-build";
import type { FlowGraph } from "@/lib/automations/flow-types";

const failed = (msg: string) => toast.error(msg, { duration: 15000, closeButton: true });

// Its number in the page's address; null: it couldn't be made, and the person was told
export async function createFlow(flow: { name: string; enabled: boolean; graph: FlowGraph }): Promise<number | null> {
  const res = await fetch("/api/automations/flows", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(flow) }).catch(() => null);
  const json = await res?.json().catch(() => null) as { number?: number; error?: string } | null;
  if (!res?.ok || !json?.number) { failed(json?.error ?? "Couldn't add the flow"); return null; }
  return json.number;
}

// The copy is off until the person turns it on: two of the same would do everything twice
export async function duplicateFlow(flow: { name: string; graph: FlowGraph }, taken: string[], open?: (number: number) => void): Promise<number | null> {
  const name = copyName(flow.name, taken), number = await createFlow({ name, enabled: false, graph: flow.graph });
  if (number) toast.success(`${name} added`, { description: "It is off: change what you need, then turn it on.", ...(open ? { action: { label: "Open", onClick: () => open(number) } } : {}) });
  return number;
}
