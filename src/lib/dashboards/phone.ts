import { COLS, type Card } from "@/lib/dashboards/types";

// A page on a phone: four columns, whose small cards share a line and stack beside a tall one, so that nothing is empty beside it

// Reading order: top to bottom, then left to right
const readingOrder = (cards: Card[]) => [...cards].sort((a, b) => a.y - b.y || a.x - b.x);
// What stands under the name on a tile: a slider, buttons, a graph
const partsUnder = (c: Card) => c.type === "tile" ? c.parts?.filter(p => p !== "toggle").length ?? 0 : 0;
const isHeading = (c: Card) => c.type === "text" && c.size !== "text";
// Columns taken, of 4. A device card and the floorplan have a line of their own, as tall as their content; a slider or buttons need half a line
const spanOf = (c: Card) => c.type === "device" || c.type === "floorplan" ? 4 : c.w <= COLS / 8 && !partsUnder(c) ? 1 : c.w <= COLS / 4 ? 2 : 4;
// How tall (rem): as in the editor, but never too low for what is on it. A player's volume shows from 13rem
const heightOf = (c: Card) => c.type === "device" || c.type === "floorplan" ? undefined
  : Math.max(c.h * 1.75, isHeading(c) ? 2 : c.type === "media" && c.volume !== false ? 13.25 : 3 + partsUnder(c) * 1.75);

export const GAP = 0.5;                    // rem, between cards
const TALLER = 1.15, FILLED = 0.65;        // how much a tall card may grow for one more beside it; how much of its height those must fill
interface Placed { card: Card; col: number; span: number; y: number; h: number }   // y, h: rem
export type Band = { card: Card } | { height: number; cards: Placed[] };           // a card as tall as its content, or cards side by side

// The cards that go beside the first: in their order, from below too, but never past a heading
function beside(cards: Card[], span: (c: Card) => number): Placed[] {
  const bottom = [0, 0, 0, 0], placed: Placed[] = [];
  let tallest = 0, skipped = false;
  for (const card of cards) {
    const h = heightOf(card), s = span(card);
    if (placed.length && isHeading(card)) break;
    const places = h === undefined ? [] : Array.from({ length: 4 / s }, (_, n) => n * s).map(col => ({ col, y: Math.max(...bottom.slice(col, col + s)) })).sort((a, b) => a.y - b.y || a.col - b.col);
    const at = places[0];
    if (h === undefined || !at || !(at.y + h <= tallest * TALLER || (!at.y && !skipped))) { skipped = true; continue; }
    placed.push({ card, col: at.col, span: s, y: at.y, h });
    if (!at.y) tallest = Math.max(tallest, h);
    bottom.fill(at.y + h + GAP, at.col, at.col + s);
    if (s === 4) break;
  }
  return placed;
}

export function phoneBands(cards: Card[]): Band[] {
  const bands: Band[] = [], wider = new Map<string, number>();
  let left = readingOrder(cards);
  while (left.length) {
    if (heightOf(left[0]) === undefined) { bands.push({ card: left[0] }); left = left.slice(1); continue; }
    const placed = beside(left, c => wider.get(c.id) ?? spanOf(c)), height = Math.max(...placed.map(p => p.y + p.h));
    const widen = (among: Placed[]) => { const p = among.reduce((a, b) => b.span <= a.span ? b : a); wider.set(p.card.id, p.span * 2); };
    // The columns, or both of a half where a card takes both
    const parts = [0, 2].flatMap(c => placed.some(p => p.span > 1 && p.col <= c && p.col + p.span > c) ? [[c, c + 1]] : [[c], [c + 1]]);
    const inPart = (cols: number[]) => placed.filter(p => cols.some(c => c >= p.col && c < p.col + p.span));
    const low = (of: Placed[]) => Math.max(0, ...of.map(p => p.y + p.h));
    // Too little beside the tallest: it takes more of the line itself
    if (parts.some(cols => low(inPart(cols)) < height * FILLED)) { widen(placed.filter(p => p.h >= height * FILLED)); continue; }
    // Each as far down as the next one in its columns
    for (const cols of parts) for (const p of inPart(cols)) {
      const under = inPart(cols).filter(q => q.y > p.y && q.col < p.col + p.span && p.col < q.col + q.span).map(q => q.y - GAP);
      p.h = Math.min(low(inPart(cols)), ...under) - p.y;
    }
    // Still a place left: one small card over or under a wider one, which takes both columns
    const holes = parts.map(inPart).find(all => all.some(p => p.span === 1) && [...new Set(all.flatMap(p => p.y))].some(y => all.filter(p => p.y <= y && p.y + p.h > y).reduce((n, p) => n + p.span, 0) < 2) && parts.find(cols => cols.includes(all[0].col))!.length === 2);
    if (holes) { widen(holes.filter(p => p.span === 1)); continue; }
    bands.push({ height, cards: placed.map(p => {
      const grow = (height + GAP) / (low(inPart(parts.find(cols => cols.includes(p.col))!)) + GAP);
      return { ...p, y: p.y * grow, h: (p.h + GAP) * grow - GAP };
    }) });
    left = left.filter(c => !placed.some(p => p.card === c));
  }
  return bands;
}
