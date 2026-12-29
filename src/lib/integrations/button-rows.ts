// How a remote's buttons are arranged, whatever they were called: those whose names begin with the same words are one row
// ("Dim 20", "Dim 50", "Dim 100": Dim, with 20, 50 and 100), the digits are a keypad, all others stand together

export interface ButtonRow<T> { label: string; items: { item: T; text: string }[] }

const DIGITS = "Numbers";
// "Vol+" and "HDMI1" are two words too
const wordsOf = (name: string) => name.trim().replace(/([^\s\d+-])([+-]|\d+)$/u, "$1 $2").split(/[\s_]+/).filter(Boolean);
const same = (a: string | undefined, b: string | undefined) => !!a && a.toLowerCase() === b?.toLowerCase();
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const numberIn = (s: string) => /^\d+([.,]\d+)?\s?(%|°C?|K|min)?$/.test(s) ? parseFloat(s.replace(",", ".")) : NaN;

export function buttonRows<T extends { label: string }>(buttons: T[]): { rows: ButtonRow<T>[]; others: T[] } {
  const named = buttons.map(item => ({ item, words: wordsOf(item.label) }));
  const families = new Map<string, typeof named>(), others: T[] = [];
  for (const b of named) {
    const key = b.words.length === 1 && /^\d$/.test(b.words[0]) ? DIGITS : b.words.length > 1 ? b.words[0].toLowerCase() : "";
    if (key) families.set(key, [...(families.get(key) ?? []), b]);
  }
  const rows: ButtonRow<T>[] = [];
  for (const [key, list] of families) {
    if (list.length < 2) continue;
    if (key === DIGITS) {
      const at = (w: string) => Number(w) || 10;   // 0 is after 9, as on every remote
      rows.push({ label: DIGITS, items: list.sort((a, b) => at(a.words[0]) - at(b.words[0])).map(b => ({ item: b.item, text: b.words[0] })) });
      continue;
    }
    // As many first words as they all share, with something left of each
    let n = 1;
    while (list.every(b => b.words.length > n + 1 && same(b.words[n], list[0].words[n]))) n++;
    const items = list.map(b => ({ item: b.item, text: upper(b.words.slice(n).join(" ")) }));
    if (items.every(i => !isNaN(numberIn(i.text)))) items.sort((a, b) => numberIn(a.text) - numberIn(b.text));
    rows.push({ label: upper(list[0].words.slice(0, n).join(" ")), items });
  }
  const inRow = new Set(rows.flatMap(r => r.items.map(i => i.item)));
  for (const b of buttons) if (!inRow.has(b)) others.push(b);
  // On and off first
  rows.sort((a, b) => Number(/^power$/i.test(b.label)) - Number(/^power$/i.test(a.label)));
  return { rows, others };
}
