// Writes src/lib/integrations/infrared/protocols.json: what each protocol of the library can be told. Nothing in it is typed
// by hand: every setting is sent and read back, and only what comes back the same counts. Brands: SupportedProtocols.md.
// From the repository's root, after build.sh:  sh vendor/irremoteesp8266/describe.sh
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FANS, FLAGS, SIDES, SWINGS, libraryProtocols, modelsOf, signalFor, stateAfter, type Flag, type LibraryState } from "@/lib/integrations/infrared/library";

const source = process.argv[2], signals = JSON.parse(readFileSync("tests/infrared-signals.json", "utf8")) as { protocol: string }[];
const recorded = new Set(signals.map(s => s.protocol));
const MODES = ["cool", "heat", "dry", "fan", "auto"];
const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, n) => x === b[n]);
const plain: LibraryState = { on: true, mode: "cool", temp: 22, fan: "auto", swing: "off", side: "off" };

// Its speeds by how many there are, slowest first
const ORDER = ["min", "low", "medium", "mediumhigh", "high", "max"];
const WINDS: string[][] = [[], ["low"], ["low", "high"], ["low", "medium", "high"], ["low", "mediumlow", "mediumhigh", "high"], ["low", "mediumlow", "medium", "mediumhigh", "high"], ["low", "mediumlow", "medium", "mediumhigh", "high", "max"]];
const span = (t: number[]) => { const step = t[1] - t[0]; return t.length > 2 && t.every((x, n) => x === t[0] + n * step) ? { from: t[0], to: t.at(-1)!, step } : t; };

function describe(protocol: string, model: number) {
  const send = (next: Partial<LibraryState>, before: Partial<LibraryState> = {}) => {
    try { const b = { ...plain, ...before }; return stateAfter(protocol, model, signalFor(protocol, model, { ...plain, ...next }, b).timings, b); } catch { return null; }
  };
  const raw = (next: Partial<LibraryState>, before: Partial<LibraryState>) => signalFor(protocol, model, { ...plain, ...next }, { ...plain, ...before }).timings;
  if (!send({})) return null;
  const modes: Record<string, { temps: number[]; fans: string[] }> = {};
  for (const mode of MODES) {
    const fits = (o: Partial<LibraryState>) => { const s = send({ mode, ...o }); return s && s.on && s.mode === mode ? s : null; };
    if (!fits({})) continue;
    const temps = []; for (let t = 5; t <= 40; t += 0.5) if (fits({ temp: t })?.temp === t) temps.push(t);
    modes[mode] = { temps: temps.length > 2 ? temps : [], fans: FANS.filter(fan => fits({ fan })?.fan === fan) };
  }
  // On and off, and back, whatever it was before
  const swaps = (k: string, on: string | boolean, off: string | boolean) => [[on, off], [off, off], [off, on], [on, on]].every(([next, was]) => send({ [k]: next }, { [k]: was })?.[k as "swing"] === next);
  const places = (k: "swing" | "side", list: Record<string, number>) => {
    const found = Object.keys(list).filter(p => send({ [k]: p })?.[k] === p);
    const steady = found.filter(p => found.every(q => send({ [k]: p }, { [k]: q })?.[k] === p));
    return steady.length > 1 ? steady : [];
  };
  const extras = (Object.keys(FLAGS) as Flag[]).filter(k => swaps(k, true, false));
  const works = (on: boolean, was: boolean) => send({ on }, { on: was })?.on === on;
  if (![true, false].every(on => [true, false].every(was => works(on, was)))) console.log(`${protocol} ${model}: its power doesn't read back`, [true, false].map(on => [true, false].map(was => works(on, was))));
  const used = ORDER.filter(f => Object.values(modes).some(m => m.fans.includes(f))), words = WINDS[used.length], fans = Object.fromEntries([["auto", "auto"], ...used.map((f, n) => [words[n], f])]);
  return {
    power: same(raw({ on: true }, { on: true }), raw({ on: false }, { on: false })) ? "toggle" : "set", reads: takenFor(protocol, model, modes),
    entry: { fans, modes: Object.fromEntries(Object.entries(modes).map(([m, x]) => [m, { temps: span(x.temps), winds: Object.keys(fans).filter(w => x.fans.includes(fans[w])) }])), swing: places("swing", SWINGS), side: places("side", SIDES), extras },
  };
}
// Which models the library takes this one's signals for, setting by setting: those it can't tell apart share them
import { heard } from "@/lib/integrations/infrared/library";
const takenFor = (protocol: string, model: number, modes: Record<string, { temps: number[]; fans: string[] }>) => [...new Set(Object.entries(modes).flatMap(([mode, { temps, fans }]) =>
  [...fans.map(fan => ({ mode, fan })), ...temps.map(temp => ({ mode, temp }))].map(o => { const s = { ...plain, ...o }; return heard(signalFor(protocol, model, s, s).timings).find(h => h.protocol === protocol)?.model ?? -1; })))].sort((a, b) => a - b);

// Brand by protocol, from the "Supports" list of each header. A model names its protocol in brackets where a file has several
const all = libraryProtocols().filter(p => p !== "KELON168"), files = readdirSync(join(source, "src")).filter(f => /^ir_.*\.h$/.test(f));
const brands = new Map<string, Set<string>>();
for (const f of files) {
  const own = readFileSync(join(source, "src", f.replace(/h$/, "cpp")), "utf8"), here = all.filter(p => new RegExp(`(decode_type_t::)?\\b${p};`).test(own)), stem = f.slice(3, -2).toUpperCase();
  for (const [, brand, model] of readFileSync(join(source, "src", f), "utf8").matchAll(/^\/\/+ +Brand: *([^,]+), *Model: *(.*)$/gm)) {
    const said = [...model.matchAll(/[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*/g)].map(m => m[0]), named = all.filter(p => said.includes(p)), other = /\([A-Z0-9]*_?[A-Z]*AC_?[0-9]*\)|\([A-Z]+[0-9]+\)/.test(model);
    const main = here.filter(p => [stem, `${stem}_AC`].includes(p)), mine = named.length ? named : other ? [] : main.length ? main : here;
    for (const p of mine) for (const b of brand.split("/")) (brands.get(p) ?? brands.set(p, new Set()).get(p)!).add(b.replace(/ \(.*\)$/, "").replace("Vailland", "Vaillant").trim());
  }
}
brands.get("MIDEA")!.add("Midea");   // its header lists the others only

// Without one, the name of its file is the maker's
for (const p of all.filter(x => !brands.has(x))) brands.set(p, new Set([p === "TEKNOPOINT" ? "Teknopoint" : p[0] + p.slice(1).split("_")[0].toLowerCase()]));

const out: Record<string, unknown> = {};
for (const key of all.sort()) {
  const models = modelsOf(key), keys = Object.keys(models).length ? Object.keys(models).map(Number) : [-1];
  const list = keys.map(m => ({ m, d: describe(key, m) })).filter(x => x.d);
  if (!list.length) throw new Error(`${key}: nothing it sends can be read`);
  out[key] = { brands: [...brands.get(key) ?? []].sort(), recorded: recorded.has(key), variants: list.map(({ m, d }) => ({ key: String(m), ...(list.length > 1 ? { name: models[m] } : {}), reads: d!.reads, power: d!.power, ...d!.entry })) };
}
writeFileSync("src/lib/integrations/infrared/protocols.json", `{\n${Object.entries(out).map(([k, v]) => ` ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(",\n")}\n}\n`);
console.log(Object.keys(out).length, "protocols;", Object.values(out).filter(v => !(v as { brands: string[] }).brands.length).length, "without a brand");
