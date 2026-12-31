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
