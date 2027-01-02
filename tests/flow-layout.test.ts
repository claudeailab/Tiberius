// Where a flow's cards go on each screen
import assert from "node:assert/strict";
import test from "node:test";
import { EXIT, EXIT_NO, GRID, WIDTH, arrange, downOf, inOrder, laidOut, wirePath, type Canvas } from "@/lib/automations/flow-layout";
import { framesOf, tasksOf, type Frame } from "@/lib/automations/flow-tasks";
import { graphSchema, readable, type CardType, type FlowCard, type Wire } from "@/lib/automations/flow-types";

const LAPTOP: Canvas = { width: 1185, height: 805 }, LARGE: Canvas = { width: 2308, height: 1345 }, PHONE: Canvas = { width: 390, height: 590, narrow: true };
const card = (id: string, type: CardType = "delay", params: Record<string, unknown> = {}): FlowCard => ({ id, type, params, x: 0, y: 0 });
const row = (n: number) => { const cards = Array.from({ length: n }, (_, i) => card(`c${i}`, i ? "delay" : "manual")); return { cards, wires: cards.slice(1).map((c, i) => ({ from: `c${i}`, to: c.id })) as Wire[] }; };
const zoom = (l: ReturnType<typeof arrange>, c: Canvas) => Math.min(1, c.width * .88 / l.width, c.height * .88 / l.height);

test("each card stands to the right and a bit lower than the one before it", () => {
  const { at } = arrange(row(5), LAPTOP);
  for (let i = 1; i < 5; i++) { const a = at.get(`c${i - 1}`)!, b = at.get(`c${i}`)!; assert.ok(b.x > a.x && b.x < a.x + WIDTH && b.y > a.y + 84); }
});

test("a long flow starts again at the top, and its cards are far larger than in one row", () => {
  const flow = row(18), l = arrange(flow, LAPTOP), tops = [...l.at.values()].filter(p => p.y === 0);
  assert.equal(tops.length, 2);
  assert.ok(zoom(l, LAPTOP) > 2 * LAPTOP.width * .88 / (17 * 300 + WIDTH));
  assert.ok(zoom(arrange(flow, LARGE), LARGE) > .95);
  const turn = flow.wires.find(w => l.at.get(w.to)!.y === 0)!;
  assert.ok(l.detours.get(turn)!.low! > l.at.get(turn.from)!.y && l.detours.get(turn)!.up! < l.at.get(turn.to)!.x);
});

test("a phone scrolls a long flow down, and only down", () => {
  const l = arrange(row(18), PHONE);
  assert.ok(l.down && l.width <= 320 && l.height > 1500);
  assert.ok(!arrange(row(2), PHONE).down);
});

test("No goes to the right of its card, on a phone below it; what both lead to comes after both", () => {
  const cards = [card("w", "manual"), card("i", "sun_is"), card("y"), card("n"), card("end")], wires: Wire[] = [{ from: "w", to: "i" }, { from: "i", to: "n", branch: "no" }, { from: "i", to: "y", branch: "yes" }, { from: "y", to: "end" }, { from: "n", to: "end" }];
  const { at } = arrange({ cards, wires }, LAPTOP), p = arrange({ cards, wires }, PHONE).at;
  assert.ok(at.get("n")!.y === at.get("i")!.y && at.get("n")!.x > at.get("i")!.x + WIDTH);
  assert.ok(at.get("end")!.y > at.get("y")!.y && at.get("end")!.y > at.get("n")!.y);
  assert.ok(p.get("i")!.y < p.get("n")!.y && p.get("n")!.y < p.get("y")!.y);
});

test("When cards that start the same thing stand before it", () => {
  const { at } = arrange({ cards: [card("a", "manual"), card("x"), card("b", "manual")], wires: [{ from: "a", to: "x" }, { from: "b", to: "x" }] }, LAPTOP);
  assert.ok(at.get("a")!.y < at.get("b")!.y && at.get("b")!.y < at.get("x")!.y);
});

test("in any flow no card covers another, every card has its place on the grid, and it is done at once", () => {
  let seed = 7; const some = (n: number) => (seed = seed * 48271 % 2147483647) % n;
  const TYPES: [CardType, string[]][] = [["delay", [""]], ["sun_is", ["yes", "no"]], ["repeat", ["each", "done"]], ["choose", ["a", "b", "c", "else"]]];
  for (let round = 0; round < 60; round++) {
    const n = 1 + some(40), kinds = Array.from({ length: n }, () => TYPES[some(8) < 5 ? 0 : 1 + some(3)]);
    const cards = kinds.map(([type], i) => i && some(9) ? card(`c${i}`, type, type === "choose" ? { cases: ["a", "b", "c"].map(id => ({ id, op: "is", value: id })) } : {}) : card(`c${i}`, "manual"));
    const wires: Wire[] = Array.from({ length: n * 2 }, () => { const i = some(n), outs = cards[i].type === "manual" ? [""] : kinds[i][1], b = outs[some(outs.length)]; return { from: `c${i}`, to: `c${some(n)}`, ...(b ? { branch: b } : {}) }; }).filter(w => w.from !== w.to && cards[Number(w.to.slice(1))].type !== "manual");
    const heights = new Map(cards.map(c => [c.id, 64 + some(120)])), began = performance.now();
    for (const screen of [LAPTOP, LARGE, PHONE]) {
      const at = [...arrange({ cards, wires }, screen, heights).at];
      assert.equal(at.length, n);
      for (const [id, p] of at) {
        assert.ok(p.x % GRID === 0 && p.y % GRID === 0 && p.x >= 0 && p.y >= 0);
        for (const [other, o] of at) assert.ok(id === other || p.x + WIDTH <= o.x || o.x + WIDTH <= p.x || p.y + heights.get(id)! <= o.y || o.y + heights.get(other)! <= p.y, `${id} covers ${other} in round ${round}`);
      }
    }
    assert.ok(performance.now() - began < 1500, `round ${round} took ${Math.round(performance.now() - began)} ms`);
  }
});

test("a wire that leads further on, or back, goes beside the cards in between, each in a lane of its own", () => {
  const cards = [card("w", "manual"), card("i", "sun_is"), card("j", "sun_is"), card("k"), card("end")], on: Wire[] = [{ from: "i", to: "end", branch: "no" }, { from: "j", to: "end", branch: "no" }];
  const wires: Wire[] = [{ from: "w", to: "i" }, { from: "i", to: "j", branch: "yes" }, { from: "j", to: "k", branch: "yes" }, { from: "k", to: "end" }, ...on];
  for (const screen of [LAPTOP, PHONE]) {
    const l = arrange({ cards, wires }, screen), ways = on.map(w => wayOf(l, { cards, wires }, w, 84)), [a, b] = on.map(w => l.detours.get(w)!.lane!);
    for (const w of ways) for (const [id, o] of l.at) assert.ok(!w.some(([x, y], i) => i && Math.min(x, w[i - 1][0]) < o.x + WIDTH - 2 && Math.max(x, w[i - 1][0]) > o.x + 2 && Math.min(y, w[i - 1][1]) < o.y + 82 && Math.max(y, w[i - 1][1]) > o.y + 2), `through ${id}`);
    assert.ok(Math.abs(a - b) >= 8 && l.width >= Math.max(a, b), JSON.stringify([a, b, l.width, ways, [...l.at]]));
  }
  const ring = [card("s", "manual"), card("a"), card("b"), card("c"), card("d")], way: Wire = { from: "d", to: "b" };
  const l = arrange({ cards: ring, wires: [{ from: "s", to: "a" }, { from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "d" }, way] }, PHONE);
  assert.ok(l.down && l.detours.get(way)!.up! < 0);
});

test("a flow of 200 cards is laid out in a moment", () => {
  const began = performance.now();
  assert.equal(arrange(row(200), LAPTOP).at.size, 200);
  assert.ok(performance.now() - began < 1500);
});

test("Tidy Up begins with the order the cards stand in", () => {
  const cards = [{ ...card("n"), y: 20 }, { ...card("y"), y: 500 }, { ...card("w", "manual"), y: 0 }], { cards: sorted, wires } = inOrder(cards, [{ from: "w", to: "y" }, { from: "w", to: "n" }]);
  assert.deepEqual(sorted.map(c => c.id), ["w", "n", "y"]);
  assert.deepEqual(wires.map(w => w.to), ["n", "y"]);
});

test("whether a flow is laid out by itself is kept, and a flow from before has neither", () => {
  const { cards, wires } = row(2), graph = laidOut(cards.map(c => c.type === "delay" ? { ...c, params: { seconds: 5 } } : c), wires);
  assert.equal((graphSchema.parse(graph) as { auto?: boolean }).auto, true);
  assert.equal(readable({ ...graph, auto: false, cards: [...graph.cards, { id: "x", type: "gone_card", params: {}, x: 0, y: 0 }] }).graph.auto, false);
  assert.ok(!("auto" in readable({ cards: graph.cards, wires }).graph));
});

test("a wire never goes through its own cards", () => {
  const down = { x: 20, y: 64, bottom: 64, below: true };
  assert.equal(wirePath(down, { x: 140, y: 132, top: 100 })!.split("Q").length, 2);      // one corner
  assert.match(wirePath(down, { x: 0, y: 132, top: 100 })!, /^M20,64 L20,/);               // back to the left, between the two
  assert.match(wirePath(down, { x: 600, y: 32, top: 0 }, { low: 500, up: 570 })!, /570,/);  // up to the next flight
  assert.equal(wirePath({ x: 240, y: 32, bottom: 64, below: false }, { x: 300, y: 32, top: 0 }), null);
});

// The points a wire goes through, as the editor draws it
function wayOf(l: ReturnType<typeof arrange>, flow: { cards: FlowCard[]; wires: Wire[] }, w: Wire, height: number): [number, number][] {
  const a = l.at.get(w.from)!, b = l.at.get(w.to)!, main = w.branch === downOf(flow.cards.find(c => c.id === w.from)!), below = main || (l.down && w.branch === "no");
  const from = below ? { x: a.x + (main ? EXIT : EXIT_NO), y: a.y + height, bottom: a.y + height, below } : { x: a.x + WIDTH, y: a.y + height / 2, bottom: a.y + height, below }, to = { x: b.x - 6, y: b.y + height / 2, top: b.y };   // 6: its dot stands out
  const d = wirePath(from, to, l.detours.get(w));
  // A curve: out, across in the middle, and in
  return d ? [...d.matchAll(/[MLQ](-?[\d.]+),(-?[\d.]+)/g)].map(m => [Number(m[1]), Number(m[2])]) : [[from.x, from.y], [(from.x + to.x) / 2, from.y], [(from.x + to.x) / 2, to.y], [to.x, to.y]];
}

test("no wire goes through a card or is drawn on another one, whatever branches off", () => {
  let seed = 11; const some = (n: number) => (seed = seed * 48271 % 2147483647) % n, wrong: string[] = [], mixed: string[] = [], framed: string[] = []; let all = 0, pieces = 0, names = 0;
  for (let round = 0; round < 400; round++) {
    // Branches that end or come together again, as in the flows people make
    const cards = [card("c0", "manual")], wires: Wire[] = [], open: { from: string; branch?: string }[] = [{ from: "c0" }], n = 3 + some(9);
    for (let i = 1; i < n && open.length; i++) {
      const c = card(`c${i}`, some(3) ? "delay" : "sun_is"), at = some(open.length), by = open.splice(at, 1)[0];
      cards.push(c); wires.push({ from: by.from, to: c.id, ...(by.branch ? { branch: by.branch } : {}) });
      if (c.type === "sun_is") open.push({ from: c.id, branch: "yes" }, { from: c.id, branch: "no" }); else open.push({ from: c.id });
      if (!some(5)) open.push({ from: by.from, branch: by.branch });
    }
    for (const [name, screen] of Object.entries({ LAPTOP, LARGE, PHONE })) {
      const height = 72, l = arrange({ cards, wires }, screen, new Map(cards.map(c => [c.id, height])));
      mixed.push(...shared(l, { cards, wires }, height).map(x => `${name} ${round}: ${x}`));
      const tasks = tasksOf(cards, wires), rect = new Map([...l.at].map(([id, o]) => [id, { ...o, w: WIDTH, h: height }])), frames = framesOf(tasks, rect, l);
      const on = (f: Frame, o: { x: number; y: number; w: number; h: number }) => f.x < o.x + o.w && o.x < f.x + f.w && f.y < o.y + o.h && o.y < f.y + f.h;
      for (const [i, f] of frames.entries()) {
        if (frames.some((o, j) => j > i && on(f, o))) framed.push(`${name} ${round}: two frames meet`);
        for (const [id, o] of rect) if (on(f, o) && tasks.get(id) !== f.task) framed.push(`${name} ${round}: ${id} in the frame of ${f.task}`);
      }
      for (const id of tasks.keys()) if (frames.filter(f => f.task === tasks.get(id) && on(f, rect.get(id)!)).length !== 1) framed.push(`${name} ${round}: ${id} has no frame`);
      pieces += frames.length; names += new Set(tasks.values()).size;
      for (const w of wires) {
        const p = wayOf(l, { cards, wires }, w, height); all++;
        for (const [id, o] of l.at) if (p.some(([x, y], i) => i && Math.min(x, p[i - 1][0]) < o.x + WIDTH - 2 && Math.max(x, p[i - 1][0]) > o.x + 2 && Math.min(y, p[i - 1][1]) < o.y + height - 2 && Math.max(y, p[i - 1][1]) > o.y + 2)) wrong.push(`${name} ${round}: ${w.from}-${w.to} through ${id}`);
      }
    }
  }
  assert.deepEqual(wrong.slice(0, 5), [], `${wrong.length} of ${all}`);
  assert.deepEqual(framed.slice(0, 8), [], `${framed.length} frames`);
  assert.ok(names > 500 && pieces < names * 1.3, `${pieces} frames for ${names} tasks`);
  assert.deepEqual(mixed.slice(0, 8), [], `${mixed.length} of ${all}`);
});

test("round a card a wire takes the short way, never out and back", () => {
  const cards = [card("w", "manual"), card("i", "sun_is"), card("y"), card("n"), card("m")], wires: Wire[] = [{ from: "w", to: "i" }, { from: "i", to: "y", branch: "yes" }, { from: "i", to: "n", branch: "no" }, { from: "n", to: "m" }];
  const l = arrange({ cards, wires }, LAPTOP, new Map(cards.map(c => [c.id, c.id === "m" ? 84 : 64]))), way = wayOf(l, { cards, wires }, wires[3], 64);
  assert.ok(way.every(([x, y], i) => !i || (x >= way[i - 1][0] && y >= way[i - 1][1])), JSON.stringify(way));
});

// Two wires drawn on top of each other for a way, though they neither leave the same dot nor lead to the same card
function shared(l: ReturnType<typeof arrange>, flow: { cards: FlowCard[]; wires: Wire[] }, height: number): string[] {
  const ways = flow.wires.map(w => ({ w, p: wayOf(l, flow, w, height) })), found: string[] = [];
  ways.forEach(({ w, p }, n) => { for (const { w: v, p: q } of ways.slice(n + 1)) {
    if (v.to === w.to || (v.from === w.from && v.branch === w.branch)) continue;
    const on = (i: 0 | 1) => p.some((a, k) => k && q.some((c, m) => { const b = p[k - 1], d = q[m - 1], o = i ? 0 : 1; return m && Math.abs(a[i] - b[i]) < 1 && Math.abs(c[i] - d[i]) < 1 && Math.abs(a[i] - c[i]) < 5 && Math.min(Math.max(a[o], b[o]), Math.max(c[o], d[o])) - Math.max(Math.min(a[o], b[o]), Math.min(c[o], d[o])) > 12; }));
    if (on(0) || on(1)) found.push(`${w.from}-${w.to} on ${v.from}-${v.to}`);
  } });
  return found;
}

test("what starts side by side stands equally far in, and its wire is never drawn on another one", () => {
  // Someone comes home: once the door opens, lights one after the other, and at the same time music
  const names = ["home", "door", "dark", "hall", "w1", "dim", "w2", "warm", "on", "volume", "play"], cards = names.map(id => card(id, id === "home" ? "manual" : id === "door" ? "wait_until" : id === "dark" ? "sun_is" : "delay"));
  const door = downOf(cards[1]), wires: Wire[] = [...names.slice(1, 8).map((to, i) => ({ from: names[i], to, ...(i === 1 ? { branch: door } : i === 2 ? { branch: "yes" } : {}) })), { from: "door", to: "on", branch: door }, { from: "on", to: "volume" }, { from: "volume", to: "play" }];
  for (const [name, screen] of Object.entries({ LAPTOP, LARGE, PHONE, WIDE: { width: 1500, height: 640 }, TALL: { width: 1000, height: 2000 } })) {
    const l = arrange({ cards, wires }, screen, new Map(cards.map(c => [c.id, 72]))), x = (id: string) => l.at.get(id)!.x;
    assert.deepEqual(shared(l, { cards, wires }, 72), [], name);
    const left = Math.min(...[...l.at.values()].filter(p => p.y === 0 && p.x <= x("on")).map(p => x("on") - p.x)), apart = (a: string, b: string) => x(b) - x(a);
    if (name !== "PHONE") assert.equal(apart("on", "volume"), apart("volume", "play"), name);   // there three steps make a turn
    if (name === "TALL") assert.equal(x("on"), x("dark"), name);
    assert.ok(name === "PHONE" || x("on") === x("dark") || left === 0, `${name}: ${JSON.stringify([...l.at])}`);
  }
});

test("what runs at the same time is in tasks, for the canvas and the AI alike", () => {
  const t = (ids: string, ...wires: [string, string, string?][]) => Object.fromEntries(tasksOf([...ids].map(id => ({ id })), wires.map(([from, to, branch]) => ({ from, to, ...(branch ? { branch } : {}) }))));
  assert.deepEqual(t("abcd", ["a", "b"], ["b", "c"], ["c", "d"]), {});                                                  // one after the other
  assert.deepEqual(t("abcd", ["a", "b", "yes"], ["b", "c"], ["a", "d", "no"]), {});                                        // one or the other
  assert.deepEqual(t("abc", ["a", "b"], ["a", "c"]), {});                                                                 // one card each
  assert.deepEqual(t("abcde", ["a", "b"], ["b", "c"], ["a", "d"], ["c", "e"], ["d", "e"]), { b: "1", c: "1", d: "2" });       // together again
  assert.deepEqual(t("abcd", ["a", "b"], ["b", "c"], ["a", "d"], ["c", "a"]), { b: "1", c: "1", d: "2" });                    // and back to the start
  assert.deepEqual(t("abcdefg", ["a", "b"], ["b", "c"], ["b", "d"], ["d", "e"], ["a", "f"], ["f", "g"]), { b: "1", c: "1.1", d: "1.2", e: "1.2", f: "2", g: "2" });
});

test("cards somebody placed stay, and their wires go round the others", () => {
  const cards = [card("a", "manual"), card("b"), card("c"), card("d")], wires: Wire[] = [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "a", to: "d" }], at = new Map([["a", { x: 0, y: 0 }], ["b", { x: 120, y: 100 }], ["c", { x: 240, y: 300 }], ["d", { x: 600, y: 120 }]]);
  const l = arrange({ cards, wires }, { width: 0, height: 0 }, new Map(cards.map(c => [c.id, 72])), at), b = at.get("b")!;
  assert.deepEqual([...l.at], [...at]);
  const p = wayOf(l, { cards, wires }, wires[2], 72);
  assert.ok(!p.some(([x, y], i) => i && Math.min(x, p[i - 1][0]) < b.x + WIDTH && Math.max(x, p[i - 1][0]) > b.x && Math.min(y, p[i - 1][1]) < b.y + 72 && Math.max(y, p[i - 1][1]) > b.y), JSON.stringify(p));
});

test("a task's second frame is the one that runs later, and its name stands above its first card", () => {
  const tasks = new Map([["a", "1"], ["b", "1"], ["c", "2"], ["d", "2"]]), at = (x: number, y: number) => ({ x, y, w: WIDTH, h: 72 });
  const frames = framesOf(tasks, new Map([["a", at(0, 900)], ["b", at(800, 0)], ["c", at(840, 400)], ["d", at(800, 520)]]));
  assert.deepEqual(frames.map(f => [f.task, f.continued, f.y > 800]), [["1", false, true], ["1", true, false], ["2", false, false]]);
  assert.ok(frames[2].x + frames[2].title > 840);
});
