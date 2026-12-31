import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_DATETIME, lengthInWords, monthOf, timeInWords } from "@/lib/datetime";
import { buildDashboard, describe } from "@/lib/dashboards/build";
import { CLOCKS, FORECASTS, inStyle, TYPE_ONLY } from "@/lib/dashboards/styles";
import { card, CLOCK_FACES, EMPTY_LAYOUT, newCard, restyle, sizeOf, WEATHER_VIEWS, type Card } from "@/lib/dashboards/types";

test("the time in words", () => {
  const at = (h: number, m: number) => timeInWords(h * 60 + m);
  assert.deepEqual([at(0, 0), at(12, 0), at(7, 0), at(19, 20), at(7, 15), at(7, 30), at(7, 45), at(23, 50), at(11, 31), at(7, 1), at(7, 23), at(12, 5), at(23, 59)],
    ["Midnight", "Noon", "Seven o'clock", "Twenty past seven", "Quarter past seven", "Half past seven", "Quarter to eight", "Ten to midnight", "Twenty-nine minutes to noon", "One minute past seven", "Twenty-three minutes past seven", "Five past noon", "One minute to midnight"]);
  assert.deepEqual([0, 59, 60, 312].map(m => lengthInWords(m * 60_000)), ["0 min", "59 min", "1 h", "5 h 12 min"]);
});

test("a month starts on its weekday, in the configured timezone", () => {
  assert.deepEqual(monthOf(new Date("2026-12-31T12:00:00Z"), DEFAULT_DATETIME), { name: "December 2026", before: 1, days: 31 });
  assert.deepEqual(monthOf(new Date("2026-12-31T23:30:00Z"), { ...DEFAULT_DATETIME, timezone: "Asia/Tokyo" }), { name: "January 2027", before: 4, days: 31 });
  assert.equal(monthOf(new Date("2028-02-10T12:00:00Z"), DEFAULT_DATETIME).days, 29);
});

test("each way to show the time and the weather is one of its own, and every face and view is offered", () => {
  for (const ways of [CLOCKS, FORECASTS]) for (const w of ways) {
    const c = newCard(w.draft, "c", []);
    assert.ok(card.safeParse(c).success, w.label);
    assert.deepEqual(ways.filter(x => inStyle(c, x)).map(x => x.label), [w.label]);
  }
  assert.deepEqual(CLOCKS.flatMap(s => s.draft.face ?? []), [...CLOCK_FACES]);
  assert.deepEqual(new Set(FORECASTS.flatMap(s => s.draft.view ?? [])), new Set(WEATHER_VIEWS));
  // As they were saved before there were any others
  const old = (o: Partial<Card>) => ({ ...newCard({ type: "clock" }, "c", []), ...o }) as Card;
  assert.ok(inStyle(old({}), CLOCKS[0]) && inStyle(old({ show: "date" }), CLOCKS[2]) && inStyle(old({ type: "weather", days: 3 }), FORECASTS[0]) && inStyle(old({ type: "weather" }), FORECASTS[0]));
  // Another face takes its own size, and leaves nothing of the first
  const round = restyle(newCard(CLOCKS[0].draft, "c", []), { ...TYPE_ONLY, ...CLOCKS[3].draft });
  assert.deepEqual([round.show, round.face, round.w, round.h], [undefined, "round", ...Object.values(sizeOf(round))]);
});

test("the AI chooses how the time and the weather look", () => {
  let n = 0;
  const build = (cards: object[], now = EMPTY_LAYOUT, id?: string) => buildDashboard({ name: "Hall", pages: [{ id, name: "Home", cards }] }, now, {}, [], [], () => `n${++n}`);
  const made = build([{ type: "clock", show: "round clock", seconds: true }, { type: "weather", show: "List of Days", days: 5 }, { type: "clock" }]);
  assert.ok(made.ok);
  const [a, b, c] = made.layout.pages[0].cards.toSorted((x, y) => Number(x.id.slice(1)) - Number(y.id.slice(1)));
  assert.deepEqual([a.face, a.seconds, b.view, b.days, c.face, c.show], ["round", true, "list", 5, undefined, "both"]);
  assert.deepEqual(new Set(describe("Hall", made.layout, {}).pages[0].cards.map(x => "show" in x ? x.show : null)), new Set(["Round Clock", "List of Days", "Time & Date"]));
  const page = made.layout.pages[0].id, changed = build([{ id: a.id, show: "Flip Clock" }, { id: b.id, days: 3 }, { id: c.id }], made.layout, page);
  assert.ok(changed.ok);
  const now = new Map(changed.layout.pages[0].cards.map(x => [x.id, x]));
  assert.deepEqual([now.get(a.id)!.face, now.get(b.id)!.view, now.get(b.id)!.days], ["flip", "list", 3]);
  const wrong = build([{ type: "weather", show: "Hologram" }]);
  assert.ok(!wrong.ok && /only as Now & Next Days/.test(wrong.errors[0]));
});
