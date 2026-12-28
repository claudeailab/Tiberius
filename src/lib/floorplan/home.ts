// Shared by the server and the pages (no Node imports): a home as data, which the AI makes from a sketch or from words
// (assistant.ts) and the page draws in 3D (draw-home.ts). Metres: x to the right, y down, as on the sketch.
import { z } from "zod";

export const FLOORS = ["wood", "light_wood", "dark_wood", "tile", "dark_tile", "marble", "carpet", "concrete", "stone", "decking", "grass", "gravel"] as const;
export const OPENINGS = ["door", "sliding_door", "garage_door", "window", "passage"] as const;
export const PATTERNS = ["grid", "brick", "checker", "herringbone", "hexagon"] as const;
export const SHAPES = ["box", "cylinder", "cone", "sphere", "ring", "prism", "lathe", "tube"] as const;
export const MATERIALS = ["matte", "satin", "gloss", "metal", "glass", "glow"] as const;
export const SIDES = ["up", "down", "left", "right"] as const;
export const FURNITURE = [
  "sofa", "armchair", "coffee_table", "tv", "bookshelf", "fireplace", "piano", "rug", "plant",
  "table", "round_table", "chair", "stool", "counter", "kitchen_sink", "hob", "fridge", "island",
  "bed", "nightstand", "wardrobe", "dresser", "desk", "office_chair",
  "toilet", "sink", "bath", "shower", "washer", "stairs",
  "car", "tree", "hedge", "pool", "sunbed", "parasol", "grill",
] as const;
export type Furniture = (typeof FURNITURE)[number];

const metre = z.number().min(-150).max(150), point = z.tuple([metre, metre]), size = z.number().min(0.05).max(60), tile = z.number().min(0.02).max(3), upTo = (most: number) => z.number().min(0.002).max(most), color = z.string().regex(/^#[0-9a-fA-F]{6}$/);

// A picture the AI draws itself, for a surface. It is only ever shown as an image, where a browser runs no scripts and fetches
// nothing; what would need either is refused all the same, and so is one that no browser could read
export function wrongSvg(s: string): string | null {
  if (!/^\s*<svg[\s>][\s\S]*<\/svg>\s*$/.test(s)) return "one whole <svg>…</svg>";
  if (/<\s*(script|foreignObject|image|iframe|style)\b|<[!?]|\son\w+\s*=|href\s*=\s*["'](?!#)|url\(\s*["']?(?!#)/i.test(s)) return "no scripts, styles, comments, images or links: only shapes, gradients, patterns and text";
  if (/&(?!(#\d+|#x[\da-f]+|amp|lt|gt|quot|apos);)/i.test(s)) return "& written as &amp;";
  if (!/^\s*<svg[^>]*\sviewBox\s*=/.test(s)) return "a viewBox";
  const open: string[] = [];
  for (const [, end, name, , alone] of s.matchAll(/<(\/?)([\w:-]+)((?:"[^"]*"|'[^']*'|[^"'>])*?)(\/?)>/g)) {
    if (end) { if (open.pop() !== name) return `</${name}> closed in the right order`; } else if (!alone) open.push(name);
  }
  return open.length ? `<${open.at(-1)}> closed` : null;
}
const svg = z.string().max(40_000).superRefine((s, c) => { const wrong = wrongSvg(s); if (wrong) c.addIssue({ code: "custom", message: `The SVG needs ${wrong}` }); });
const degrees = z.number().min(-360).max(360), up = z.number().min(-3).max(6), offset = z.number().min(-60).max(60);

// Anything there is no ready-made piece for: solids put together. at and size of a part: along x, along y, upwards, from the
// middle of the object on the floor (at: the middle of the part's underside). points: a prism's outline [x, y], a lathe's
// profile [distance from its axis, height], a tube's way [x, y, height]
const part = z.object({
  shape: z.enum(SHAPES), at: z.tuple([offset, offset, up]).default([0, 0, 0]), size: z.tuple([upTo(60), upTo(60), upTo(6)]),
  turn: z.tuple([degrees, degrees, degrees]).optional(), round: z.number().min(0).max(5).optional(),
  points: z.array(z.array(offset).min(2).max(3)).min(2).max(200).optional(),
  color: color.optional(), material: z.enum(MATERIALS).optional(), svg: svg.optional(),
}).refine(p => !["prism", "lathe", "tube"].includes(p.shape) || (p.points?.length ?? 0) >= (p.shape === "prism" ? 3 : 2), "This shape needs points").refine(p => p.shape !== "tube" || p.points!.every(x => x.length === 3), "A tube's points are [x, y, height]");
export type Part = z.infer<typeof part>;

export const home = z.object({
  light: z.enum(["evening", "day"]).default("evening"),
  wallColor: color.optional(),
  walls: z.array(z.object({ from: point, to: point, outer: z.boolean().default(false), height: z.number().min(0.05).max(3).optional(), thick: z.number().min(0.02).max(1.5).optional(), color: color.optional() })).max(600),
  openings: z.array(z.object({ type: z.enum(OPENINGS), at: point, width: z.number().min(0.3).max(12),
    // A door: the end of the opening its hinges are on, and the side its leaf swings to. Without them it opens where there is room
    hinge: z.enum(SIDES).optional(), opens: z.enum(SIDES).optional(), closed: z.boolean().optional(), color: color.optional(),
    sill: z.number().min(0).max(1.1).optional() })).max(300),   // sill: how high a window begins
  rooms: z.array(z.object({ name: z.string().max(60), polygon: z.array(point).min(3).max(60), floor: z.enum(FLOORS), color: color.optional(), level: z.number().min(-1.5).max(1).optional(),
    svg: svg.optional(), svgSize: z.tuple([upTo(60), upTo(60)]).optional(),   // drawn on the floor: once over all of it, or again and again in this size
    tiles: z.object({ size: z.tuple([tile, tile]), pattern: z.enum(PATTERNS).default("grid"), diagonal: z.boolean().optional(), color2: color.optional(), joint: color.optional() }).optional() })).min(1).max(80),
  furniture: z.array(z.object({ type: z.enum(FURNITURE), at: point, size: z.tuple([size, size]), face: z.enum(SIDES).default("down"), turn: degrees.optional(), color: color.optional() })).max(400),
  objects: z.array(z.object({ name: z.string().max(60), at: point, turn: degrees.optional(), parts: z.array(part).min(1).max(150) })).max(200).default([]),
  // Where its walls are on the picture it was made from (percent: left, top, right, bottom), so that devices placed on
  // that picture keep their places
  picture: z.tuple([z.number(), z.number(), z.number(), z.number()]).refine(([l, t, r, b]) => r - l > 5 && b - t > 5).optional().catch(undefined),
});
export type Home = z.infer<typeof home>;
export type Point = [number, number];
export type Tiles = NonNullable<Home["rooms"][number]["tiles"]>;

// How high the floor is at a place
export const levelAt = (h: Home, at: Point) => h.rooms.find(r => inside(at, r.polygon))?.level ?? 0;
export const WALL = 1.25;   // as high as walls are drawn: cut, so that the rooms can be looked into

export function bounds(h: Home) {
  const all = [...h.walls.flatMap(w => [w.from, w.to]), ...h.rooms.flatMap(r => r.polygon)], xs = all.map(p => p[0]), ys = all.map(p => p[1]);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

export function inside([x, y]: Point, polygon: Point[]) {
  let is = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[i], [bx, by] = polygon[j];
    if (ay > y !== by > y && x < (bx - ax) * (y - ay) / (by - ay) + ax) is = !is;
  }
  return is;
}

// ---- Whether it can be a home ----

export type Wall = Home["walls"][number];
const long = (w: Wall) => Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
// How far along a wall a point is, and how far beside it
export function onWall(w: Wall, [x, y]: Point) {
  const l = long(w) || 1, ux = (w.to[0] - w.from[0]) / l, uy = (w.to[1] - w.from[1]) / l, dx = x - w.from[0], dy = y - w.from[1];
  return { along: dx * ux + dy * uy, beside: Math.abs(dx * uy - dy * ux) };
}
// The wall an opening is in: the nearest one it fits on
export function wallOf(h: Home, o: Home["openings"][number]) {
  let best = -1, least = 0.2;
  h.walls.forEach((w, n) => { const p = onWall(w, o.at); if (p.beside < least && p.along > 0 && p.along < long(w)) { best = n; least = p.beside; } });
  return best;
}

// Which way of a line a side of the plan is: 1 along it, -1 against it, 0 across it
const WAY = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] } as const;
const along = (side: (typeof SIDES)[number], x: number, y: number) => { const d = WAY[side][0] * x + WAY[side][1] * y; return Math.abs(d) < 0.35 ? 0 : Math.sign(d); };
// A door's hinges: 1 at the wall's start, -1 at its end; its leaf: 1 to the right of the wall's direction on the plan, -1 to the left. undefined: not said
export function swing(w: Wall, o: Home["openings"][number]) {
  const l = long(w) || 1, x = (w.to[0] - w.from[0]) / l, y = (w.to[1] - w.from[1]) / l;
  return { hinge: o.hinge && -along(o.hinge, x, y), side: o.opens && along(o.opens, -y, x) };
}

type Box = [number, number, number, number];
const boxOf = (f: Home["furniture"][number]): Box => {
  const a = (f.turn ?? 0) * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)), w = (f.size[0] * c + f.size[1] * s) / 2, d = (f.size[0] * s + f.size[1] * c) / 2;
  return [f.at[0] - w, f.at[1] - d, f.at[0] + w, f.at[1] + d];
};
const shared = (a: Box, b: Box) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const area = (b: Box) => (b[2] - b[0]) * (b[3] - b[1]);
const LOOSE = new Set<Furniture>(["rug", "chair", "stool", "office_chair", "plant", "parasol", "tree"]);   // under, on or beside other things
const spot = ([x, y]: Point) => `${+x.toFixed(2)},${+y.toFixed(2)}`;

// What is wrong with it, for the AI to correct. wrong: it can't be drawn right; poor: it can, but it isn't good
export function check(h: Home): { wrong: string[]; poor: string[] } {
  const wrong: string[] = [], poor: string[] = [], b = bounds(h);
  if (b.right - b.left < 1.5 || b.bottom - b.top < 1.5) wrong.push("The home is smaller than 1.5 m. Coordinates are metres");
  if (b.right - b.left > 120 || b.bottom - b.top > 120) wrong.push("The home is larger than 120 m. Coordinates are metres");
  h.walls.forEach((w, n) => { if (long(w) < 0.05) wrong.push(`Wall ${n} has no length`); });
  const taken = new Map<number, { from: number; to: number; at: string }[]>();
  for (const o of h.openings) {
    const n = wallOf(h, o), name = `The ${o.type} at ${spot(o.at)}`;
    if (n < 0) { wrong.push(`${name} isn't on a wall`); continue; }
    const { along } = onWall(h.walls[n], o.at), from = along - o.width / 2, to = along + o.width / 2, others = taken.get(n) ?? [];
    if (from < -0.05 || to > long(h.walls[n]) + 0.05) wrong.push(`${name} is wider than what is left of its wall there`);
    const { hinge, side } = swing(h.walls[n], o);
    if (hinge === 0) wrong.push(`${name} can't have its hinges ${o.hinge}: its wall runs the other way`);
    if (side === 0) wrong.push(`${name} can't open ${o.opens}: its wall runs that way`);
    const other = others.find(t => from < t.to - 0.02 && to > t.from + 0.02);
    if (other) wrong.push(`${name} overlaps the opening at ${other.at}`);
    taken.set(n, [...others, { from, to, at: spot(o.at) }]);
  }
  for (const f of h.furniture) {
    const name = `The ${f.type} at ${spot(f.at)}`, box = boxOf(f), room = h.rooms.find(r => inside(f.at, r.polygon));
    if (!room) { wrong.push(`${name} isn't in a room`); continue; }
    // Its corners, a hand's width in: walls have a thickness and rooms share their edges
    const inset = Math.min(0.15, f.size[0] / 3, f.size[1] / 3);
    const corners: Point[] = [[box[0] + inset, box[1] + inset], [box[2] - inset, box[1] + inset], [box[2] - inset, box[3] - inset], [box[0] + inset, box[3] - inset]];
    if (corners.some(c => !h.rooms.some(r => (r === room || !walled(h, f.at, c)) && inside(c, r.polygon)))) poor.push(`${name} goes through the wall of ${room.name || "its room"}`);
    if (f.type === "rug") continue;
    const door = h.openings.find(o => {
      if (o.type === "window") return false;
      const w = h.walls[wallOf(h, o)];
      if (!w) return false;
      const flat = Math.abs(w.to[0] - w.from[0]) > Math.abs(w.to[1] - w.from[1]), half = o.width / 2 - 0.05;
      return shared(box, flat ? [o.at[0] - half, o.at[1] - 0.5, o.at[0] + half, o.at[1] + 0.5] : [o.at[0] - 0.5, o.at[1] - half, o.at[0] + 0.5, o.at[1] + half]) > 0.03;
    });
    if (door) poor.push(`${name} is in the way of the ${door.type} at ${spot(door.at)}`);
  }
  for (const o of h.objects) if (o.at[0] < b.left - 0.5 || o.at[0] > b.right + 0.5 || o.at[1] < b.top - 0.5 || o.at[1] > b.bottom + 0.5) wrong.push(`${o.name} at ${spot(o.at)} is outside the home. Give it a room, such as a garden`);
  const solid = h.furniture.filter(f => !LOOSE.has(f.type));
  solid.forEach((f, i) => solid.slice(i + 1).forEach(g => {
    if (shared(boxOf(f), boxOf(g)) > 0.15 * Math.min(area(boxOf(f)), area(boxOf(g)))) poor.push(`The ${f.type} at ${spot(f.at)} and the ${g.type} at ${spot(g.at)} stand in each other`);
  }));
  return { wrong, poor };
}
// Whether a wall stands between two points
function walled(h: Home, a: Point, b: Point) {
  const side = (p: Point, q: Point, r: Point) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return h.walls.some(w => side(w.from, w.to, a) !== side(w.from, w.to, b) && side(a, b, w.from) !== side(a, b, w.to));
}

// ---- The view: from above and a little from the front, always the same for the same home ----

const TILT = 20 * Math.PI / 180, FAR = 2.3, EDGE = 0.035;
const ICON = 0.5;   // a device stands this high: about the middle of what it is put on
const SIN = Math.sin(TILT), COS = Math.cos(TILT);

export function view(h: Home) {
  const b = bounds(h), cx = (b.left + b.right) / 2, cz = (b.top + b.bottom) / 2, away = Math.max(b.right - b.left, (b.bottom - b.top) * 1.2, 4) * FAR;
  const eye: [number, number, number] = [cx, away * COS, cz + away * SIN];
  // Where a point is seen: sideways and upwards, per metre of distance
  const seen = (x: number, y: number, z: number) => {
    const dy = y - eye[1], dz = z - eye[2], deep = -dy * COS - dz * SIN;
    return { x: (x - eye[0]) / deep, y: (dy * SIN - dz * COS) / deep };
  };
  const tallest = Math.max(WALL, ...h.walls.map(w => w.height ?? 0), ...h.objects.flatMap(o => o.parts.map(p => Math.min(4, p.at[2] + p.size[2]))));
  const o = 0.25, all = [b.left - o, b.right + o].flatMap(x => [b.top - o, b.bottom + o].flatMap(z => [0, tallest].map(y => seen(x, y, z))));
  let left = Math.min(...all.map(p => p.x)), right = Math.max(...all.map(p => p.x)), low = Math.min(...all.map(p => p.y)), high = Math.max(...all.map(p => p.y));
  const edge = Math.max(right - left, high - low) * EDGE;
  left -= edge; right += edge; low -= edge; high += edge;
  const onPicture = (x: number, y: number, z: number) => { const p = seen(x, y, z); return { x: (p.x - left) / (right - left) * 100, y: (high - p.y) / (high - low) * 100 }; };
  return {
    onPicture,
    eye, at: [cx, 0, cz] as [number, number, number], frame: { left, right, low, high }, away, ratio: (right - left) / (high - low),
    // On the picture (percent) for a place in the home, and back
    toPicture: ([x, z]: Point) => onPicture(x, ICON, z),
    toHome: (p: { x: number; y: number }): Point => {
      const sx = left + p.x / 100 * (right - left), sy = high - p.y / 100 * (high - low);
      // The line from the eye through that point, down to the height of an icon
      const down = -COS + sy * SIN, forth = -SIN - sy * COS, t = (ICON - eye[1]) / down;
      return [eye[0] + sx * t, eye[2] + forth * t];
    },
  };
}

// The part of its picture (percent) the home itself takes, without the empty border around it: what a screen is filled with
export interface HomePart { left: number; top: number; right: number; bottom: number }
export function homeOn(h: Home): HomePart {
  const { onPicture } = view(h), at: { x: number; y: number }[] = [];
  const box = ([x, z]: Point, around: number, low: number, high: number) => { for (const dx of [-around, around]) for (const dz of [-around, around]) for (const y of [low, high]) at.push(onPicture(x + dx, y, z + dz)); };
  for (const w of h.walls) for (const p of [w.from, w.to]) box(p, w.outer ? 0.25 : (w.thick ?? 0.12) / 2, w.outer ? -0.2 : 0, w.height ?? WALL);
  for (const r of h.rooms) for (const p of r.polygon) box(p, 0, Math.min(0, r.level ?? 0) - 0.2, r.level ?? 0);
  // What stands outside its rooms or higher than its walls: a pool, a tree
  const indoors = (p: Point) => h.rooms.some(r => inside(p, r.polygon));
  for (const f of h.furniture) if (!indoors(f.at)) box(f.at, Math.hypot(...f.size) / 2, 0, WALL);
  for (const o of h.objects) for (const p of o.parts) {
    const long = Math.max(p.turn ? Math.hypot(...p.size) : Math.hypot(p.size[0], p.size[1]), ...(p.points ?? []).map(q => 2 * Math.hypot(q[0], q[1])));
    const top = levelAt(h, o.at) + p.at[2] + (p.turn ? long : p.size[2]), reach = Math.hypot(p.at[0], p.at[1]) + long / 2;
    if (!indoors(o.at) || top > WALL) box(o.at, reach, Math.min(0, p.at[2]), top);
  }
  const xs = at.map(p => p.x), ys = at.map(p => p.y), cut = (n: number) => Math.min(100, Math.max(0, n));
  return { left: cut(Math.min(...xs)), top: cut(Math.min(...ys)), right: cut(Math.max(...xs)), bottom: cut(Math.max(...ys)) };
}

// The same places in the home on its new picture. was: the home the picture before was drawn from; without one that was the
// household's own picture, and the new home says where its walls are on it
export function moved<T extends { x: number; y: number }>(items: T[], was: Home | undefined, now: Home): T[] {
  const to = view(now), from = was && view(was), b = bounds(now), pic = now.picture;
  if (!from && !pic) return items;
  const cut = (n: number) => Math.round(Math.min(99, Math.max(1, n)) * 100) / 100;
  return items.map(i => {
    const at: Point = from ? from.toHome(i) : [b.left + (i.x - pic![0]) / (pic![2] - pic![0]) * (b.right - b.left), b.top + (i.y - pic![1]) / (pic![3] - pic![1]) * (b.bottom - b.top)];
    const p = to.toPicture(at);
    return { ...i, x: cut(p.x), y: cut(p.y) };
  });
}
