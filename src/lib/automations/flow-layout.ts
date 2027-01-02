// Where a flow's cards go on the canvas: in steps, each card to the right and a bit lower than the one before it, its wire leaving
// from the bottom; what another output leads to (No) goes to the right. A long flow starts again at the top, in another flight of
// steps, when its cards get clearly larger by it. What starts side by side begins equally far in. On a narrow screen it goes straight down, to be scrolled. Worked out for the
// canvas it is shown on, so each screen has its own
import { FRAME, ROOM, tasksOf } from "./flow-tasks";
import { outputsOf, type FlowCard, type FlowGraph, type Wire } from "./flow-types";

// On the canvas cards keep to a grid, the dots drawn on it
export const GRID = 20, WIDTH = 12 * GRID;
export const onGrid = (n: number) => Math.round(n / GRID) * GRID;
export const EXIT = 20, EXIT_NO = 42;   // where a wire leaves the bottom of a card, from its left; EXIT_NO: No, on a narrow screen

type Bare = Pick<FlowCard, "id" | "type" | "params">;
export interface Canvas { width: number; height: number; narrow?: boolean }
// A wire that isn't a plain step. lane: down beside the cards in between; across: how far down it goes over to it; low, up: under its flight, then up to the next one. above: how high it comes to its card, over a frame
export interface Detour { above?: number; lane?: number; across?: number; low?: number; up?: number }
export interface Layout { at: Map<string, { x: number; y: number }>; detours: Map<Wire, Detour>; flight: Map<string, number>; down: boolean; width: number; height: number }

const DOT = 6;   // where a wire ends, so far outside its card
const GAP = 32, ASIDE = 15 * GRID, BETWEEN = 3 * GRID, EDGE = 16, APART = 12;   // APART: two wires next to each other
const STEPS = [140, 120, 100, 80], FLIGHTS = 6, FILLED = 0.88;   // FILLED: of the canvas, as the editor fits a flow into it
const WORTH = 1.1;      // another flight only for cards this much larger
const ACROSS = 1500;    // so much longer a way may be, not to go across what leads down from its own card
const CROSSED = 300;    // and so much longer, not to cross another wire
const READABLE = 0.75;  // smaller than this, a narrow screen scrolls instead

// The output that goes on down the steps, from the bottom of the card; the others leave from its right
export function downOf(card: Pick<FlowCard, "type" | "params">): string | undefined {
  const outs = outputsOf(card);
  return (card.type === "choose" || card.type === "repeat" ? outs.at(-1) : outs[0])?.id;
}

// fresh: nothing before it leads to it, a flow of its own. follows: the one before it leads to it. open: for how many more steps
// its wire runs down beside them
interface Step { id: string; task?: string; sides: Step[][]; fresh: boolean; follows: boolean; open: number }
interface Box { id: string; task?: string; x: number; y: number; w: number; h: number }
// Cards of two tasks keep room for their frames
const overlap = (a: Box, b: Box) => { const same = a.task === b.task, x = same ? EDGE : 2 * EDGE, y = same ? EDGE : ROOM; return a.x < b.x + b.w + x && b.x < a.x + a.w + x && a.y < b.y + b.h + y && b.y < a.y + a.h + y; };
const beyond = (s: Step, y: number, placed: Box[]) => Math.max(y, ...placed.filter(b => b.task && b.task !== s.task).map(b => Math.ceil((b.y + b.h + ROOM) / GRID) * GRID));
const right = (boxes: Box[]) => Math.max(...boxes.map(b => b.x + b.w)), bottom = (boxes: Box[]) => Math.max(...boxes.map(b => b.y + b.h));
const below = (b: Box) => Math.ceil((b.y + b.h + GAP) / GRID) * GRID;

// The cards in the order they are climbed down: each after all that lead to it (but for a way back)
function steps(cards: Bare[], wires: Wire[], tasks: Map<string, string>): Step[] {
  const card = new Map(cards.map(c => [c.id, c])), from = new Map<string, Wire[]>();
  for (const w of wires) if (card.has(w.from) && card.has(w.to)) from.set(w.from, [...(from.get(w.from) ?? []), w]);
  const taken = new Set<string>();
  const leads = (id: string, down: boolean) => {
    const c = card.get(id)!, main = downOf(c), order = outputsOf(c).map(o => o.id), at = (w: Wire) => order.indexOf(w.branch ?? "");
    return (from.get(id) ?? []).filter(w => (w.branch === main) === down).sort((a, b) => at(a) - at(b)).map(w => w.to);
  };
  const climb = (roots: string[]): Step[] => {
    const done: string[] = [];
    const visit = (id: string) => { if (taken.has(id)) return; taken.add(id); for (const to of leads(id, true).reverse()) visit(to); done.push(id); };
    for (const id of [...roots].reverse()) visit(id);
    return done.reverse().map(id => ({ id, task: tasks.get(id), sides: [], fresh: false, follows: false, open: 0 }));
  };
  const withSides = (list: Step[]): Step[] => { for (const s of list) for (const to of leads(s.id, false)) { if (s.task && !`${tasks.get(to)}.`.startsWith(`${s.task}.`)) continue; const side = climb([to]); if (side.length) s.sides.push(linked(withSides(side))); } return list; };
  const linked = (list: Step[]): Step[] => {
    const at = new Map(list.map((s, i) => [s.id, i]));
    list.forEach((s, i) => { const to = leads(s.id, true).map(id => at.get(id) ?? Infinity); s.open = Math.max(0, ...to.map(n => n - i)); if (to.includes(i + 1)) list[i + 1].follows = true; });
    return list;
  };

  // Cards that hang together, in the order of their first card
  const group = new Map(cards.map(c => [c.id, c.id])), top = (id: string): string => group.get(id) === id ? id : top(group.get(id)!);
  for (const w of wires) if (card.has(w.from) && card.has(w.to)) { const a = top(w.from), b = top(w.to); if (a !== b) group.set(b, a); }
  const together = new Map<string, Bare[]>();
  for (const c of cards) together.set(top(c.id), [...(together.get(top(c.id)) ?? []), c]);
  return [...together.values()].flatMap(list => {
    const led = new Set(list.flatMap(c => (from.get(c.id) ?? []).map(w => w.to))), first = list.filter(c => !led.has(c.id)).map(c => c.id);
    const all = withSides(climb(first.length ? first : [list[0].id]));
    for (const c of list) if (!taken.has(c.id)) all.push(...withSides(climb([c.id])));   // a ring nothing leads into
    all[0].fresh = true;
    return linked(all);
  });
}

// How many steps in each card of a flight is: one further than those whose wire comes to it or still runs down beside it. So what
// starts side by side stands equally far in
function indent() {
  let above: { k: number; open: number }[] = [];
  return (s: Step) => { above = above.filter(a => a.open-- > 0); const k = Math.max(-1, ...above.map(a => a.k)) + 1; above.push({ k, open: s.open }); return k; };
}

// A card with what its other outputs lead to, as if it stood at 0, 0
function stairs(list: Step[], step: number, height: (id: string) => number): Box[] {
  const placed: Box[] = [], into = indent();
  let y = 0;
  list.forEach(s => { y = put(s, into(s) * step, y, step, height, placed); });
  return placed;
}
function put(s: Step, x: number, y: number, step: number, height: (id: string) => number, placed: Box[]): number {
  const unit: Box[] = [{ id: s.id, task: s.task, x: 0, y: 0, w: WIDTH, h: height(s.id) }];
  let sideY = 0;
  for (const side of s.sides) {
    const boxes = stairs(side, step, height);
    unit.push(...boxes.map(b => ({ ...b, x: b.x + ASIDE, y: b.y + sideY })));
    sideY = Math.ceil((bottom(boxes) + sideY + (side[0].task === s.task ? GAP : ROOM)) / GRID) * GRID;
  }
  y = beyond(s, y, placed);
  const at = (down: number) => unit.map(b => ({ ...b, x: b.x + x, y: b.y + down }));
  while (at(y).some(b => placed.some(p => overlap(b, p)))) y += GRID;
  const there = at(y);
  placed.push(...there);
  return below(there[0]);
}

interface Flight { boxes: Box[]; left: number }
// A branch stays together in one flight if it can. entering: how many wires come up to a flight, each has its own place beside it
function flights(list: Step[], step: number, limit: number, height: (id: string) => number, entering?: (ids: Map<string, number>) => number[]): Flight[] {
  const all: Flight[] = [];
  let boxes: Box[] = [], into = indent(), y = 0;
  const turn = () => { all.push({ boxes, left: 0 }); boxes = []; into = indent(); y = 0; };
  list.forEach((s, i) => {
    if (boxes.length && !s.follows && limit < Infinity) {
      let end = i + 1;
      while (list[end]?.follows) end++;
      const branch = bottom(stairs(list.slice(i, end), step, height));
      if (y + branch > limit && branch <= limit) turn();
    }
    if (s.fresh && boxes.length) { y = Math.ceil((bottom(boxes) + 2 * GAP) / GRID) * GRID; }
    const before = boxes.length, next = put(s, into(s) * step, y, step, height, boxes);
    if (before && bottom(boxes.slice(before)) > limit) { boxes.length = before; turn(); y = put(s, into(s) * step, 0, step, height, boxes); } else y = next;
  });
  turn();
  const wires = entering?.(new Map(all.flatMap((f, i) => f.boxes.map(b => [b.id, i] as const)))) ?? [];
  let left = 0;
  all.forEach((f, i) => {
    if (i) left = Math.ceil((left + Math.max(0, (wires[i] ?? 0) - 1) * APART) / GRID) * GRID;
    f.left = left; for (const b of f.boxes) b.x += left; left = Math.ceil((right(f.boxes) + BETWEEN) / GRID) * GRID;
  });
  return all;
}

// Straight down: a step in for each card, three to a turn; what another output leads to below its card, before the steps go on
function downwards(list: Step[], height: (id: string) => number): Box[] {
  const boxes: Box[] = [];
  let y = 0;
  const go = (part: Step[], left: number, turn: number, into = indent()) => part.forEach(s => {
    const k = into(s);
    if (s.fresh && boxes.length) y += 2 * GRID;
    y = beyond(s, y, boxes);
    if (s.task && boxes.at(-1)?.task !== s.task && boxes.length) y = Math.max(y, Math.ceil((bottom(boxes) + ROOM) / GRID) * GRID);   // a wire goes back over the frame
    const box = { id: s.id, task: s.task, x: left + (k % turn) * 2 * GRID, y, w: WIDTH, h: height(s.id) };
    boxes.push(box);
    y = below(box);
    for (const side of s.sides) go(side, Math.min(box.x + 3 * GRID, 8 * GRID), 2);
  });
  go(list, 0, 3);
  return boxes;
}

// heights: as measured on the canvas; a card that isn't there yet is taken to have two lines. placed: where somebody put the cards;
// then only the wires find their way
export function arrange({ cards, wires }: { cards: Bare[]; wires: Wire[] }, canvas: Canvas, heights = new Map<string, number>(), placed?: Map<string, { x: number; y: number }>): Layout {
  const none: Layout = { at: new Map(), detours: new Map(), flight: new Map(), down: false, width: 0, height: 0 };
  if (!cards.length) return none;
  const card = new Map(cards.map(c => [c.id, c])), rows = (id: string) => { const n = outputsOf(card.get(id)!).length; return card.get(id)!.type === "choose" || n > 2 ? n : 0; };
  const height = (id: string) => heights.get(id) ?? 84 + rows(id) * GRID, tasks = tasksOf(cards, wires), list = steps(cards, wires, tasks);
  const outOf = (w: Wire) => `${w.from} ${w.branch ?? ""}`;   // wires out of the same dot are one line until they part
  const entering = (flight: Map<string, number>) => { const n: Set<string>[] = []; for (const w of wires) { const a = flight.get(w.from), b = flight.get(w.to); if (a !== undefined && b !== undefined && b > a) (n[b] ??= new Set()).add(outOf(w)); } return Array.from(n, s => s?.size ?? 0); };

  let best: { zoom: number; flights: Flight[]; width: number; height: number } | null = null;
  for (let n = 1; !placed && n <= Math.min(FLIGHTS, list.length); n++) for (const step of STEPS) {
    // As low as n flights can be
    const whole = bottom(flights(list, step, Infinity, height)[0].boxes);
    let limit = whole / n, made = flights(list, step, limit, height, entering);
    while (made.length > n) { limit += 2 * GRID; made = flights(list, step, limit, height, entering); }
    const boxes = made.flatMap(f => f.boxes), width = right(boxes), tall = bottom(boxes);
    const zoom = Math.min(1, canvas.width * FILLED / width, canvas.height * FILLED / tall);
    if (!best || zoom > best.zoom * (made.length > best.flights.length ? WORTH : 1.001)) best = { zoom, flights: made, width, height: tall };
  }
  const down = !!best && !!canvas.narrow && best.zoom < READABLE, shown: Flight[] = placed ? [{ boxes: cards.map(c => ({ id: c.id, task: tasks.get(c.id), ...placed.get(c.id)!, w: WIDTH, h: height(c.id) })), left: 0 }] : down ? [{ boxes: downwards(list, height), left: 0 }] : best!.flights;
  const boxes = shown.flatMap(f => f.boxes), box = new Map(boxes.map(b => [b.id, b])), flightOf = new Map(shown.flatMap((f, i) => f.boxes.map(b => [b.id, i] as const)));
  const lanes: { x: number; from: number; to: number }[] = [];   // those taken, each wire has its own
  const ways = flightWays();
  // Plain steps first, then the shorter: the others find their way round them
  const drawn: { w: Wire; out: string; way: Point[] }[] = [], detours = new Map<Wire, Detour>(), span = (w: Wire) => Math.abs((box.get(w.to)?.y ?? 0) - (box.get(w.from)?.y ?? 0)), round = wires.filter(w => !settled(w, false)).sort((v, w) => span(v) - span(w));
  for (const w of round) settled(w, true);
  // On a narrow screen a wire further out at the left needs room there
  const aside = down ? Math.ceil(Math.max(0, -Math.min(...lanes.map(l => l.x), tasks.size ? -FRAME.left : 0) - GRID - DOT) / GRID) * GRID : 0;
  if (aside) {
    for (const b of boxes) b.x += aside;
    for (const [w, d] of detours) detours.set(w, { ...d, ...(d.lane === undefined ? {} : { lane: d.lane + aside }), ...(d.up === undefined ? {} : { up: d.up + aside }) });
  }
  return { at: new Map(boxes.map(b => [b.id, { x: b.x, y: b.y }])), detours, down, width: Math.max(right(boxes) + (down && tasks.size ? FRAME.side : 0), ...lanes.map(l => l.x + aside)), flight: flightOf, height: Math.max(bottom(boxes), ...[...ways.values()].map(d => d.low!)) };

  // From one flight to another: under the cards, then up beside them. Those further right go over first, and those to a higher card
  // rise first, so that they cross as little as can be
  function flightWays(): Map<Wire, Detour> {
    const all = wires.flatMap(w => { const a = box.get(w.from), b = box.get(w.to); return a && b && flightOf.get(a.id) !== flightOf.get(b.id) ? [{ w, a, b, here: flightOf.get(a.id)!, there: flightOf.get(b.id)!, out: outOf(w) }] : []; });
    const ups = new Map<Wire, number>(), found = new Map<Wire, Detour>(), under: { out: string; y: number; from: number; to: number }[] = [];
    shown.forEach((f, i) => {
      const to = all.filter(t => t.there === i && t.here < i).sort((s, t) => s.b.y - t.b.y || t.a.x - s.a.x), outs = [...new Set(to.map(t => t.out))];
      for (const t of to) ups.set(t.w, f.left - BETWEEN / 2 - (outs.length - 1 - outs.indexOf(t.out)) * APART);
    });
    for (const t of all.sort((s, t) => t.a.x - s.a.x || s.there - t.there)) {
      const out = t.a.x + (t.w.branch === downOf(card.get(t.a.id)!) ? EXIT : t.a.w + GRID), rise = ups.get(t.w) ?? t.b.x - GRID, from = Math.min(out, rise), to = Math.max(out, rise);
      let y = Math.max(...boxes.filter(b => b.x < to + EDGE && b.x + b.w > from - EDGE).map(b => b.y + b.h), t.a.y + t.a.h) + GRID;
      while (under.some(u => u.out !== t.out && Math.abs(u.y - y) < APART && u.from < to + APART && from < u.to + APART)) y += APART;
      under.push({ out: t.out, y, from, to });
      lanes.push({ x: rise, from: t.b.y, to: y });
      found.set(t.w, { low: y, ...(ups.has(t.w) ? { up: rise } : {}) });
    }
    return found;
  }

  // false: it needs a way round, which is only looked for when asked to
  function settled(w: Wire, look: boolean): boolean {
    const a = box.get(w.from), b = box.get(w.to);
    if (!a || !b) return true;
    const main = w.branch === downOf(card.get(a.id)!), low = main || (down && w.branch === "no");
    const from = { x: low ? a.x + (main ? EXIT : EXIT_NO) : a.x + a.w, y: low ? a.y + a.h : a.y + a.h / 2, bottom: a.y + a.h, below: low }, to = { x: b.x - DOT, y: b.y + b.h / 2, top: b.y };
    const over: Detour = tasks.has(w.to) && tasks.get(w.from) !== tasks.get(w.to) ? { above: b.y - FRAME.top - 8 } : {};   // not through its task's title
    const wayOf = (d: Detour) => wirePoints(from, to, { ...over, ...d }) ?? curve(from, to), own = outOf(w), others = drawn.filter(o => o.w.to !== w.to && o.out !== own), covered = (way: Point[]) => others.filter(o => along(way, o.way)).length, crossed = (way: Point[]) => others.reduce((n, o) => n + crossings(way, o.way), 0);
    const d = detour(w, a, b, from, to, low, wayOf, covered, crossed, look);
    if (d === undefined) return false;
    if (d || over.above !== undefined) detours.set(w, { ...over, ...d });
    drawn.push({ w, out: own, way: wayOf(d ?? {}) });
    return true;
  }
  function detour(w: Wire, a: Box, b: Box, from: From, to: To, low: boolean, wayOf: (d: Detour) => Point[], covered: (way: Point[]) => number, crossed: (way: Point[]) => number, look: boolean): Detour | null | undefined {
    if (ways.has(w)) return ways.get(w)!;
    const here = flightOf.get(a.id)!;
    const x = low ? from.x : from.x + GRID;
    const others = boxes.filter(o => o !== a && o !== b && flightOf.get(o.id) === here);
    if (b.y < a.y) {   // back up: left of the cards in between, if they stand in its way
      const between = others.filter(o => o.y < a.y + a.h + EDGE && o.y + o.h > b.y).concat(a), into = b.x - GRID;
      return between.some(o => o.x < into && into < o.x + o.w) ? { up: Math.min(...between.map(o => o.x)) - GRID } : null;
    }
    if (b.y < a.y + a.h) return null;
    // Down to a card further on: beside those in between, if they stand in its way, along the shortest way that goes through none
    const through = (way: Point[]) => boxes.filter(o => hits(way, o, o === a || o === b ? -2 : 4)).length, plain = wayOf({});
    if (!through(plain) && !covered(plain)) return null;
    if (!look) return undefined;
    const between = others.filter(o => o.y < b.y + b.h / 2 && o.y + o.h > a.y), free = (lane: number, by: number) => { while (lanes.some(l => Math.abs(l.x - lane) < 8 && l.from < b.y && a.y < l.to)) lane += by; return lane; };
    const near = (list: number[]) => [...new Set(list)].sort((m, n) => Math.abs(m - x) - Math.abs(n - x)).slice(0, 12), off = EDGE + (tasks.size ? FRAME.side : 0), last = Math.max(a.x + a.w, ...between.map(o => o.x + o.w)) + off;
    const beside = [...new Set([b.x - GRID, ...near([a, ...between].flatMap(o => [o.x + o.w + off, o.x - GRID])), last].map(lane => free(lane, GRID / 2))), free(Math.min(a.x, b.x, ...between.map(o => o.x)) - (down && tasks.size ? FRAME.left : GRID + DOT) - APART, -APART)];
    const over = [undefined, ...[...new Set([a, ...between].flatMap(o => [o.y + o.h + 14, o.y + o.h + 14 + APART]))].filter(y => y < b.y).sort((m, n) => m - n).slice(0, 24)];
    let way: Detour = {}, least = Infinity;
    for (const across of over) for (const lane of beside) {
      const d: Detour = { lane, ...(across === undefined ? {} : { across }) }, tried = wayOf(d);
      // The cheap questions first: most ways are out before the others are asked
      let cost = long(tried) + (!low && lane < a.x + a.w ? ACROSS : 0);
      for (const more of [() => through(tried) * 1e5, () => covered(tried) * 1e4, () => crossed(tried) * CROSSED]) if (cost < least) cost += more();
      if (cost < least) { way = d; least = cost; }
    }
    lanes.push({ x: way.lane!, from: a.y, to: b.y });
    return way;
  }
}

// The flow as it is kept: laid out for a computer, and again on each screen it is opened on
export const DESK: Canvas = { width: 1180, height: 800 };
export function laidOut(cards: Bare[], wires: Wire[]): FlowGraph {
  const { at } = arrange({ cards, wires }, DESK);
  return { cards: cards.map(c => ({ ...c, ...at.get(c.id)! })), wires, auto: true };
}

// Cards somebody put where they are, in the order they stand in: from top to bottom. What Tidy Up begins with
export function inOrder<C extends Bare & { x: number; y: number }>(cards: C[], wires: Wire[]): { cards: C[]; wires: Wire[] } {
  const y = new Map(cards.map(c => [c.id, c.y]));
  return { cards: [...cards].sort((a, b) => a.y - b.y || a.x - b.x), wires: [...wires].sort((a, b) => (y.get(a.to) ?? 0) - (y.get(b.to) ?? 0)) };
}

// ── Wires ─────────────────────────────────────────────────────────────────────

type Point = [number, number];
interface From { x: number; y: number; bottom: number; below: boolean }
interface To { x: number; y: number; top: number }
const curve = (from: From, to: To): Point[] => { const x = (from.x + to.x) / 2; return [[from.x, from.y], [x, from.y], [x, to.y], [to.x, to.y]]; };   // as good as
const long = (way: Point[]) => way.reduce((sum, [x, y], i) => i ? sum + Math.abs(x - way[i - 1][0]) + Math.abs(y - way[i - 1][1]) : 0, 0);
// Whether lines go through a card, or closer to it than so much
const hits = (way: Point[], b: Box, by: number) => way.some(([x, y], i) => i > 0 && Math.min(x, way[i - 1][0]) < b.x + b.w + by && Math.max(x, way[i - 1][0]) > b.x - by && Math.min(y, way[i - 1][1]) < b.y + b.h + by && Math.max(y, way[i - 1][1]) > b.y - by);
// Whether two wires lie on each other for a way
const along = (p: Point[], q: Point[]) => ([0, 1] as const).some(i => p.some((a, k) => k > 0 && q.some((c, m) => {
  if (!m) return false;
  const b = p[k - 1], d = q[m - 1], o = i ? 0 : 1;
  return a[i] === b[i] && c[i] === d[i] && Math.abs(a[i] - c[i]) < GRID / 2 - 2 && Math.min(Math.max(a[o], b[o]), Math.max(c[o], d[o])) - Math.max(Math.min(a[o], b[o]), Math.min(c[o], d[o])) > GRID / 2;
})));
const crossings = (p: Point[], q: Point[]) => p.reduce((n, a, k) => n + (k ? q.filter((c, m) => {
  if (!m) return false;
  const b = p[k - 1], d = q[m - 1], level = a[1] === b[1], [h, g, u, v] = level ? [a, b, c, d] : [c, d, a, b];
  return h[1] === g[1] && u[0] === v[0] && Math.min(h[0], g[0]) < u[0] && u[0] < Math.max(h[0], g[0]) && Math.min(u[1], v[1]) < h[1] && h[1] < Math.max(u[1], v[1]);
}).length : 0), 0);
// Straight lines with round corners
function line(points: Point[]): string {
  const p = points.filter((q, i) => !i || q[0] !== points[i - 1][0] || q[1] !== points[i - 1][1]);
  return p.map(([x, y], i) => {
    if (!i) return `M${x},${y}`;
    if (i === p.length - 1) return `L${x},${y}`;
    const [ax, ay] = p[i - 1], [bx, by] = p[i + 1], a = Math.hypot(x - ax, y - ay), b = Math.hypot(bx - x, by - y), r = Math.min(GRID / 2, a / 2, b / 2);
    return `L${x - (x - ax) / a * r},${y - (y - ay) / a * r} Q${x},${y} ${x + (bx - x) / b * r},${y + (by - y) / b * r}`;
  }).join(" ");
}

// From the bottom of a card, or from its right, into the left of another one. null: a plain curve will do
function wirePoints(from: From, to: To, { above: top = to.top - 14, lane, across, low, up }: Detour): Point[] | null {
  const { x, y } = from, into = lane !== undefined && Math.abs(lane - to.x + GRID) < GRID / 2 ? lane : to.x - GRID, over = across ?? y + 14, above = lane !== undefined && (from.below || across !== undefined) && Math.abs(top - over) < GRID ? over : top, end: Point[] = [[into, to.y], [to.x, to.y]];
  const out: Point[] = from.below ? [[x, y]] : across !== undefined ? [[x, y], [x + GRID, y], [x + GRID, across], [lane!, across]] : [[x, y], [lane ?? x + GRID, y]], out_ = out.at(-1)![0];
  if (low !== undefined || up !== undefined || above < from.bottom + 6) {   // up, or level with it
    if (!from.below && low === undefined && up === undefined && to.x >= x + 2 * GRID) return null;
    if (from.below && lane === undefined && low === undefined && up === undefined && to.x > x + 6 && to.y > y + 6) return [[x, y], [x, to.y], [to.x, to.y]];
    const under = low ?? from.bottom + EDGE, rise = up ?? into;
    return [...out, [out_, under], [rise, under], [rise, to.y], [to.x, to.y]];
  }
  if (from.below && lane === undefined && to.x > x + 6) return [[x, y], [x, to.y], [to.x, to.y]];
  if (!from.below && lane === undefined && to.x >= x + 2 * GRID) return null;
  return [...out, ...(from.below && lane !== undefined ? [[x, over], [lane, over]] as Point[] : []), [from.below ? lane ?? x : out_, above], [into, above], ...end];
}
export function wirePath(from: From, to: To, detour: Detour = {}): string | null {
  const way = wirePoints(from, to, detour);
  return way && line(way);
}
