// What a flow does at the same time: several wires out of one dot each begin a task. Numbered here for the canvas (a frame around
// each) and for the AI, so that both speak of the same Task 2
import type { FlowCard, Wire } from "./flow-types";

// The task each card is in: "1", "2", and within the first "1.1", "1.2". A card both lead to is in neither. Cards that only stand
// side by side, one each, are no tasks: there is nothing to tell apart
export function tasksOf(cards: Pick<FlowCard, "id">[], wires: Wire[]): Map<string, string> {
  const known = new Set(cards.map(c => c.id)), out = new Map<string, Wire[]>(), led = new Set<string>();
  for (const w of wires) if (known.has(w.from) && known.has(w.to)) { out.set(w.from, [...(out.get(w.from) ?? []), w]); led.add(w.to); }
  // In the order they run, without the wires that lead back
  const seen = new Map<string, "open" | "done">(), on = new Map<string, Wire[]>(), order: string[] = [];
  const visit = (id: string) => {
    seen.set(id, "open");
    for (const w of [...(out.get(id) ?? [])].reverse()) { if (seen.get(w.to) === "open") continue; on.set(id, [w, ...(on.get(id) ?? [])]); if (!seen.has(w.to)) visit(w.to); }
    seen.set(id, "done"); order.unshift(id);
  };
  for (const c of [...cards.filter(c => !led.has(c.id)).reverse(), ...cards]) if (!seen.has(c.id)) visit(c.id);

  const after = new Map<string, Set<string>>();   // what follows a card, with itself
  for (const id of [...order].reverse()) after.set(id, new Set([id, ...(on.get(id) ?? []).flatMap(w => [...after.get(w.to)!])]));
  const task = new Map<string, string>(), count = new Map<string, number>();
  for (const id of order) for (const branch of new Set((on.get(id) ?? []).map(w => w.branch))) {
    const within = task.get(id), to = [...new Set(on.get(id)!.filter(w => w.branch === branch && task.get(w.to) === within).map(w => w.to))];
    if (to.length < 2) continue;
    const own = to.map(t => [...after.get(t)!].filter(c => task.get(c) === within && !to.some(o => o !== t && after.get(o)!.has(c)))).filter(list => list.length);
    if (own.length < 2 || own.every(list => list.length === 1)) continue;
    for (const list of own) {
      const n = (count.get(within ?? "") ?? 0) + 1, name = within ? `${within}.${n}` : String(n);
      count.set(within ?? "", n);
      for (const c of list) task.set(c, name);
    }
  }
  return new Map(order.flatMap(id => task.has(id) ? [[id, task.get(id)!] as const] : []));
}

// How far a frame goes round its cards. left: on a narrow screen, where wires go back beside them
export const FRAME = { top: 28, side: 14, bottom: 10, left: 34 }, ROOM = 3 * 20;   // ROOM: between the cards of two tasks, for both frames and what is between
interface Rect { x: number; y: number; w: number; h: number }
export interface Frame extends Rect { task: string; n: number; continued: boolean; title: number }   // n: which task it is, counted through. title: where it begins, above the first card, as wires come in at its left

const meet = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const NEAR = 10 * 20;   // cards further from the others of their task have a frame of their own

// The frames around the tasks: one each, or more where others stand in between. flight: cards in two flights never share one
export function framesOf(tasks: Map<string, string>, cards: Map<string, Rect>, { flight, down }: { flight?: Map<string, number>; down?: boolean } = {}): Frame[] {
  const left = down ? FRAME.left : FRAME.side, around = (r: Rect): Rect => ({ x: r.x - left, y: r.y - FRAME.top, w: r.w + left + FRAME.side, h: r.h + FRAME.top + FRAME.bottom });
  const both = (a: Rect, b: Rect): Rect => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };
  const turn = new Map([...tasks.keys()].map((id, i) => [id, i]));
  const made: { task: string; n: number; first: number; flight?: number; box: Rect; cards: Rect[] }[] = [];
  [...new Set(tasks.values())].forEach((name, n) => {
    const own = [...tasks].filter(([id, t]) => t === name && cards.has(id)).map(([id]) => id).sort((a, b) => cards.get(a)!.y - cards.get(b)!.y || cards.get(a)!.x - cards.get(b)!.x), others = [...cards].filter(([id]) => tasks.get(id) !== name).map(([, r]) => r);
    const parts: typeof made = [];
    for (const id of own) {
      const c = cards.get(id)!, near = { x: c.x - NEAR, y: c.y - NEAR, w: c.w + 2 * NEAR, h: c.h + 2 * NEAR };
      const fits = (p: typeof made[number]) => { const r = around(both(p.box, c)); return p.flight === flight?.get(id) && p.cards.some(o => meet(near, o)) && !others.some(o => meet(r, o)) && ![...made, ...parts].some(o => o !== p && meet(r, around(o.box))); };
      const part = parts.find(fits);
      if (part) { part.box = both(part.box, c); part.cards.push(c); part.first = Math.min(part.first, turn.get(id)!); } else parts.push({ task: name, n, first: turn.get(id)!, flight: flight?.get(id), box: c, cards: [c] });
    }
    made.push(...parts.sort((a, b) => a.first - b.first));   // in the order they run
  });
  return made.map(({ task, n, box, cards: own }, i) => ({ task, n, continued: made[i - 1]?.task === task, title: own.reduce((a, b) => b.y < a.y ? b : a).x - box.x + left + FRAME.side, ...around(box) }));
}
