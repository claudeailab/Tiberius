"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Boxes, CircleAlert, CircleCheck, Download, FileJson, House, Map, MapPin, MonitorSmartphone, Palette, Upload, Workflow, X } from "lucide-react";
import { SettingsPage } from "@/components/configuration/SettingsPage";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Spinner } from "@/components/ui/spinner";
import { useDateTime } from "@/components/DateTimeProvider";
import { redraw } from "@/lib/floorplan/redraw";
import { KINDS, KIND_NAMES, type Imported, type Kind, type Preview, type PreviewItem, type Taken } from "@/lib/transfer/file";
import { rowCard } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

const ICONS: Record<Kind, React.ElementType> = { zones: MapPin, areas: House, scenes: Palette, groups: Boxes, flows: Workflow, dashboards: MonitorSmartphone, floorplans: Map };
type Row = { id: number; name: string } & Partial<Pick<PreviewItem, "there" | "lost">>;
type Lists = Record<Kind, Row[]>;
const keyOf = (k: Kind, id: number) => `${k}:${id}`;
const allOf = (lists: Lists, which: (r: Row) => boolean = () => true) => new Set(KINDS.flatMap(k => lists[k].filter(which).map(r => keyOf(k, r.id))));
const takenOf = (lists: Lists, ticked: Set<string>) => Object.fromEntries(KINDS.map(k => [k, lists[k].filter(r => ticked.has(keyOf(k, r.id))).map(r => r.id)])) as Taken;
const countOf = (t: Taken) => KINDS.reduce((n, k) => n + t[k].length, 0);
const items = (n: number) => `${n} item${n === 1 ? "" : "s"}`;

// What came of the last file: what was imported, or why nothing was. It stays until it is closed or another file is opened
interface Result { error?: string; done?: Imported; file?: string; marks: Map<string, string>; drawing?: string[]; late?: string[] }
const markOf = (k: Kind, name: string) => `${k}:${name.trim().toLowerCase()}`;

// Without the pictures, which the server needs only for the import itself
const light = (file: unknown) => file && typeof file === "object" && "images" in file ? { ...file, images: undefined } : file;
async function send<T>(body: object): Promise<T | string> {
  const res = await fetch("/api/management/transfer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const json = await res?.json().catch(() => null);
  return res?.ok && json ? json as T : json?.error ?? "Tiberius didn't answer";
}

// Configuration → Settings → Backup: the zones, areas, scenes, flows, dashboards and floorplans in one file, and from such a file into
// another Tiberius. Both show the same columns to choose from, a kind in each, with the buttons at the bottom
export function BackupSettings({ items: here }: { items: Lists }) {
  const router = useRouter();
  const { formatDateTime } = useDateTime();
  const [without, setWithout] = useState(new Set<string>());   // left out of the export: anything new is in it by itself
  const [file, setFile] = useState<{ name: string; content: unknown; preview: Preview } | null>(null);
  const [into, setInto] = useState(new Set<string>());
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null), top = useRef<HTMLDivElement>(null);

  const all = allOf(here), out = new Set([...all].filter(k => !without.has(k)));
  const chosen = takenOf(here, out), count = countOf(chosen);
  const taking = file && takenOf(file.preview.items, into), taken = taking ? countOf(taking) : 0;
  const waiting = busy || !!result?.drawing;
  // The buttons are at the bottom, what they did is said on top
  const say = (r: Result) => { setResult(r); requestAnimationFrame(() => top.current?.scrollIntoView({ block: "nearest" })); };

  async function open(f: File | undefined) {
    if (!f || waiting) return;
    setBusy(true);
    setResult(null);
    let content: unknown = null;
    try { content = JSON.parse(await f.text()); } catch { /* said below */ }
    const preview = content === null ? "This isn't a file exported from Tiberius" : await send<Preview>({ file: light(content) });
    setBusy(false);
    if (typeof preview === "string") { setFile(null); say({ error: preview, file: f.name, marks: new globalThis.Map() }); return; }
    setFile({ name: f.name, content, preview });
    setInto(allOf(preview.items, r => !r.there));   // what is here already is replaced only when it is ticked
  }

  async function run() {
    if (!file || !taking) return;
    setBusy(true);
    setResult(null);
    const done = await send<Imported>({ file: file.content, take: taking });
    setBusy(false);
    if (typeof done === "string") { say({ error: done, marks: new globalThis.Map() }); return; }
    const marks = new globalThis.Map(KINDS.flatMap(k => file.preview.items[k].filter(r => taking[k].includes(r.id)).map(r => [markOf(k, r.name), r.there ? "Replaced" : "Imported"] as const)));
    const base: Result = { done, file: file.name, marks }, left = done.undrawn.map(p => p.name), late: string[] = [];
    setFile(null);
    say(left.length ? { ...base, drawing: left } : base);
    router.refresh();
    // One after the other: each takes the graphics card for some seconds
    for (const [n, p] of done.undrawn.entries()) {
      await redraw(p).catch(() => late.push(p.name));
      setResult({ ...base, late, drawing: n + 1 < left.length ? left.slice(n + 1) : undefined });
    }
  }

  return (
    <div className="flex min-h-full flex-col"
      onDragOver={e => { if (!waiting && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={e => { e.preventDefault(); setOver(false); void open(e.dataTransfer.files[0]); }}>
      <SettingsPage tab="Backup">
        <input ref={picker} type="file" accept=".json,application/json" hidden onChange={e => { void open(e.target.files?.[0]); e.target.value = ""; }} />
        <div ref={top} className={cn("scroll-mt-20 transition-shadow md:rounded-b-xl", over && "ring-2 ring-inset ring-primary")}>
          {result && <Outcome result={result} onClose={() => setResult(null)} />}
          {file && (
            <div className="space-y-1 text-sm wrap-break-word max-md:mb-3 md:border-b md:px-5 md:py-3">
              <p className="flex flex-wrap items-center gap-x-2.5"><FileJson aria-hidden className="h-4 w-4 shrink-0 text-brand" /><span className="min-w-0 font-semibold wrap-break-word">{file.name}</span>{file.preview.exported && !Number.isNaN(Date.parse(file.preview.exported)) && <span className="text-muted-foreground">exported {formatDateTime(file.preview.exported)}</span>}</p>
              {file.preview.integrations.length > 0 && <p className="text-warning">Not here: {file.preview.integrations.map(i => same(i.name, i.provider) ? i.name : `${i.name} (${i.provider})`).join(", ")}. Add {file.preview.integrations.length === 1 ? "it" : "them"} in Integrations first, or what uses {file.preview.integrations.length === 1 ? "it" : "them"} stays without its devices.</p>}
              {file.preview.bad.length > 0 && <p className="text-destructive">Couldn&apos;t be read: {file.preview.bad.join(", ")}</p>}
            </div>
          )}
          {file ? <Lists lists={file.preview.items} ticked={into} onChange={setInto} />
            : <Lists lists={here} ticked={out} onChange={s => setWithout(new Set([...all].filter(k => !s.has(k))))} marks={result?.marks} />}
          <div className="flex flex-wrap items-center justify-end gap-2 max-md:mt-3 max-md:[&>:not(p)]:flex-1 max-md:[&>:not(p)]:px-3 md:border-t md:px-5 md:py-3">
            <p className="min-w-0 flex-1 basis-56 text-sm max-md:basis-full text-muted-foreground">{file ? "What is already here stays, unless you tick it" : "Without passwords or tokens"}</p>
            {file ? (
              <>
                <Button variant="outline" onClick={() => setFile(null)} disabled={busy}>Cancel</Button>
                <Button onClick={run} loading={busy} disabled={!taken}><Upload className="mr-1.5 h-4 w-4" />Import{taken ? ` ${items(taken)}` : ""}</Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => picker.current?.click()} loading={busy} disabled={waiting}><Upload className="mr-1.5 h-4 w-4" />Import a File</Button>
                {count ? <a href={`/api/management/transfer/file?${KINDS.filter(k => chosen[k].length).map(k => `${k}=${chosen[k].join(",")}`).join("&")}`} download="tiberius.json" className={buttonVariants()}><Download className="mr-1.5 h-4 w-4" />Export {items(count)}</a>
                  : <Button disabled><Download className="mr-1.5 h-4 w-4" />Export</Button>}
              </>
            )}
          </div>
        </div>
      </SettingsPage>
    </div>
  );
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function Outcome({ result: { error, done, file, drawing, late }, onClose }: { result: Result; onClose: () => void }) {
  const Icon = error ? CircleAlert : CircleCheck;
  return (
    <div role={error ? "alert" : "status"} className={cn("flex items-start gap-2.5 text-sm max-md:mb-3 max-md:rounded-xl max-md:p-3 md:border-b md:px-5 md:py-3", error ? "bg-destructive/10" : "bg-success/10")}>
      <Icon aria-hidden className={cn("mt-0.5 h-4 w-4 shrink-0", error ? "text-destructive" : "text-success")} />
      <div className="min-w-0 flex-1 space-y-1 wrap-break-word">
        <p className="font-semibold">{error ?? `${items(done!.imported)} imported from ${file}`}</p>
        {error && file && <p className="text-muted-foreground">{file}</p>}
        {!!done?.replaced && <p className="text-muted-foreground">{done.replaced === done.imported ? "Replaced what was here by the same name" : `${done.replaced} of them replaced what was here by the same name`}</p>}
        {!!done?.off.length && <p className="text-warning">Turned off, as something they use isn&apos;t here: {done.off.join(", ")}</p>}
        {drawing && <p className="flex items-center gap-2 text-muted-foreground"><Spinner className="h-4 w-4" />Drawing {drawing[0]}{drawing.length > 1 ? ` and ${drawing.length - 1} more` : ""}. Keep this page open.</p>}
        {!!late?.length && <p className="text-warning">Drawn when you open it in a browser that can draw in 3D: {late.join(", ")}</p>}
      </div>
      <Button size="icon" variant="ghost" onClick={onClose} disabled={!!drawing} aria-label="Close" className="-my-1 h-7 w-7 shrink-0 max-md:h-9 max-md:w-9"><X className="h-4 w-4" /></Button>
    </div>
  );
}

// A column per kind (cards on a phone), each thing with its tick; the title's tick is for all of them. Every column draws a
// line on its left and top; those at the edge are cut off by the box
function Lists({ lists, ticked, onChange, marks }: { lists: Lists; ticked: Set<string>; onChange: (s: Set<string>) => void; marks?: Result["marks"] }) {
  const flip = (keys: string[], on: boolean) => { const next = new Set(ticked); for (const k of keys) if (on) next.add(k); else next.delete(k); onChange(next); };
  return (
    <div className="@container md:overflow-hidden">
      <div className="grid gap-3 md:grid-cols-2 md:gap-0 @md:md:grid-cols-3 @4xl:md:grid-cols-4">{KINDS.filter(k => lists[k].length || KINDS.every(x => !lists[x].length)).map(k => {
        const Icon = ICONS[k], keys = lists[k].map(r => keyOf(k, r.id)), on = keys.filter(x => ticked.has(x)).length;
        return (
          <div key={k} className={cn("min-w-0 md:-ml-px md:-mt-px md:border-l md:border-t", !keys.length && "max-md:hidden")}>
          <section aria-label={KIND_NAMES[k]} data-plain="md" className={cn(rowCard, "p-3")}>
            <label className={cn("flex min-h-9 items-center gap-2 text-sm font-semibold", keys.length ? "cursor-pointer" : "text-muted-foreground")}>
              {keys.length > 0 && <input type="checkbox" checked={on === keys.length} ref={el => { if (el) el.indeterminate = on > 0 && on < keys.length; }} onChange={() => flip(keys, on < keys.length)} aria-label={`All ${KIND_NAMES[k].toLowerCase()}`} className="h-4 w-4 shrink-0 accent-[var(--color-primary)]" />}
              <h2 className="min-w-0 flex-1">{KIND_NAMES[k]}</h2><Icon aria-hidden className="h-4 w-4 shrink-0 text-brand" />
            </label>
            {lists[k].map(r => {
              const at = keyOf(k, r.id), checked = ticked.has(at), mark = marks?.get(markOf(k, r.name));
              const state = r.there === undefined ? mark : !r.there ? "New" : checked ? "Replaces yours" : "Already here";
              return (
                <label key={r.id} className="-mx-1.5 flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1 text-sm transition-colors hover:bg-accent/50 max-md:min-h-11">
                  <input type="checkbox" checked={checked} onChange={() => flip([at], !checked)} className="h-4 w-4 shrink-0 accent-[var(--color-primary)]" />
                  <span className="min-w-0 flex-1">
                    <span className="block wrap-break-word">{r.name}</span>
                    {state && <span className={cn("block text-xs", state === "Already here" ? "text-muted-foreground" : state === "Replaces yours" ? "text-warning" : "text-success")}>{state}</span>}
                    {!!r.lost?.length && <span className="block text-xs wrap-break-word text-warning">Not here: {r.lost.slice(0, 4).join(", ")}{r.lost.length > 4 ? ` and ${r.lost.length - 4} more` : ""}</span>}
                  </span>
                </label>
              );
            })}
            {!keys.length && <p className="text-sm text-muted-foreground">None</p>}
          </section>
          </div>
        );
      })}</div>
    </div>
  );
}
