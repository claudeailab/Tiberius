"use client";

import { useRef, useState } from "react";
import { Copy, Pencil, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { PlayerList } from "@/components/integrations/PlaysOn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Segmented } from "@/components/ui/segmented";
import { useDateTime } from "@/components/DateTimeProvider";
import { DevicePick } from "@/components/automations/DevicePick";
import { PickMenu } from "@/components/automations/PickMenu";
import { copyText } from "@/lib/copy";
import { MONTH_NAMES, type Calendar } from "@/lib/automations/calendar";
import { formatCalendarDate, formatTimeOfDay, parseCalendarDate, parseTimeOfDay, type CalendarDate } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import { DAY_NAMES, TEXT_FACTS, newKey, textUses, valueText, wordsOf, type Catalog, type DeviceValue, type Other, type TextValue } from "@/lib/automations/flow-types";

// The fields the cards' settings are made of

export type Params = Record<string, unknown>;

export function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

// A time of day typed in the configured format; one that isn't a time leaves the card unfinished
export function ClockInput({ value, onChange, label }: { value: number; onChange: (m: number | undefined) => void; label: string }) {
  const { prefs } = useDateTime();
  const [text, setText] = useState(formatTimeOfDay(value, prefs));
  const parsed = parseTimeOfDay(text);
  return (
    <Input
      aria-label={label} inputMode="text" value={text} aria-invalid={parsed === null || undefined}
      onChange={e => { setText(e.target.value); onChange(parseTimeOfDay(e.target.value) ?? undefined); }}
      onBlur={() => { if (parsed !== null) setText(formatTimeOfDay(parsed, prefs)); }}
      placeholder={prefs.timeFormat === "24h" ? "07:30" : "7:30 AM"}
    />
  );
}

// A number typed freely: kept as typed, passed on while it is a number in range (else undefined, and the card shows as unfinished).
// optional: empty is fine
export function NumberInput({ value, onChange, label, min = -Infinity, max = Infinity, whole, optional }: { value: number | undefined; onChange: (n: number | undefined) => void; label: string; min?: number; max?: number; whole?: boolean; optional?: boolean }) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const parse = (t: string) => {
    const n = Number(t.trim().replace(",", "."));
    return t.trim() && Number.isFinite(n) && n >= min && n <= max && (!whole || Number.isInteger(n)) ? n : undefined;
  };
  return (
    <Input aria-label={label} inputMode={min < 0 ? "text" : whole ? "numeric" : "decimal"} value={text} aria-invalid={(parse(text) === undefined && !(optional && !text.trim())) || undefined}
      onChange={e => { setText(e.target.value); onChange(parse(e.target.value)); }} />
  );
}

// Minutes before or after sunrise or sunset
export function SunOffset({ value, onChange }: { value: number; onChange: (offset: number | undefined) => void }) {
  const [side, setSide] = useState<"before" | "after">(value < 0 ? "before" : "after");
  const [minutes, setMinutes] = useState<number | undefined>(Math.abs(value));
  const send = (s: typeof side, m: number | undefined) => onChange(m && s === "before" ? -m : m);
  return (
    <span className="flex items-center gap-2">
      <NumberInput label="Minutes" whole min={0} max={720} value={minutes} onChange={m => { setMinutes(m); send(side, m); }} />
      <span className="shrink-0"><Segmented value={side} options={[{ value: "before", label: "Before" }, { value: "after", label: "After" }]} onChange={s => { setSide(s); send(s, minutes); }} /></span>
    </span>
  );
}

// How long to wait, in the largest unit that gives a whole number (1.5 s stays 1.5 s)
export function WaitInput({ seconds, onChange, label = "Wait", max = 86_400 }: { seconds: number; onChange: (seconds: number | undefined) => void; label?: string; max?: number }) {
  const [unit, setUnit] = useState(seconds % 3600 === 0 ? 3600 : seconds % 60 === 0 ? 60 : seconds < 1 ? 0.001 : 1);
  const [amount, setAmount] = useState<number | undefined>(Math.round(seconds * 1000) / (unit * 1000));
  const total = (n: number | undefined, u: number) => { const s = n === undefined ? 0 : Math.round(n * u * 1000) / 1000; return s > 0 && s <= max ? s : undefined; };
  return (
    <span className="flex items-center gap-2">
      <NumberInput key={unit} label={label} min={0} max={max / unit} value={amount} onChange={n => { setAmount(n); onChange(total(n, unit)); }} />
      <Segmented value={String(unit)} options={[{ value: "0.001", label: "ms" }, { value: "1", label: "s" }, { value: "60", label: "min" }, { value: "3600", label: "h" }]}
        onChange={u => { setUnit(Number(u)); onChange(total(amount, Number(u))); }} />
    </span>
  );
}

// Any of a few things, each turned on by itself, in even columns
function Pills({ label, cols, items, value, onChange }: { label: string; cols: string; items: { value: number; label: string }[]; value: number[]; onChange: (v: number[]) => void }) {
  return (
    <div className={cn("grid gap-1.5", cols)} role="group" aria-label={label}>
      {items.map(x => {
        const on = value.includes(x.value);
        return (
          <button key={x.value} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter(v => v !== x.value) : [...value, x.value].sort((a, b) => a - b))}
            className={cn("rounded-full border py-1 text-center text-xs transition-colors", on ? "border-primary bg-primary text-primary-foreground" : "border-edge text-muted-foreground hover:text-foreground")}>
            {x.label}
          </button>
        );
      })}
    </div>
  );
}

const WEEKDAYS = DAY_NAMES.map((label, value) => ({ value, label })), MONTHS = MONTH_NAMES.map((m, i) => ({ value: i + 1, label: m.slice(0, 3) })), DATES = [...Array.from({ length: 31 }, (_, i) => ({ value: i + 1, label: String(i + 1) })), { value: 0, label: "Last" }];
const pad = (n: number) => String(n).padStart(2, "0"), some = (v: number[]) => v.length ? v : undefined;

// One date typed in the configured format
function DateInput({ value, onChange }: { value?: string; onChange: (on: string | undefined) => void }) {
  const { prefs } = useDateTime(), [y, m, d] = (value ?? "").split("-").map(Number);
  const shown = (x: CalendarDate) => formatCalendarDate(x, prefs), [text, setText] = useState(value ? shown({ y, m, d }) : ""), parsed = parseCalendarDate(text, prefs.dateFormat);
  return <Input aria-label="Date" value={text} aria-invalid={parsed === null || undefined} placeholder={shown({ y: 2027, m: 3, d: 14 })} onBlur={() => { if (parsed) setText(shown(parsed)); }}
    onChange={e => { setText(e.target.value); const x = parseCalendarDate(e.target.value, prefs.dateFormat); onChange(x ? `${x.y}-${pad(x.m)}-${pad(x.d)}` : ""); }} />;
}

// Which days: of the week, and only some months, dates or weeks, or one single day
export function CalendarInput({ value, onChange }: { value: Calendar; onChange: (c: Calendar) => void }) {
  const [kind, setKind] = useState(value.on !== undefined ? "one" : value.months || value.dates || value.weeks ? "some" : "any");
  return (
    <>
      {kind !== "one" && <Field label="Days" hint="None chosen: every day."><Pills label="Days" cols="grid-cols-7" items={WEEKDAYS} value={value.days ?? []} onChange={days => onChange({ days })} /></Field>}
      <Field label="Dates"><Segmented value={kind} options={[{ value: "any", label: "All year" }, { value: "some", label: "Some dates" }, { value: "one", label: "One date" }]}
        onChange={k => { setKind(k); onChange({ months: undefined, dates: undefined, weeks: undefined, on: k === "one" ? "" : undefined, ...(k === "one" ? { days: [] } : {}) }); }} /></Field>
      {kind === "one" && <Field label="Date" hint="Only on this day."><DateInput value={value.on} onChange={on => onChange({ on })} /></Field>}
      {kind === "some" && (
        <>
          <Field label="Months" hint="None chosen: every month."><Pills label="Months" cols="grid-cols-6" items={MONTHS} value={value.months ?? []} onChange={v => onChange({ months: some(v) })} /></Field>
          <Field label="Days of the month" hint="None chosen: every date."><Pills label="Days of the month" cols="grid-cols-8" items={DATES} value={value.dates ?? []} onChange={v => onChange({ dates: some(v) })} /></Field>
          <Field label="Weeks" hint={value.weeks ? "By the week's number in the year." : undefined}><Segmented value={value.weeks ?? "all"} options={[{ value: "all", label: "Every week" }, { value: "even", label: "Even" }, { value: "odd", label: "Odd" }]} onChange={w => onChange({ weeks: w === "all" ? undefined : w as "even" | "odd" })} /></Field>
        </>
      )}
    </>
  );
}

// A word the value can be, from a list: what the device was seen to say, and the rest it can say. Any other is typed
function WordInput({ words, value, now, onChange }: { words: string[]; value: string; now: string; onChange: (x: string) => void }) {
  const known = words.find(w => w.toLowerCase() === value.toLowerCase());
  const [typing, setTyping] = useState(!words.length);
  if (typing) return (
    <span className="flex items-center gap-2">
      <Input aria-label="Value" autoFocus={words.length > 0} value={value} onChange={e => onChange(e.target.value)} placeholder={now} />
      {words.length > 0 && <Button variant="outline" className="shrink-0" onClick={() => { setTyping(false); if (!known) onChange(""); }}>List</Button>}
    </span>
  );
  const list = known || !value ? words : [value, ...words];   // typed earlier: kept
  if (list.length === 2 && list.join("").length < 24 && known) return (
    <span className="flex items-center gap-2">
      <Segmented value={known} options={list.map(w => ({ value: w, label: w }))} onChange={onChange} />
      <Button variant="ghost" size="icon" aria-label="Type another value" title="Type another value" onClick={() => setTyping(true)}><Pencil className="h-4 w-4 text-muted-foreground" /></Button>
    </span>
  );
  return (
    <PickMenu label="Value" value={known ?? (value || undefined)} onChange={onChange} placeholder="Choose"
      items={list.map(w => ({ value: w, label: w, note: w === now ? "now" : undefined }))}
      other={{ label: "Type another value…", onChoose: typed => { if (typed) onChange(typed); else setTyping(true); } }} />
  );
}

// What to compare a value with: on/off, an option, a number, or a word
export function ValueInput({ v, op, value, said, onChange }: { v: DeviceValue; op: string; value: unknown; said: Record<string, string[]>; onChange: (x: string) => void }) {
  if (op === "above" || op === "below" || (v.kind === "number" && op !== "changes")) {
    return (
      <span className="flex items-center gap-2">
        <Input aria-label="Number" inputMode={/°|dBm/.test(v.unit ?? "") || (v.min ?? 0) < 0 ? "text" : "decimal"} value={String(value ?? "")} onChange={e => onChange(e.target.value)} placeholder={v.value !== null ? `Now ${v.value}` : "0"} />
        {v.unit && <span className="shrink-0 text-sm text-muted-foreground">{v.unit}</span>}
      </span>
    );
  }
  if (v.kind === "switch") return <Segmented value={(value as string) || "on"} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} onChange={onChange} />;
  if (v.kind === "online") return <Segmented value={(value as string) || "online"} options={[{ value: "online", label: "Online" }, { value: "offline", label: "Offline" }]} onChange={onChange} />;
  if (v.speakers) return <PlayerList of={{ options: v.options ?? [], speakers: v.speakers }} value={String(value ?? "")} onChange={onChange} />;
  if (v.kind === "option") return <PickMenu label="Option" value={value as string | undefined} items={v.options ?? []} onChange={onChange} placeholder="Choose" />;
  return <WordInput words={wordsOf(v, said)} value={String(value ?? "")} now={String(v.value ?? "")} onChange={onChange} />;
}

// Where a value comes from: written on the card (children), what another device or a variable is when the card runs, or the answer something before it brought
export function ValueFrom({ catalog, other, number, onChange, children }: { catalog: Catalog | null; other: Other | undefined; number: boolean; onChange: (o: Other | undefined) => void; children: React.ReactNode }) {
  const [from, setFrom] = useState(!other ? "value" : other.answer ? "answer" : other.variable !== undefined ? "variable" : "device");
  const device = catalog?.devices.find(d => d.ref === other?.device), start = { value: undefined, device: { device: "", key: "" }, variable: { variable: "" }, answer: { answer: true as const } };
  const choose = (x: string) => { setFrom(x); onChange(start[x as keyof typeof start]); };
  return (
    <>
      {from === "value" && children}
      {from === "value" ? <button type="button" onClick={() => choose("device")} className="-mt-2 self-start text-xs text-brand underline-offset-4 hover:underline max-md:py-1.5">Take the value from elsewhere</button>
        : <Field label="Value from" hint={from === "answer" ? "What the web request, message or AI before this card brought." : undefined}><Segmented value={from} options={[{ value: "value", label: "This card" }, { value: "device", label: "A device" }, { value: "variable", label: "A variable" }, { value: "answer", label: "The answer" }]} onChange={choose} /></Field>}
      {from === "variable" && <Field label="Variable"><VariablePick catalog={catalog} value={other?.variable} onChange={variable => onChange({ variable, plus: other?.plus })} /></Field>}
      {from === "device" && (
        <Field label="Device">
          <DevicePick devices={catalog?.devices ?? []} value={other?.device || undefined} onChange={ref => { const values = catalog?.devices.find(d => d.ref === ref)?.values.filter(v => v.kind !== "button" && (!number || v.kind === "number")) ?? []; onChange({ device: ref, key: (values.find(v => v.main) ?? values[0])?.key, plus: other?.plus }); }} filter={number ? d => d.values.some(v => v.kind === "number") : undefined} />
          {device && <PickMenu label="What" value={other?.key} placeholder="Choose what" onChange={(key: string) => onChange({ ...other, key })} items={device.values.filter(v => v.kind !== "button" && (!number || v.kind === "number")).map(v => ({ value: v.key, label: v.label, note: v.value !== null ? `now ${valueText(v, v.value)}` : undefined }))} />}
        </Field>
      )}
      {from !== "value" && number && <Field label="Plus" hint="To subtract, use a minus, such as -1. Leave empty to add nothing."><NumberInput label="Plus" optional value={other?.plus} onChange={plus => onChange({ ...other, plus })} /></Field>}
    </>
  );
}

// How a number is set: to a value (children), or so much more or less than it is now. back: or as it was before the flow changed it
export function SetHow({ params, set, unit, back, children }: { params: Params; set: (p: Params) => void; unit?: string; back?: boolean; children: React.ReactNode }) {
  const [how, setHow] = useState(params.back ? "back" : params.by !== undefined ? "by" : "to");
  return (
    <>
      <Field label="How" hint={how === "back" ? BACK : undefined}><Segmented value={how} options={[{ value: "to", label: "Set to" }, { value: "by", label: "Up or down" }, ...(back ? [{ value: "back", label: "As before" }] : [])]}
        onChange={x => { setHow(x); set({ by: undefined, back: x === "back" || undefined, other: undefined, ...(x === "to" ? {} : { value: undefined }) }); }} /></Field>
      {how === "to" && children}
      {how === "by" && <Field label={`By${unit ? ` (${unit})` : ""}`} hint="To go down, use a minus, such as -10. It stops at its lowest or highest value."><NumberInput label="By" value={params.by as number | undefined} onChange={by => set({ by: by || undefined })} /></Field>}
    </>
  );
}
export const BACK = "As it was before this run of the flow changed it.";

// Only those of them that a check before found
export const OnlyFound = ({ params, set }: { params: Params; set: (p: Params) => void }) => (
  <Field label="Which of them" hint={params.only ? "Those the last group check before this card found, or that started the flow." : undefined}>
    <Segmented value={params.only ? "found" : "all"} options={[{ value: "all", label: "All of them" }, { value: "found", label: "Only those found" }]} onChange={x => set({ only: x === "found" ? "found" : undefined })} />
  </Field>
);

const Box = ({ name, on, onChange, className, disabled }: { name: string; on: boolean; onChange: (on: boolean) => void; className?: string; disabled?: boolean }) => (
  <label className={cn("flex min-w-0 items-center gap-2.5 py-1 text-sm", disabled ? "opacity-60" : "cursor-pointer", className)}>
    <input type="checkbox" checked={on} disabled={disabled} onChange={e => onChange(e.target.checked)} className="h-5 w-5 shrink-0 accent-[var(--color-primary)]" />
    <span className="min-w-0 wrap-anywhere">{name}</span>
  </label>
);

// Several of a list, each its own checkbox. One that was chosen and is gone can still be taken out. most: no more than so many
export function Several({ items, value, most = Infinity, onChange }: { items: { id: string; name: string }[]; value: string[]; most?: number; onChange: (v: string[]) => void }) {
  const all = [...items, ...value.filter(v => !items.some(i => i.id === v)).map(id => ({ id, name: "One that isn't there now" }))];
  return <div>{all.map(i => <Box key={i.id} name={i.name} on={value.includes(i.id)} disabled={!value.includes(i.id) && value.length >= most} onChange={on => onChange(on ? [...value, i.id] : value.filter(v => v !== i.id))} />)}</div>;
}

// Which AI: only asked where there are several
export const WhichAi = ({ catalog, label, params, set }: { catalog: Catalog | null; label: string; params: Params; set: (p: Params) => void }) => !catalog || (catalog.ais.length < 2 && (!params.ai || catalog.ais.some(a => a.id === params.ai))) ? null : (
  <Field label={label}><PickMenu label={label} value={params.ai as number} items={[{ value: 0, label: `The first account${catalog.ais[0] ? ` (${catalog.ais[0].name})` : ""}`, first: true }, ...catalog.ais.map(a => ({ value: a.id, label: a.name }))]} onChange={ai => set({ ai })} placeholder="Choose an AI" /></Field>
);

// Email addresses, with commas between them
export function EmailTo({ value, onChange }: { value: string[]; onChange: (to: string[]) => void }) {
  const [text, setText] = useState(value.join(", ")), split = (t: string) => t.split(/[\s,;]+/).filter(Boolean);
  return <Input aria-label="Who gets it" type="text" inputMode="email" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={text} placeholder="alex@example.com, sam@example.com" onChange={e => { setText(e.target.value); onChange(split(e.target.value)); }} />;
}

// An AI's notification as it would be now, without sending it
export function TryIt({ params, flowName }: { params: Params; flowName: string }) {
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  async function write() {
    setBusy(true);
    const res = await fetch("/api/automations/flows/write", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ai: params.ai, instructions: params.instructions, flow: flowName }) }).catch(() => null);
    const json = await res?.json().catch(() => null) as { text?: string; error?: string } | null;
    setBusy(false);
    if (res?.ok && json?.text) setText(json.text);
    else toast.error(json?.error ?? "The AI didn't answer", { duration: 15000, closeButton: true });
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant="outline" onClick={write} loading={busy} disabled={!String(params.instructions ?? "").trim()}><Sparkles className="h-4 w-4 mr-1.5 text-brand" />{text ? "Write Another" : "Show an Example"}</Button>
      {text && <p role="status" className="w-full whitespace-pre-line rounded-lg border border-edge bg-muted/40 px-3 py-2 text-sm wrap-anywhere">{text}</p>}
    </div>
  );
}

// A time that can be left out. first: what it starts with
export function OptionalWait({ seconds, onChange, off, on, label, first, max }: { seconds: number | undefined; onChange: (seconds: number | undefined) => void; off: string; on: string; label: string; first: number; max?: number }) {
  const [set, setSet] = useState(seconds !== undefined);
  return (
    <>
      <Segmented value={set ? "on" : "off"} options={[{ value: "off", label: off }, { value: "on", label: on }]} onChange={x => { setSet(x === "on"); onChange(x === "on" ? first : undefined); }} />
      {set && <WaitInput label={label} seconds={seconds ?? first} onChange={onChange} max={max} />}
    </>
  );
}

// A variable by its name, or a new one
export function VariablePick({ catalog, value, onChange }: { catalog: Catalog | null; value: unknown; onChange: (name: string) => void }) {
  const known = catalog?.variables ?? [], name = String(value ?? "");
  const [typing, setTyping] = useState(false);
  const clean = (x: string) => x.replace(/[{}]/g, "").slice(0, 50);
  if (typing || !known.length) return <Input aria-label="Variable" autoFocus={typing} value={name} maxLength={50} placeholder="Guest mode" onChange={e => onChange(clean(e.target.value))} onBlur={() => setTyping(false)} />;
  const items = known.map(v => ({ value: v.name, label: v.name, note: v.value ? `now ${v.value}` : undefined }));
  return <PickMenu label="Variable" value={name || undefined} placeholder="Choose" onChange={onChange} items={!name || known.some(v => v.name === name) ? items : [...items, { value: name, label: name, note: undefined }]}
    other={{ label: "New variable…", onChoose: typed => { onChange(clean(typed)); if (!typed) setTyping(true); } }} />;
}
// A variable as the inputs know a device's value: the words the flows use for it, on and off first
export const variableValue = (catalog: Catalog | null, name: unknown): DeviceValue => {
  const v = catalog?.variables.find(x => x.name === name), words = [...new Set(["on", "off", ...(v?.words ?? [])])];
  return { key: String(name ?? ""), label: String(name ?? ""), kind: "text", value: v?.value ?? "", options: words.map(w => ({ value: w, label: w })) };
};

// A text that can name values: {Kitchen: Temperature} is what the kitchen's sensor says when the card runs
export function TextWithValues({ label, hint, value, values, catalog, onChange, rows, maxLength, placeholder, texts }: {
  label: string; hint?: React.ReactNode; value: string; values: TextValue[]; catalog: Catalog | null; onChange: (text: string, values?: TextValue[]) => void; rows: number; maxLength: number; placeholder?: string;
  texts: string[];   // every text of the card: a value none of them names is dropped
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [device, setDevice] = useState<string | null>(null);   // "": a device is being chosen
  const chosen = catalog?.devices.find(d => d.ref === device);
  function insert(name: string, of?: Omit<TextValue, "name">) {
    let own = name.replace(/[{}]/g, "").slice(0, 190);
    const same = (v: TextValue) => v.device === of?.device && v.key === of?.key && v.variable === of?.variable;
    if (of) { own = values.find(same)?.name ?? own; for (let n = 2; values.some(v => v.name === own && !same(v)); n++) own = `${name} ${n}`; }
    const at = box.current?.selectionStart ?? value.length, text = `${value.slice(0, at)}{${own}}${value.slice(box.current?.selectionEnd ?? at)}`;
    setDevice(null);
    if (text.length > maxLength) return;
    const kept = values.filter(v => v.name !== own && [text, ...texts].some(t => textUses(t, v.name)));
    onChange(text, of ? [...kept, { name: own, ...of }] : kept);
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(at + own.length + 2, at + own.length + 2); });
  }
  return (
    <Field label={label} hint={hint}>
      <Textarea ref={box} aria-label={label} rows={rows} value={value} maxLength={maxLength} placeholder={placeholder} onChange={e => onChange(e.target.value)} />
      {device === null ? (
        <PickMenu label={`Insert in ${label}`} value={undefined} placeholder="Insert a value…" onChange={(x: string) => { const [what, name] = [x[0], x.slice(1)]; if (what === "v") insert(name, { variable: name }); else insert(name); }}
          items={[...TEXT_FACTS.map(f => ({ value: `f${f}`, label: f, group: "This run" })), ...(catalog?.variables ?? []).map(v => ({ value: `v${v.name}`, label: v.name, group: "Variables" }))]}
          other={{ label: "A device's value…", onChoose: () => setDevice("") }} />
      ) : (
        <div className="flex flex-col gap-2">
          <DevicePick devices={catalog?.devices ?? []} value={device || undefined} onChange={setDevice} />
          {chosen && <PickMenu label="What" value={undefined} placeholder="Choose what" onChange={(k: string) => { const v = chosen.values.find(x => x.key === k)!; insert(`${chosen.name}: ${v.label}`, { device: chosen.ref, key: k }); }}
            items={chosen.values.filter(v => v.kind !== "button").map(v => ({ value: v.key, label: v.label, note: v.value !== null ? `now ${valueText(v, v.value)}` : undefined }))} />}
          <Button variant="ghost" className="self-start" onClick={() => setDevice(null)}>Cancel</Button>
        </div>
      )}
    </Field>
  );
}

// The address that starts a flow, ready to copy
export function HookAddress({ value, onChange }: { value: string; onChange: (key: string) => void }) {
  const address = `${location.origin}/api/automations/hook/${value}`;
  return (
    <Field label="Address" hint="Whoever knows it can start this flow, and nothing else, once the flow is saved and on. GET and POST both work; what a POST says is shown in Runs.">
      <Input aria-label="Address" readOnly value={address} onFocus={e => e.target.select()} />
      <span className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={async () => { if (await copyText(address)) toast.success("Address copied"); else toast.error("The browser didn't allow it: copy it from the field"); }}><Copy className="h-4 w-4 mr-1.5" />Copy</Button>
        <Button variant="outline" onClick={() => onChange(newKey())}><RefreshCw className="h-4 w-4 mr-1.5" />New Address</Button>
      </span>
    </Field>
  );
}

// Who gets a notification: everyone, or the people and iPhones ticked. A person with one iPhone is one box; ticking a person with
// several takes all of theirs
export function SendTo({ catalog, to = [], onChange }: { catalog: Catalog | null; to?: string[]; onChange: (to: string[] | undefined) => void }) {
  const people = catalog?.recipients ?? [], known = people.flatMap(r => [r.id, ...r.phones.map(p => p.id)]);
  const tick = (id: string, on: boolean, instead: string[] = []) => {
    const next = [...to.filter(x => x !== id && !instead.includes(x) && known.includes(x)), ...on ? [id] : []];
    onChange(next.length ? next : undefined);
  };
  return (
    <Field label="Who gets it" hint={!catalog ? undefined : !people.length ? <span className="text-destructive">No iPhone has notifications on yet. In the iPhone app: Settings → Notifications → This iPhone.</span> : !to.length ? "Every iPhone with notifications on." : to.some(x => !known.includes(x)) ? <span className="text-destructive">Someone chosen here was removed. Choose again.</span> : undefined}>
      <div>
        <Box name="Everyone" on={!to.length} disabled={!people.length} onChange={on => { if (on) onChange(undefined); }} />
        {people.map(r => (
          <div key={r.id}>
            <Box name={r.name} on={to.includes(r.id)} onChange={on => tick(r.id, on, r.phones.map(p => p.id))} />
            {r.phones.length > 1 && r.phones.map(p => <Box key={p.id} name={p.name} on={to.includes(r.id) || to.includes(p.id)} onChange={on => tick(p.id, on)} className="ml-7" disabled={to.includes(r.id)} />)}
          </div>
        ))}
      </div>
    </Field>
  );
}
