// A flow written by the AI, checked against what this Tiberius really has, and laid out on the canvas
import { optionLabel } from "@/lib/integrations/media";
import { z } from "zod";
import { commonOf, expandGroup, lookIn } from "./device-groups";
import { BRANCH, CARD_TYPES, PARAMS, TEXT_FACTS, hasOutput, isSum, newKey, numberOf, outputsOf, type Other, type Part, type TextValue, type CardType, type Catalog, type FlowCard, type FlowGraph, type Wire } from "./flow-types";

const written = z.object({
  name: z.string().trim().min(1).max(100),
  cards: z.array(z.object({ id: z.string().min(1).max(40), type: z.enum(Object.keys(CARD_TYPES) as [CardType, ...CardType[]]), params: z.record(z.string(), z.unknown()).default({}) })).min(1).max(100),
  wires: z.array(z.object({ from: z.string(), to: z.string(), branch: BRANCH.optional() })).max(300),
});

type Built = { ok: true; name: string; graph: FlowGraph } | { ok: false; errors: string[] };

// Every mistake at once, in words the AI can act on
export function buildFlow(input: unknown, catalog: Catalog): Built {
  const parsed = written.safeParse(input);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map(i => `${i.path.join(".") || "flow"}: ${i.message}`) };
  const errors: string[] = [];
  const { name, cards } = parsed.data;
  const ids = new Map(cards.map(c => [c.id, CARD_TYPES[c.type].kind]));
  if (ids.size !== cards.length) errors.push("Every card needs its own id");

  const checked = cards.map(c => {
    const r = PARAMS[c.type].safeParse(c.type === "webhook" && !c.params.key ? { key: newKey() } : c.params);
    if (!r.success) { errors.push(...r.error.issues.map(i => `Card ${c.id} (${c.type}): ${i.path.join(".") || "params"}: ${i.message}`)); return c; }
    const problem = usable(c.type, r.data as Record<string, unknown>, catalog);
    if (problem) errors.push(`Card ${c.id} (${c.type}): ${problem}`);
    return { ...c, params: r.data as Record<string, unknown> };
  });

  const wires: Wire[] = [], full = new Map(checked.map(c => [c.id, c]));
  for (const w of parsed.data.wires) {
    const from = full.get(w.from), to = ids.get(w.to), outs = from ? outputsOf(from) : [];
    const branch = outs.length === 1 ? w.branch ?? outs[0].id : outs.length ? w.branch : undefined;
    if (!from || !to) errors.push(`Wire ${w.from} → ${w.to}: no such card`);
    else if (to === "when") errors.push(`Wire ${w.from} → ${w.to}: nothing can lead into a When card`);
    else if (!hasOutput(from, branch)) errors.push(`Wire ${w.from} → ${w.to}: branch must be ${outs.map(o => `"${o.id}" (${o.label})`).join(" or ")}${from.type === "wait_until" ? '; "no" only with a limit' : ""}`);
    else if (!wires.some(x => x.from === w.from && x.to === w.to && x.branch === branch)) wires.push({ from: w.from, to: w.to, ...(branch ? { branch } : {}) });
  }
  if (![...ids.values()].includes("when")) errors.push("The flow needs a When card to start it");
  const reached = new Set(cards.filter(c => ids.get(c.id) === "when").map(c => c.id));
  for (const id of reached) for (const w of wires) if (w.from === id) reached.add(w.to);
  for (const c of cards) if (!reached.has(c.id)) errors.push(`Card ${c.id} (${c.type}): no wire leads to it from a When card`);

  // What a card takes from those before it must be found or brought there
  for (const { id, type, params: p } of checked) {
    const before = new Set([id]);
    for (const x of before) for (const w of wires) if (w.to === x) before.add(w.from);
    before.delete(id);
    const led = [...before].map(x => full.get(x)!), looks = led.some(c => ["group_is", "group_changes", "device_changes"].includes(c.type) || (c.type === "wait_until" && c.params.what === "group"));
    if (p.only && !looks) errors.push(`Card ${id} (${type}): only "found" needs a card before it that finds devices: group_is, wait_until with a group, group_changes or device_changes`);
    if ((type === "answer_is" || (p.other as Other | undefined)?.answer) && !led.some(c => BRINGS.includes(c.type))) errors.push(`Card ${id} (${type}): nothing before it brings an answer: ${BRINGS.join(", ")}`);
  }

  return errors.length ? { ok: false, errors } : { ok: true, name, graph: { cards: place(checked, wires), wires } };
}

const BRINGS: CardType[] = ["web_request", "ai_do", "ai_is", "webhook", "mqtt_message", "manual"];   // manual: by the flow that starts this one

// Whether the device, value, scene, area or flow a card names is there and takes what the card asks; null: fine
function usable(type: CardType, p: Record<string, unknown>, catalog: Catalog): string | null {
  if (p.group !== undefined) {
    const g = catalog.groups.find(x => x.id === p.group), full = expandGroup(p, catalog.groups, lookIn(catalog)), act = p.do as string | undefined;
    if (!g) return `there is no group ${String(p.group)}`;
    if (p.name || p.parts || p.devices || p.lights !== undefined) return "a card with a group has no name, parts, devices or lights";
    if (!(full.parts as Part[] | undefined)?.length && !(full.devices as string[] | undefined)?.length) {
      const has = commonOf(g.members, lookIn(catalog), v => act ? v.kind !== "text" && v.kind !== "online" : v.kind !== "button").map(x => `"${x.about}" (${x.count} of ${g.members.length})`).join(", ");
      return `nothing in ${g.name} ${act && act !== "set" ? `can be told "${act}"` : `has of "${String(p.of)}"`}; of can be: ${has}`;
    }
    // As the devices would be written; what doesn't answer now stays
    const there = (x: Part) => catalog.devices.some(d => d.ref === x.device), parts = (full.parts as Part[] | undefined)?.filter(there);
    return usable(type === "wait_until" ? "group_is" : type, { ...full, ...(parts ? { parts } : {}) }, catalog);
  }
  for (const v of (p.values as TextValue[] | undefined) ?? []) {
    const problem = v.device ? usable("device_changes", { ...v, op: "changes" }, catalog) : null;
    if (problem) return `values: ${problem}`;
  }
  // What it takes from another device instead of a value: there, and a number where numbers are compared or set
  const other = p.other as Other | undefined;
  if (other) {
    delete p.value;
    if (other.device) {
      const problem = usable("device_changes", { device: other.device, key: other.key, op: "changes" }, catalog);
      if (problem) return `other: ${problem}`;
      const v = catalog.devices.find(d => d.ref === other.device)?.values.find(x => x.key === other.key);
      if (v && v.kind !== "number" && (other.plus || p.op === "above" || p.op === "below")) return `other: ${v.label} isn't a number`;
    }
  }
  if (typeof p.ai === "number" && p.ai && !catalog.ais.some(a => a.id === p.ai)) return `there is no AI ${p.ai}; 0 is the first account`;
  if (type.startsWith("ai_") && !catalog.ais.length) return "no AI is connected: the user adds one in Integrations";
  if (typeof p.on === "string" && p.on !== "toggle" && new Date(`${p.on}T00:00:00Z`).toJSON()?.slice(0, 10) !== p.on) return "on: there is no such date";
  if (type === "notify" || type === "ai_notify") {
    const ids = catalog.recipients.flatMap(r => [r.id, ...r.phones.map(x => x.id)]), lost = (p.to as string[] | undefined)?.find(x => !ids.includes(x));
    if (lost) return `to: there is no ${lost}`;
  }
  if (type === "sms") {
    if (!catalog.sms) return "there is no SMS.to integration: the user adds one in Integrations";
    const lost = (p.to as string[]).find(x => x.startsWith("p:") && !catalog.sms!.some(s => s.id === x));
    if (lost) return `to: there is no ${lost}`;
  }
  switch (type) {
    // {Kitchen: Temperature} in what a person reads, or a variable keeps, must be one of its values
    case "say": case "email": case "notify": case "sms": case "variable_set": {
      const deaf = type === "say" && (p.speakers as string[]).find(x => !catalog.speakers?.some(s => s.id === x) && !catalog.unread.includes(Number(x.split(":")[0])));
      if (deaf) return `speakers: ${deaf} isn't one that can speak by itself; those are: ${catalog.speakers?.map(s => `${s.id} ${s.name}`).join(", ") || "none"}`;
      if (type === "email" && !catalog.email) return "no email server is set up: an administrator does that in Email Settings";
      const known = new Set<string>([...TEXT_FACTS, ...((p.values as TextValue[] | undefined) ?? []).map(v => v.name)]);
      const lost = [...(type === "variable_set" ? String(p.value ?? "") : `${String(p.title ?? p.subject ?? "")} ${String(p.message)}`).matchAll(/\{([^{}]{1,200})\}/g)].find(m => !known.has(m[1]));
      return lost ? `{${lost[1]}} isn't in values` : null;
    }
    case "choose": return p.name ? null : (p.cases as object[]).map(c => usable("device_is", { ...p, ...c }, catalog)).find(Boolean) ?? null;
    case "wait_until": return p.what === "device" ? usable("device_is", p, catalog) : p.what === "group" ? usable("group_is", p, catalog) : p.what === "person" ? usable("person_is", p, catalog) : p.what === "sun" ? usable("sun", p, catalog) : null;
    case "group_changes": case "group_is": {
      if (isSum(p.match) && ((p.op !== "above" && p.op !== "below") || p.been)) return `match "${p.match}" goes with op "above" or "below" of a number, without been`;
      if (p.lights !== undefined) {
        if (p.lights && !catalog.areas.some(a => a.id === p.lights)) return `lights: there is no area ${String(p.lights)}`;
        return p.op !== "is" && p.op !== "is_not" ? 'lights are on or off: op must be "is" or "is_not"' : other || p.value === "on" || p.value === "off" ? null : 'value must be "on" or "off"';
      }
      return (p.parts as Part[]).map(x => usable("device_is", { ...x, op: p.op, value: p.value, other, been: p.been }, catalog)).find(Boolean) ?? null;
    }
    case "device_changes": case "device_is": case "device_set": {
      const d = catalog.devices.find(x => x.ref === p.device);
      // Its integration doesn't answer now: a card that was there already is kept as it is
      if (!d && catalog.unread.includes(Number(String(p.device).split(":")[0]))) return null;
      if (!d) return `there is no device "${String(p.device)}"`;
      const v = d.values.find(x => x.key === p.key);
      if (!v) return `${d.name} has no value "${String(p.key)}"; it has: ${d.values.map(x => x.key).join(", ")}`;
      if (p.been && !v.kept) return `been: ${v.label} isn't kept in the history, so how long it has been so isn't known`;
      const options = () => `one of: ${(v.options ?? []).map(o => `"${o.value}" (${o.label})`).join(", ")}${v.speakers ? `. ${v.speakers.how}: ${JSON.stringify(v.speakers)}` : ""}`;
      if (type === "device_set") {
        if (v.kind === "button") { delete p.value; return p.back || p.by ? `${v.label} is a button: it is only pressed` : null; }
        if (p.back) { delete p.value; return v.kind === "switch" || v.kind === "option" || v.scale !== undefined ? null : `${v.label} can only be read, not set`; }
        if (p.by) { delete p.value; return v.kind === "number" && v.scale !== undefined ? null : `"by" needs a number that can be set; ${v.label} isn't one`; }
        if (other && (v.kind !== "number" || v.scale !== undefined)) return null;
        if (v.kind === "switch") return typeof p.value === "boolean" || p.value === "toggle" ? null : 'value must be true, false or "toggle"';
        if (v.kind === "option") return optionLabel(v, p.value) !== undefined ? null : `value must be ${options()}`;
        if (v.kind === "number" && v.scale !== undefined) {
          return typeof p.value === "number" && p.value >= (v.min ?? -Infinity) && p.value <= (v.max ?? Infinity) ? null : `value must be a number from ${v.min} to ${v.max}`;
        }
        return `${v.label} can only be read, not set`;
      }
      if (v.kind === "button") return `${v.label} is a button: it has no state to watch or check`;
      if (p.op === "changes") { delete p.value; return p.by === undefined || v.kind === "number" ? null : `"by" needs a number value; ${v.label} isn't one`; }
      if (other) return p.op !== "above" && p.op !== "below" || v.kind === "number" ? null : `op "${p.op}" needs a number value; ${v.label} isn't one`;
      if (p.value === undefined || p.value === "") return `op "${String(p.op)}" needs a value`;
      if (p.op === "above" || p.op === "below") return v.kind === "number" && numberOf(p.value) !== null ? null : `op "${p.op}" needs a number, on a number value`;
      if (v.kind === "switch") return p.value === "on" || p.value === "off" ? null : 'value must be "on" or "off"';
      if (v.kind === "online") return p.value === "online" || p.value === "offline" ? null : 'value must be "online" or "offline"';
      if (v.kind === "option") return optionLabel(v, p.value) !== undefined ? null : `value must be ${options()}`;
      return null;
    }
    case "group_set": {
      if (p.level && p.do !== "on") return 'level goes with do "on" only';
      const parts = (p.parts as Part[] | undefined) ?? [];
      if (p.by && p.do !== "set") return 'by goes with do "set" only';
      if (p.do === "back") return null;
      if (p.do === "set") {
        if (p.devices) return 'do "set" needs parts: each device with the key that is set';
        return parts.map(x => usable("device_set", { ...x, value: p.value, other, by: p.by }, catalog)).find(Boolean) ?? null;
      }
      const covers = p.do === "open" || p.do === "close";
      if (covers && parts.length) return "blinds are given in devices, not in parts";
      const part = parts.map(x => usable("device_set", { ...x, value: true }, catalog)).find(Boolean);
      if (part) return part;
      const found = ((p.devices as string[] | undefined) ?? []).filter(ref => !catalog.unread.includes(Number(ref.split(":")[0]))).map(ref => ({ ref, d: catalog.devices.find(x => x.ref === ref) }));
      const lost = found.find(x => !x.d), wrong = found.find(x => x.d && (covers ? x.d.kind !== "cover" : !x.d.values.some(v => v.kind === "switch")));
      return lost ? `there is no device "${lost.ref}"` : wrong ? `${wrong.d!.name} can't be ${covers ? "opened or closed" : "turned on or off"}` : null;
    }
    case "scene": return catalog.scenes.some(s => s.id === p.scene) ? null : `there is no scene ${String(p.scene)}`;
    case "area_power": return p.level && p.on !== true ? "level goes with on true only" : !p.area || catalog.areas.some(a => a.id === p.area) ? null : `there is no area ${String(p.area)}`;
    case "flow_run": return catalog.flows.some(f => f.id === p.flow) ? null : `there is no flow ${String(p.flow)}`;
    case "flow_enable": case "flow_stop": case "flow_fails": return !p.flow || catalog.flows.some(f => f.id === p.flow) ? null : `there is no flow ${String(p.flow)}`;
    case "person_moves": case "person_is":
      if (!catalog.zones.some(z => z.id === p.zone)) return `there is no zone ${String(p.zone)}`;
      return !p.person || catalog.people.some(x => x.id === p.person) ? null : `there is no person ${String(p.person)}`;
    case "mqtt_message": case "mqtt_send":
      return catalog.brokers.some(b => b.id === p.broker) ? null : catalog.brokers.length ? `there is no MQTT broker ${String(p.broker)}` : "there is no MQTT integration: the user adds one in Integrations";
    case "web_request": {
      const s = catalog.services.find(x => x.id === p.service);
      return p.service && !s ? `there is no REST service ${String(p.service)}` : p.request && !s?.requests.some(r => r.id === p.request) ? `${s?.name ?? "it"} has no request ${String(p.request)}` : null;
    }
    case "ai_is": {
      const blind = (p.see as string[] | undefined)?.find(x => catalog.devices.find(d => d.ref === x)?.kind !== "camera" && !catalog.unread.includes(Number(x.split(":")[0])));
      return blind ? `see: ${blind} isn't a camera` : null;
    }
    case "sun": case "sun_is": return catalog.home ? null : "Home isn't set, so sunrise and sunset aren't known: ask the user to set it in Location → Zones, or use a time";
    default: return null;
  }
}

// On the canvas cards keep to a grid, the dots drawn on it. COLUMN, ROW: a card and the space for its wire
export const GRID = 20, COLUMN = 15 * GRID, ROW = 7 * GRID;
export const onGrid = (n: number) => Math.round(n / GRID) * GRID;

// How many rows a card takes: one with many outputs is higher than others
export const rowsOf = (c: Pick<FlowCard, "type" | "params">) => { const n = outputsOf(c).length; return n > 2 ? n > 6 ? 3 : 2 : 1; };

// Left to right by how far a card is from its When card; a card sits level with the middle of what follows it. Cards no
// wire leads to from a When card (an unfinished flow) come below, each with what follows it
export function place(cards: Omit<FlowCard, "x" | "y">[], wires: Wire[]): FlowCard[] {
  const column = new Map<string, number>(), card = new Map(cards.map(c => [c.id, c]));
  // The wires of a card's outputs from top to bottom
  const downwards = (list: Wire[]) => { const at = (w: Wire) => outputsOf(card.get(w.from)!).findIndex(o => o.id === w.branch); return list.sort((a, b) => at(a) - at(b)); };
  const visit = (id: string, depth: number, path: string[]) => {
    if (path.includes(id) || (column.get(id) ?? -1) >= depth) return;   // a loop, or already further right
    column.set(id, depth);
    for (const w of downwards(wires.filter(x => x.from === id))) visit(w.to, depth + 1, [...path, id]);
  };
  const starts = cards.filter(c => CARD_TYPES[c.type].kind === "when");
  for (const c of starts) visit(c.id, 0, []);
  for (const c of [...cards.filter(c => !wires.some(w => w.to === c.id)), ...cards]) if (!column.has(c.id)) { visit(c.id, 0, []); starts.push(c); }

  const y = new Map<string, number>();
  const free: number[] = [];   // the first free row of each column
  const settle = (id: string): number => {
    const known = y.get(id);
    if (known !== undefined) return known;
    const col = column.get(id) ?? 0;
    y.set(id, free[col] ?? 0);   // while its followers are placed (a loop comes back here)
    free[col + 1] = Math.max(free[col + 1] ?? 0, free[col] ?? 0);   // never above it: a row of cards is a straight line
    const next = downwards(wires.filter(w => w.from === id && (column.get(w.to) ?? 0) > col && !y.has(w.to))).map(w => settle(w.to)), rows = rowsOf(card.get(id)!);
    const row = Math.max(free[col] ?? 0, next.length ? (Math.min(...next) + Math.max(...next) + 1 - rows) / 2 : 0);
    y.set(id, row);
    free[col] = row + rows;
    return row;
  };
  for (const c of starts) settle(c.id);
  return cards.map(c => ({ ...c, x: (column.get(c.id) ?? 0) * COLUMN, y: onGrid((y.get(c.id) ?? 0) * ROW) }));
}

// The same for cards that are on a canvas already: they keep their order from top to bottom
export function tidied({ cards, wires }: FlowGraph): FlowCard[] {
  const at = new Map(cards.map(c => [c.id, c.y])), lower = (a: number | undefined, b: number | undefined) => (a ?? 0) - (b ?? 0);
  return place([...cards].sort((a, b) => a.y - b.y || a.x - b.x), [...wires].sort((a, b) => lower(at.get(a.to), at.get(b.to))));
}

// ── Copies ────────────────────────────────────────────────────────────────────

export interface Placed { x: number; y: number; rows?: number }
export const covers = (a: Placed, b: Placed) => Math.abs(a.x - b.x) < COLUMN - 2 * GRID && a.y < b.y + (b.rows ?? 1) * ROW - GRID && b.y < a.y + (a.rows ?? 1) * ROW - GRID;

// Cards with ids of their own and the wires among them, as they stood to each other, below the ones they were copied
// from (another flow's: where they were), further down until they cover no card that is there
export function copied(from: FlowGraph, there: Placed[], newId: () => string): FlowGraph {
  const ids = new Map(from.cards.map(c => [c.id, newId()])), ys = from.cards.map(c => c.y);
  const cards = from.cards.map(c => ({ ...c, id: ids.get(c.id)!, params: c.type === "webhook" ? { key: newKey() } : structuredClone(c.params), x: onGrid(c.x), y: onGrid(c.y) }));
  let down = there.length ? onGrid(Math.max(...ys) - Math.min(...ys)) + ROW : 0;
  while (cards.some(c => there.some(t => covers(t, { x: c.x, y: c.y + down, rows: rowsOf(c) })))) down += GRID;
  return {
    cards: cards.map(c => ({ ...c, y: c.y + down })),
    wires: from.wires.flatMap(w => ids.has(w.from) && ids.has(w.to) ? [{ ...w, from: ids.get(w.from)!, to: ids.get(w.to)! }] : []),
  };
}

// "Evening lights copy", then "Evening lights copy 2"…
export function copyName(name: string, taken: string[]): string {
  const base = `${name.replace(/ copy( \d+)?$/, "").slice(0, 90).trim()} copy`, used = new Set(taken.map(t => t.toLowerCase()));
  for (let n = 1; ; n++) { const next = n === 1 ? base : `${base} ${n}`; if (!used.has(next.toLowerCase())) return next; }
}
