"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Droplets, Fan, Flame, Minus, Plus, Power, RefreshCw, Snowflake } from "lucide-react";
import { FitRow } from "@/components/dashboards/Fit";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { acKey, acParts, isAcKey, nearest, wordOf } from "@/lib/integrations/ac";
import { COLORS } from "@/lib/dashboards/types";
import type { Device, DeviceControl } from "@/lib/integrations/types";
import { cn } from "@/lib/utils";

// An air conditioner's remote: its temperature on a dial, on and off in the dial's gap, its modes and fan speeds, and the
// buttons its remote has besides. On the device's page and on dashboards (`fill`: as large as its card, what fits of it)

const LOOKS = [
  { is: /cool/i, Icon: Snowflake, color: COLORS.blue }, { is: /heat/i, Icon: Flame, color: COLORS.orange }, { is: /dry/i, Icon: Droplets, color: COLORS.cyan },
  { is: /fan/i, Icon: Fan, color: COLORS.teal }, { is: /./, Icon: RefreshCw, color: COLORS.green },
];
const lookOf = (word?: string) => LOOKS.find(l => l.is.test(word ?? "")) ?? LOOKS[4];
const SHORT: Record<string, string> = { Automatic: "Auto", "Fan only": "Fan", "Medium low": "Mid low", "Medium high": "Mid high" };
const short = (label: string) => SHORT[label] ?? label;

// The dial: 270 degrees around, open at the bottom
const MID = 100, R = 84, FROM = -135, SPAN = 270;
const at = (deg: number, r = R) => { const a = deg * Math.PI / 180; return [MID + r * Math.sin(a), MID - r * Math.cos(a)].map(n => Math.round(n * 100) / 100); };
const arc = (from: number, to: number) => `M ${at(from).join(" ")} A ${R} ${R} 0 ${to - from > 180 ? 1 : 0} 1 ${at(to).join(" ")}`;

// Sent once the presses are over, whatever else changes meanwhile; at once when the page is left
function useSettled(send: (v: number) => void) {
  const [value, setValue] = useState<number | null>(null), waiting = useRef<number | null>(null), latest = useRef(send);
  useEffect(() => { latest.current = send; });
  const now = useCallback(() => { const v = waiting.current; waiting.current = null; if (v !== null) latest.current(v); }, []);
  useEffect(() => {
    if (value === null) return;
    waiting.current = value;
    const t = setTimeout(() => { now(); setValue(null); }, 700);
    return () => clearTimeout(t);
  }, [value, now]);
  useEffect(() => now, [now]);
  return [value, setValue] as const;
}

export function AcRemote({ device: d, disabled, set, press, busy, fill, title }: {
  device: Device; disabled?: boolean; set: (key: string, value: boolean | string | number) => void; press: (c: DeviceControl) => void; busy?: string | null; fill?: boolean; title?: React.ReactNode;
}) {
  const { power, temp, mode, wind, swing, side, extras, others } = acParts(d);
  const [pending, setPending] = useSettled(v => set(acKey("temp"), v));
  const on = (!power || power.on) && !disabled, word = wordOf(mode), { Icon, color } = lookOf(word), tint = on ? color : "var(--color-muted-foreground)";
  const able = d.ac?.modes[mode?.value ?? ""], temps = able ? able.temps : Object.values(d.ac?.modes ?? {}).flatMap(m => m.temps);
  const min = temp?.min ?? 16, max = temp?.max ?? 30, value = pending ?? temp?.value ?? null, dial = temps.length > 0;
  const degOf = (v: number) => FROM + (v - min) / ((max - min) || 1) * SPAN;
  const step = (dir: 1 | -1) => {
    const from = value ?? nearest(temps, 24 >= min && 24 <= max ? 24 : (min + max) / 2) - dir * 0.01, next = temps.filter(t => dir > 0 ? t > from : t < from);
    if (next.length) setPending(dir > 0 ? Math.min(...next) : Math.max(...next));
  };
  const winds = wind?.options.filter(o => !able || able.winds.includes(o.value)) ?? [];

  const ring = useRef<SVGSVGElement>(null);
  const turn = (e: React.PointerEvent) => {
    const b = ring.current!.getBoundingClientRect(), x = e.clientX - b.left - b.width / 2, y = e.clientY - b.top - b.height / 2;
    const deg = Math.min(FROM + SPAN, Math.max(FROM, Math.atan2(x, -y) * 180 / Math.PI));
    setPending(nearest(temps, min + (deg - FROM) / SPAN * (max - min)));
  };
  const keys: Record<string, () => void> = { ArrowUp: () => step(1), ArrowRight: () => step(1), ArrowDown: () => step(-1), ArrowLeft: () => step(-1) };
  const round = "flex items-center justify-center rounded-full border border-edge bg-card shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-40";
  const choice = (chosen: boolean) => cn("flex min-w-0 flex-1 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50",
    chosen ? "font-semibold" : "border-transparent text-muted-foreground hover:text-foreground");
  const chosenLook = (chosen: boolean, c: string) => chosen ? { borderColor: `color-mix(in oklch, ${c} 55%, transparent)`, background: `color-mix(in oklch, ${c} 18%, transparent)` } : undefined;
  const chip = (pressed: boolean) => cn(choice(pressed), "min-h-9 flex-auto border-edge px-3 text-sm", !pressed && "text-foreground hover:bg-accent");
  // Two places of its flaps are a button; more are a list, not a button each
  const flaps = [swing, side].filter(c => c !== undefined), onOff = (c: NonNullable<typeof swing>) => c.options.length === 2 && ["on", "off"].every(v => c.options.some(o => o.value === v));
  const row = "flex w-full gap-1 rounded-xl bg-muted/50 p-1 [@container(max-width:16rem)]:gap-0.5", words = "max-w-full truncate text-[length:var(--fit,0.75rem)]";

  return (
    <div className={cn("flex w-full flex-col items-center", fill ? "min-h-0 flex-1 justify-center gap-[clamp(0.25rem,2cqh,0.75rem)]" : "gap-3")}>
      {title}
      <div className={cn("relative aspect-square", fill ? "min-h-0 max-w-full flex-1" : "w-full max-w-72")} style={{ color: tint }}>
        <svg ref={ring} viewBox="0 0 200 200" className="block h-full w-full" role={dial ? "slider" : undefined} tabIndex={dial && !disabled ? 0 : undefined} aria-label={dial ? temp?.label : undefined}
          aria-valuemin={dial ? min : undefined} aria-valuemax={dial ? max : undefined} aria-valuenow={dial ? value ?? undefined : undefined} aria-valuetext={dial && value !== null ? `${value} ${temp?.unit}` : undefined} aria-disabled={disabled}
          onKeyDown={e => { if (keys[e.key] && dial && !disabled) { e.preventDefault(); keys[e.key](); } }}>
          <defs><radialGradient id={`ac-${d.id}`}><stop offset="0%" stopColor={tint} stopOpacity={on ? 0.28 : 0.06} /><stop offset="100%" stopColor={tint} stopOpacity={0} /></radialGradient></defs>
          <circle cx={MID} cy={MID} r={74} fill={`url(#ac-${d.id})`} />
          <path d={arc(FROM, FROM + SPAN)} fill="none" stroke="var(--color-muted)" strokeWidth={13} strokeLinecap="round" />
          {dial && [...new Set(temps)].map(t => { const [x, y] = at(degOf(t), 69); return <circle key={t} cx={x} cy={y} r={1.3} fill="currentColor" opacity={value !== null && t <= value ? 0.9 : 0.35} />; })}
          {dial && value !== null && <path d={arc(FROM, Math.max(FROM + 0.1, degOf(value)))} fill="none" stroke={tint} strokeWidth={13} strokeLinecap="round" opacity={on ? 1 : 0.4} />}
          {dial && value !== null && <circle cx={at(degOf(value))[0]} cy={at(degOf(value))[1]} r={9.5} fill="white" stroke={tint} strokeWidth={3} />}
          {/* Only the ring is held: a finger in the middle still scrolls the page */}
          {dial && !disabled && <path d={arc(FROM, FROM + SPAN)} fill="none" stroke="transparent" strokeWidth={32} strokeLinecap="round" className="cursor-pointer touch-none" pointerEvents="stroke"
            onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); turn(e); }} onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) turn(e); }} />}
        </svg>
        {/* The dial's own size sets everything in it */}
        <div className="pointer-events-none absolute inset-0 [container-type:size]">
          <div className="absolute inset-x-[22%] top-[25%] flex flex-col items-center text-center leading-tight">
            <span className="flex items-center gap-[0.35em] text-[7cqw] font-medium"><Icon aria-hidden className="h-[1.1em] w-[1.1em]" />{on ? word ?? "On" : disabled ? "Offline" : "Off"}</span>
            {dial ? <span className={cn("text-[25cqw] font-semibold leading-none tabular-nums tracking-tight", on ? "text-foreground" : "text-muted-foreground")}>{value ?? "–"}<span className="align-super text-[0.45em] font-medium">°</span></span>
              : <Icon aria-hidden className="my-[4cqw] h-[20cqw] w-[20cqw]" />}
            {wind && wind.value && <span className="flex items-center gap-[0.35em] text-[6cqw] text-muted-foreground"><Fan aria-hidden className="h-[1em] w-[1em]" />{wordOf(wind)}</span>}
          </div>
          {dial && ([-1, 1] as const).map(dir => (
            <button key={dir} type="button" aria-label={dir < 0 ? "Colder" : "Warmer"} disabled={disabled} onClick={() => step(dir)} className={cn(round, "pointer-events-auto absolute bottom-[1%] h-[17%] w-[17%] text-foreground", dir < 0 ? "left-[1%]" : "right-[1%]")}>
              {dir < 0 ? <Minus className="h-1/2 w-1/2" /> : <Plus className="h-1/2 w-1/2" />}
            </button>
          ))}
          {power && (
            <button type="button" role="switch" aria-checked={power.on} aria-label={power.label} disabled={disabled} onClick={() => set(power.key, !power.on)}
              className={cn(round, "pointer-events-auto absolute bottom-[2%] left-1/2 h-[23%] w-[23%] -translate-x-1/2", power.on ? "border-transparent text-white hover:opacity-90" : "text-foreground")} style={power.on ? { background: color } : undefined}>
              <Power className="h-[45%] w-[45%]" />
            </button>
          )}
        </div>
      </div>

      {mode && mode.options.length > 1 && (
        <FitRow label={mode.label} className={cn(row, "shrink-0", fill && "hidden [@container(min-height:15rem)]:flex")}>
          {mode.options.map(o => { const l = lookOf(o.label), chosen = o.value === mode.value; return (
            <button key={o.value} type="button" aria-pressed={chosen} aria-label={o.label} title={o.label} disabled={disabled} onClick={() => set(mode.key, o.value)} style={chosenLook(chosen, l.color)} className={cn(choice(chosen), "flex-col gap-0.5 px-1 py-1.5 [@container(max-width:16rem)]:px-0.5")}>
              <l.Icon aria-hidden className="h-5 w-5" style={chosen ? { color: l.color } : undefined} /><span data-text className={cn(words, "group-data-tight/fit:hidden")}>{short(o.label)}</span>
            </button>
          ); })}
        </FitRow>
      )}
      {winds.length > 1 && (
        <FitRow label={wind!.label} className={cn(row, "shrink-0 items-center data-tight:flex-wrap", fill && "hidden [@container(min-height:20rem)]:flex")}>
          <Fan aria-hidden className="mx-1.5 h-4 w-4 shrink-0 text-muted-foreground [@container(max-width:16rem)]:hidden" />
          {winds.map(o => { const chosen = o.value === wind!.value; return <button key={o.value} type="button" aria-pressed={chosen} aria-label={`${wind!.label}: ${o.label}`} disabled={disabled} onClick={() => set(wind!.key, o.value)} style={chosenLook(chosen, color)} className={cn(choice(chosen), "min-h-8 flex-auto px-1.5 group-data-tight/fit:basis-2/5")}><span data-text className={words}>{short(o.label)}</span></button>; })}
        </FitRow>
      )}
      {(others.length > 0 || flaps.length > 0 || extras.length > 0) && !fill && (
        <div className="flex w-full flex-wrap gap-2">
          {flaps.map(c => onOff(c) ? (
            <button key={c.key} type="button" aria-pressed={c.value === "on"} disabled={disabled} onClick={() => set(c.key, c.value === "on" ? "off" : "on")} style={chosenLook(c.value === "on", color)} className={chip(c.value === "on")}>{c.label}</button>
          ) : (
            <Select key={c.key} value={c.value} onValueChange={v => set(c.key, v)} disabled={disabled}>
              <SelectTrigger aria-label={c.label} className="h-9 w-auto flex-[1_1_10rem] bg-card"><span><span className="mr-2 text-muted-foreground">{c.label}</span><SelectValue placeholder="Choose" /></span></SelectTrigger>
              <SelectContent>{c.options.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
            </Select>
          ))}
          {extras.map(c => <button key={c.key} type="button" aria-pressed={c.on} disabled={disabled} onClick={() => set(c.key, !c.on)} style={chosenLook(c.on, color)} className={chip(c.on)}>{c.label}</button>)}
          {others.map(c => <button key={c.key} type="button" disabled={disabled || !!busy} onClick={() => press(c)} className={cn(chip(false), busy === c.key && "opacity-50")}>{c.label}</button>)}
        </div>
      )}
    </div>
  );
}

// What the remote shows of the device's controls: not listed a second time
export const onRemote = (c: DeviceControl) => isAcKey(c.key) || (c.type === "button" && !c.key.startsWith("sys:"));
