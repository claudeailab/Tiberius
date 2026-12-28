import { strict as assert } from "node:assert";
import { test } from "node:test";
import { GAP, phoneBands } from "../src/lib/dashboards/phone";
import type { Card } from "../src/lib/dashboards/types";

const card = (id: string, type: Card["type"], x: number, y: number, w: number, h: number, more: Partial<Card> = {}) => ({ id, type, x, y, w, h, ...more }) as Card;
const door = (n: number, x: number, y: number) => card(`door${n}`, "tile", x, y, 4, 2);
const shape = (cards: Card[]) => phoneBands(cards).map(b => "card" in b ? b.card.id : b.cards.map(p => `${p.card.id}:${p.span}`).join(" "));

// Every line is full: each column from top to bottom, no card over another
function full(cards: Card[]) {
  const bands = phoneBands(cards), ids = bands.flatMap(b => "card" in b ? [b.card.id] : b.cards.map(p => p.card.id));
  assert.deepEqual([...ids].sort(), cards.map(c => c.id).sort());
  for (const b of bands) if (!("card" in b)) for (let col = 0; col < 4; col++) {
    const own = b.cards.filter(p => col >= p.col && col < p.col + p.span).sort((a, z) => a.y - z.y);
    let y = 0;
    for (const p of own) { assert.ok(Math.abs(p.y - y) < 0.01, `${p.card.id} at ${p.y}, not ${y}`); y = p.y + p.h + GAP; }
    assert.ok(Math.abs(y - GAP - b.height) < 0.01, `column ${col} ends at ${y - GAP} of ${b.height}`);
  }
}

test("on a phone, small cards stack beside a tall one", () => {
  const page = [card("music", "media", 0, 0, 7, 5), card("ac", "thermostat", 7, 0, 6, 12), card("weather", "weather", 13, 0, 7, 4), card("screen", "camera", 0, 5, 7, 7), ...[1, 2, 3, 4, 5, 6].map(n => door(n, 20, n * 2 - 2))];
  assert.deepEqual(shape(page), ["music:4", "ac:2 door1:2 door2:2 door3:2 door4:2 door5:2 door6:2", "weather:4", "screen:4"]);
  full(page);
});

test("on a phone, a card with nothing to go beside it takes the line", () => {
  assert.deepEqual(shape([card("ac", "thermostat", 0, 0, 6, 12), door(1, 6, 0)]), ["ac:4", "door1:4"]);
  assert.deepEqual(shape([door(1, 0, 0), door(2, 4, 0), door(3, 8, 0)]), ["door1:2 door2:2", "door3:4"]);
  assert.deepEqual(shape([1, 2, 3].map(n => card(`i${n}`, "tile", n * 2, 0, 2, 2))), ["i1:1 i2:1 i3:2"]);
});

test("on a phone, cards stay under their heading", () => {
  const page = [card("t1", "text", 0, 0, 24, 1), card("ac", "thermostat", 0, 1, 6, 12), door(1, 6, 1), card("t2", "text", 0, 13, 24, 1), door(2, 0, 14), door(3, 4, 14)];
  assert.deepEqual(shape(page), ["t1:4", "ac:4", "door1:4", "t2:4", "door2:2 door3:2"]);
});

test("on a phone, no page leaves an empty place", () => {
  let seed = 7;
  const next = (n: number) => (seed = seed * 48271 % 2147483647) % n;
  for (let run = 0; run < 400; run++) full(Array.from({ length: 1 + next(12) }, (_, n) => card(`c${n}`, (["tile", "thermostat", "sensor", "camera", "device", "text"] as const)[next(6)], next(20), next(20), 1 + next(12), 1 + next(12))));
});
