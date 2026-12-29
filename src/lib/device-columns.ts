// Groups of rows (a kind of device each) laid out in columns so that all of it is as low as possible: a long group takes
// several columns, short ones stand under one another, and each reaches to the next, down and sideways, so that nothing stays empty.
// In half rows: a title with its edges is three, a row is two
export interface Placed { at: number; span: number; top: number; tall: number }
const TITLE = 3, ROW = 2;

export function layGroups(counts: number[], columns: number): Placed[] {
  const need = (n: number, span: number) => TITLE + ROW * Math.ceil(n / span);
  for (let high = TITLE + ROW; ; high++) {
    const spans = counts.map(n => Math.min(columns, Math.ceil(n / Math.max(1, Math.floor((high - TITLE) / ROW)))));
    const given = counts.map((_, i) => i);
    for (const order of [given, given.toSorted((a, b) => spans[b] - spans[a] || need(counts[b], spans[b]) - need(counts[a], spans[a]))]) {
      const ends = Array<number>(columns).fill(0), placed: Placed[] = [];
      for (const i of order) {
        const span = spans[i];
        let at = 0, top = Infinity;
        for (let c = 0; c + span <= columns; c++) { const y = Math.max(...ends.slice(c, c + span)); if (y < top) { top = y; at = c; } }
        placed[i] = { at, span, top, tall: need(counts[i], span) };
        ends.fill(top + placed[i].tall, at, at + span);
      }
      if (Math.max(0, ...ends) <= high || columns === 1) return fill(placed, counts.map(n => (span: number) => need(n, span)), columns);
    }
  }
}

// Each group reaches to the next below it and takes the columns left free beside it; one that got wider needs fewer rows,
// so everything under it moves up, until nothing changes any more
function fill(placed: Placed[], need: ((span: number) => number)[], columns: number): Placed[] {
  const order = placed.map((_, i) => i).sort((a, b) => placed[a].top - placed[b].top), ends = Array<number>(columns).fill(0);
  const full = placed.map(p => ({ ...p }));
  for (const i of order) {
    const p = full[i];
    p.top = Math.max(...ends.slice(p.at, p.at + p.span));
    ends.fill(p.top + need[i](p.span), p.at, p.at + p.span);
  }
  const end = Math.max(0, ...ends);
  for (const p of full) p.tall = Math.min(end, ...full.filter(o => o.top > p.top && o.at < p.at + p.span && p.at < o.at + o.span).map(o => o.top)) - p.top;
  const free = (p: Placed, c: number) => c >= 0 && c < columns && !full.some(o => o.at <= c && c < o.at + o.span && o.top < p.top + p.tall && p.top < o.top + o.tall);
  let wider = false;
  for (const p of full) {
    while (free(p, p.at + p.span)) { p.span++; wider = true; }
    while (free(p, p.at - 1)) { p.at--; p.span++; wider = true; }
  }
  return wider ? fill(full, need, columns) : full;
}

// What a search finds. By name first, as it was typed ("bedroom 1" is not "Bedroom 2 Light", whose model has a 1), then by
// each word in the name; what a device is or where it comes from counts only when no name fits
export function searchDevices<T>(items: T[], query: string, name: (x: T) => string, about: (x: T) => string): Set<T> {
  const q = query.trim().toLowerCase().replace(/\s+/g, " "), words = q.split(" ");
  if (!q) return new Set(items);
  const has = (text: string, part: string) => text.toLowerCase().includes(part);
  for (const fits of [(x: T) => has(name(x), q), (x: T) => words.every(w => has(name(x), w)), (x: T) => words.every(w => has(`${name(x)} ${about(x)}`, w))]) {
    const found = items.filter(fits);
    if (found.length) return new Set(found);
  }
  return new Set();
}
