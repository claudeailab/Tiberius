// Where a flow's cards go on the canvas: in steps, each card to the right and a bit lower than the one before it, its wire leaving
// from the bottom; what another output leads to (No) goes to the right. A long flow starts again at the top, in another flight of
// steps, when its cards get clearly larger by it. On a narrow screen it goes straight down, to be scrolled. Worked out for the
// canvas it is shown on, so each screen has its own
import { outputsOf, type FlowCard, type FlowGraph, type Wire } from "./flow-types";

// On the canvas cards keep to a grid, the dots drawn on it
export const GRID = 20, WIDTH = 12 * GRID;
export const onGrid = (n: number) => Math.round(n / GRID) * GRID;
export const EXIT = 20, EXIT_NO = 42;   // where a wire leaves the bottom of a card, from its left; EXIT_NO: No, on a narrow screen

type Bare = Pick<FlowCard, "id" | "type" | "params">;
export interface Canvas { width: number; height: number; narrow?: boolean }
// A wire that isn't a plain step. lane: down beside the cards in between; across: how far down it goes over to it; low, up: under its flight, then up to the next one
export interface Detour { lane?: number; across?: number; low?: number; up?: number }
export interface Layout { at: Map<string, { x: number; y: number }>; detours: Map<Wire, Detour>; down: boolean; width: number; height: number }

const GAP = 32, ASIDE = 15 * GRID, BETWEEN = 3 * GRID, EDGE = 16;
const STEPS = [140, 120, 100, 80], FLIGHTS = 6, FILLED = 0.88;   // FILLED: of the canvas, as the editor fits a flow into it
const WORTH = 1.1;      // another flight only for cards this much larger
const ACROSS = 1500;    // so much longer a way may be, not to go across what leads down from its own card
const READABLE = 0.75;  // smaller than this, a narrow screen scrolls instead

// The output that goes on down the steps, from the bottom of the card; the others leave from its right
export function downOf(card: Pick<FlowCard, "type" | "params">): string | undefined {
  const outs = outputsOf(card);
  return (card.type === "choose" || card.type === "repeat" ? outs.at(-1) : outs[0])?.id;
}

interface Step { id: string; sides: Step[][]; fresh: boolean }   // fresh: nothing before it leads to it, a flow of its own
interface Box { id: string; x: number; y: number; w: number; h: number }
const overlap = (a: Box, b: Box) => a.x < b.x + b.w + EDGE && b.x < a.x + a.w + EDGE && a.y < b.y + b.h + EDGE && b.y < a.y + a.h + EDGE;
const right = (boxes: Box[]) => Math.max(...boxes.map(b => b.x + b.w)), bottom = (boxes: Box[]) => Math.max(...boxes.map(b => b.y + b.h));
const below = (b: Box) => Math.ceil((b.y + b.h + GAP) / GRID) * GRID;

// The cards in the order they are climbed down: each after all that lead to it (but for a way back)
function steps(cards: Bare[], wires: Wire[]): Step[] {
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
    return done.reverse().map(id => ({ id, sides: [], fresh: false }));
  };
  const withSides = (list: Step[]): Step[] => { for (const s of list) for (const to of leads(s.id, false)) { const side = climb([to]); if (side.length) s.sides.push(withSides(side)); } return list; };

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
    return all;
  });
}

// A card with what its other outputs lead to, as if it stood at 0, 0
function stairs(list: Step[], step: number, height: (id: string) => number): Box[] {
  const placed: Box[] = [];
  let y = 0;
  list.forEach((s, k) => { y = put(s, k * step, y, step, height, placed); });
  return placed;
}
function put(s: Step, x: number, y: number, step: number, height: (id: string) => number, placed: Box[]): number {
  const unit: Box[] = [{ id: s.id, x: 0, y: 0, w: WIDTH, h: height(s.id) }];
  let sideY = 0;
  for (const side of s.sides) {
    const boxes = stairs(side, step, height);
    unit.push(...boxes.map(b => ({ ...b, x: b.x + ASIDE, y: b.y + sideY })));
    sideY = Math.ceil((bottom(boxes) + sideY + GAP) / GRID) * GRID;
  }
  const at = (down: number) => unit.map(b => ({ ...b, x: b.x + x, y: b.y + down }));
  while (at(y).some(b => placed.some(p => overlap(b, p)))) y += GRID;
  const there = at(y);
  placed.push(...there);
  return below(there[0]);
}

interface Flight { boxes: Box[]; left: number }
function flights(list: Step[], step: number, limit: number, height: (id: string) => number): Flight[] {
  const all: Flight[] = [];
  let boxes: Box[] = [], k = 0, y = 0;
  const turn = () => { all.push({ boxes, left: 0 }); boxes = []; k = 0; y = 0; };
  for (const s of list) {
    if (s.fresh && boxes.length) { k = 0; y = Math.ceil((bottom(boxes) + 2 * GAP) / GRID) * GRID; }
    const before = boxes.length, next = put(s, k * step, y, step, height, boxes);
    if (before && bottom(boxes.slice(before)) > limit) { boxes.length = before; turn(); y = put(s, 0, 0, step, height, boxes); } else y = next;
    k++;
  }
  turn();
  let left = 0;
  for (const f of all) { f.left = left; for (const b of f.boxes) b.x += left; left = Math.ceil((right(f.boxes) + BETWEEN) / GRID) * GRID; }
  return all;
}

// Straight down: a step in for each card, three to a turn; what another output leads to below its card, before the steps go on
function downwards(list: Step[], height: (id: string) => number): Box[] {
  const boxes: Box[] = [];
  let y = 0;
  const go = (part: Step[], left: number, turn: number) => part.forEach((s, k) => {
    if (s.fresh && boxes.length) y += 2 * GRID;
    const box = { id: s.id, x: left + (k % turn) * 2 * GRID, y, w: WIDTH, h: height(s.id) };
    boxes.push(box);
    y = below(box);
    for (const side of s.sides) go(side, Math.min(box.x + 3 * GRID, 8 * GRID), 2);
  });
  go(list, 0, 3);
  return boxes;
}

// heights: as measured on the canvas; a card that isn't there yet is taken to have two lines
export function arrange({ cards, wires }: { cards: Bare[]; wires: Wire[] }, canvas: Canvas, heights = new Map<string, number>()): Layout {
  const none: Layout = { at: new Map(), detours: new Map(), down: false, width: 0, height: 0 };
  if (!cards.length) return none;
  const card = new Map(cards.map(c => [c.id, c])), rows = (id: string) => { const n = outputsOf(card.get(id)!).length; return card.get(id)!.type === "choose" || n > 2 ? n : 0; };
  const height = (id: string) => heights.get(id) ?? 84 + rows(id) * GRID, list = steps(cards, wires);

  let best: { zoom: number; flights: Flight[]; width: number; height: number } | null = null;
  for (let n = 1; n <= Math.min(FLIGHTS, list.length); n++) for (const step of STEPS) {
    // As low as n flights can be
    const whole = bottom(flights(list, step, Infinity, height)[0].boxes);
    let limit = whole / n, made = flights(list, step, limit, height);
    while (made.length > n) { limit += 2 * GRID; made = flights(list, step, limit, height); }
    const boxes = made.flatMap(f => f.boxes), width = right(boxes), tall = bottom(boxes);
    const zoom = Math.min(1, canvas.width * FILLED / width, canvas.height * FILLED / tall);
    if (!best || zoom > best.zoom * (made.length > best.flights.length ? WORTH : 1.001)) best = { zoom, flights: made, width, height: tall };
  }
  const { flights: made } = best!;
  const down = !!canvas.narrow && best!.zoom < READABLE, shown: Flight[] = down ? [{ boxes: downwards(list, height), left: 0 }] : made;
  const boxes = shown.flatMap(f => f.boxes), box = new Map(boxes.map(b => [b.id, b])), flightOf = new Map(shown.flatMap((f, i) => f.boxes.map(b => [b.id, i] as const)));
  const lanes: { x: number; from: number; to: number }[] = [];   // those taken, each wire has its own
  const detours = new Map(wires.flatMap(w => { const d = detour(w); return d ? [[w, d] as const] : []; }));
  return { at: new Map(boxes.map(b => [b.id, { x: b.x, y: b.y }])), detours, down, width: Math.max(right(boxes), ...lanes.map(l => l.x)), height: bottom(boxes) };

  function detour(w: Wire): Detour | null {
    const a = box.get(w.from), b = box.get(w.to);
    if (!a || !b) return null;
    const here = flightOf.get(a.id)!, there = flightOf.get(b.id)!;
    if (there > here) return { low: bottom(shown[here].boxes) + GRID, up: shown[there].left - BETWEEN / 2 };
    if (there < here) return { low: Math.max(bottom(shown[here].boxes), bottom(shown[there].boxes)) + GRID };
    const main = w.branch === downOf(card.get(a.id)!), low = main || (down && w.branch === "no"), x = low ? a.x + (main ? EXIT : EXIT_NO) : a.x + a.w + GRID;
    const others = boxes.filter(o => o !== a && o !== b && flightOf.get(o.id) === here);
    if (b.y < a.y) {   // back up: left of the cards in between, if they stand in its way
      const between = others.filter(o => o.y < a.y + a.h + EDGE && o.y + o.h > b.y).concat(a), into = b.x - GRID;
      return between.some(o => o.x < into && into < o.x + o.w) ? { up: Math.min(...between.map(o => o.x)) - GRID } : null;
    }
    if (b.y < a.y + a.h) return null;
    // Down to a card further on: beside those in between, if they stand in its way, along the shortest way that goes through none
    const from = { x: low ? x : a.x + a.w, y: low ? a.y + a.h : a.y + a.h / 2, bottom: a.y + a.h, below: low }, to = { x: b.x, y: b.y + b.h / 2, top: b.y };
    const through = (d: Detour) => { const way = wirePoints(from, to, d) ?? curve(from, to); return boxes.filter(o => hits(way, o, o === a || o === b ? -2 : 4)).length; };
    if (!through({})) return null;
    const between = others.filter(o => o.y < b.y + b.h / 2 && o.y + o.h > a.y), free = (lane: number) => { while (lanes.some(l => Math.abs(l.x - lane) < 8 && l.from < b.y && a.y < l.to)) lane += GRID / 2; return lane; };
    const near = (list: number[]) => [...new Set(list)].sort((m, n) => Math.abs(m - x) - Math.abs(n - x)).slice(0, 12), last = Math.max(a.x + a.w, ...between.map(o => o.x + o.w)) + EDGE;
    const beside = [...new Set([b.x - GRID, ...near([a, ...between].flatMap(o => [o.x + o.w + EDGE, o.x - GRID])), last].map(free))];
    const over = [undefined, ...[...new Set([a, ...between].map(o => o.y + o.h + 14))].filter(y => y < b.y).sort((m, n) => m - n).slice(0, 12)];
    let way: Detour = {}, least = Infinity;
    for (const across of over) for (const lane of beside) {
      const d: Detour = { lane, ...(across === undefined ? {} : { across }) }, cost = through(d) * 1e5 + long(wirePoints(from, to, d)!) + (!low && lane < a.x + a.w ? ACROSS : 0);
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
function wirePoints(from: From, to: To, { lane, across, low, up }: Detour): Point[] | null {
  const { x, y } = from, into = lane !== undefined && Math.abs(lane - to.x + GRID) < GRID / 2 ? lane : to.x - GRID, over = across ?? y + 14, above = lane !== undefined && (from.below || across !== undefined) && Math.abs(to.top - 14 - over) < GRID ? over : to.top - 14, end: Point[] = [[into, to.y], [to.x, to.y]];
  const out: Point[] = from.below ? [[x, y]] : across !== undefined ? [[x, y], [x + GRID, y], [x + GRID, across], [lane!, across]] : [[x, y], [lane ?? x + GRID, y]], out_ = out.at(-1)![0];
  if (low !== undefined || up !== undefined || above < from.bottom + 6) {   // up, or level with it
    if (!from.below && low === undefined && up === undefined && to.x >= x + 2 * GRID) return null;
    if (from.below && low === undefined && up === undefined && to.x > x + 6 && to.y > y + 6) return [[x, y], [x, to.y], [to.x, to.y]];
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
