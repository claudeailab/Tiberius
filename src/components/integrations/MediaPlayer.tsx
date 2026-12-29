"use client";

import { useEffect, useState } from "react";
import { Music, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import { Range } from "@/components/ui/range";
import { PlaysOn } from "@/components/integrations/PlaysOn";
import { MEDIA_LABELS, allTo, leadName, loudest, mediaStateText, mediaTitle, positionNow, REPEAT_OPTIONS } from "@/lib/integrations/media";
import { formatDuration } from "@/lib/datetime";
import type { MediaCommand, MediaKey, MediaState, Speaker } from "@/lib/integrations/types";
import { cn } from "@/lib/utils";

// One command to the player (the caller shows it at once and puts it back if the player refused); valueLabel is the
// history's words for the value
export type MediaRun = (key: MediaCommand, value?: boolean | number | string, valueLabel?: string) => Promise<unknown>;

// Where the song is, moved on every second while it plays (on screen only: nothing is read again)
export function useMediaPosition(m: MediaState | undefined) {
  const [now, setNow] = useState(0);   // the page arrives with the position as it was read: the server's clock isn't this one's
  const playing = m?.state === "playing";
  useEffect(() => {
    if (!playing) return;
    const tick = () => setNow(Date.now()), first = setTimeout(tick, 0), t = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [playing]);
  return m ? positionNow(m, Math.max(now, m.at ?? 0)) : null;   // `now` may be from before a pause
}

// The album or show artwork; a note when there is none or it doesn't load
export function MediaArt({ media, className }: { media?: MediaState; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const url = media?.artwork && failed !== media.artwork ? media.artwork : null;
  return (
    <span className={cn("flex aspect-square shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground", className)}>
      {/* Artwork from the platform's own image server; not a logo or icon, so no BrandMark */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img src={url} referrerPolicy="no-referrer" alt={media?.album ? `${media.album} artwork` : "Artwork"} className="h-full w-full object-cover" onError={() => setFailed(url)} /> : <Music className="h-1/2 w-1/2" aria-hidden />}
    </span>
  );
}

const has = (m: MediaState, k: MediaKey) => m.supports.includes(k);
const nextRepeat = (r: MediaState["repeat"]) => r === "off" || !r ? "all" : r === "all" ? "one" : "off";
const repeatLabel = (r: string) => REPEAT_OPTIONS.find(o => o.value === r)?.label ?? r;

// A round icon button; `big`: play / pause
function IconButton({ label, onClick, disabled, active, big, className, children }: {
  label: string; onClick: () => void; disabled?: boolean; active?: boolean; big?: boolean; className?: string; children: React.ReactNode;
}) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} aria-pressed={active}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-40",
        big ? "bg-primary text-primary-foreground hover:bg-primary/90" : "hover:bg-foreground/10",
        active && "text-brand",
        className,
      )}>
      {children}
    </button>
  );
}

// Previous, play or pause, next; with `extra`, shuffle and repeat on either side
export function MediaButtons({ media: m, run, disabled, extra, size = "h-10 w-10", bigSize = "h-12 w-12" }: {
  media: MediaState; run: MediaRun; disabled?: boolean; extra?: boolean; size?: string; bigSize?: string;
}) {
  const playing = m.state === "playing";
  const icon = "h-1/2 w-1/2";
  return (
    <div className="flex items-center justify-center gap-[clamp(0.25rem,3cqi,1rem)]">
      {extra && has(m, "shuffle") && (
        <IconButton label={MEDIA_LABELS.shuffle} active={m.shuffle} disabled={disabled} className={size} onClick={() => run("shuffle", !m.shuffle, m.shuffle ? "off" : "on")}><Shuffle className="h-[45%] w-[45%]" /></IconButton>
      )}
      {has(m, "previous") && <IconButton label={MEDIA_LABELS.previous} disabled={disabled} className={size} onClick={() => run("previous")}><SkipBack className={icon} /></IconButton>}
      {(has(m, playing ? "pause" : "play")) && (
        <IconButton big label={playing ? MEDIA_LABELS.pause : MEDIA_LABELS.play} disabled={disabled} className={bigSize} onClick={() => run(playing ? "pause" : "play")}>
          {playing ? <Pause className={icon} /> : <Play className={cn(icon, "translate-x-[6%]")} />}
        </IconButton>
      )}
      {has(m, "next") && <IconButton label={MEDIA_LABELS.next} disabled={disabled} className={size} onClick={() => run("next")}><SkipForward className={icon} /></IconButton>}
      {extra && has(m, "repeat") && (
        <IconButton label={`${MEDIA_LABELS.repeat}: ${repeatLabel(m.repeat ?? "off")}`} active={!!m.repeat && m.repeat !== "off"} disabled={disabled} className={size}
          onClick={() => { const r = nextRepeat(m.repeat); run("repeat", r, repeatLabel(r)); }}>
          {m.repeat === "one" ? <Repeat1 className="h-[45%] w-[45%]" /> : <Repeat className="h-[45%] w-[45%]" />}
        </IconButton>
      )}
    </div>
  );
}

// A bar to drag (position, volume): moves freely, sent once when released. `drag` is the value under the finger (null:
// not dragging), kept by the caller, whose number follows it
function Bar({ label, value, max, disabled, drag, setDrag, onCommit, className }: { label: string; value: number; max: number; disabled?: boolean; drag: number | null; setDrag: (v: number | null) => void; onCommit: (v: number) => void; className?: string }) {
  const commit = () => {
    if (drag === null) return;
    const v = drag;
    setDrag(null);
    if (v !== Math.round(value)) onCommit(v);
  };
  return (
    <Range aria-label={label} min={0} max={max} step={1} value={drag ?? Math.round(value)} disabled={disabled}
      onChange={e => setDrag(Number(e.target.value))} onPointerUp={commit} onPointerCancel={() => setDrag(null)} onKeyUp={commit} onBlur={commit}
      className={cn("min-w-0 flex-1", className)} />
  );
}

// The song's place: drag to move (where the player allows it), with the time gone and its length
export function MediaProgress({ media: m, run, disabled, className }: { media: MediaState; run: MediaRun; disabled?: boolean; className?: string }) {
  const pos = useMediaPosition(m);
  const [drag, setDrag] = useState<number | null>(null);
  if (!m.duration || pos === null) return null;
  return (
    <div className={cn("flex items-center gap-2 text-xs tabular-nums text-muted-foreground", className)}>
      <span className="shrink-0">{formatDuration(drag ?? pos)}</span>
      {has(m, "seek")
        ? <Bar label={MEDIA_LABELS.seek} value={pos} max={Math.round(m.duration)} disabled={disabled} drag={drag} setDrag={setDrag} onCommit={v => run("seek", v, formatDuration(v))} />
        : <span className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-foreground/15"><span className="block h-full bg-primary transition-[width] duration-1000 ease-linear" style={{ width: `${Math.min(100, pos / m.duration * 100)}%` }} /></span>}
      <span className="shrink-0">{formatDuration(m.duration)}</span>
    </div>
  );
}

// The volume bar: of all the speakers when several play
export function MediaVolume({ media: m, run, disabled, className }: { media: MediaState; run: MediaRun; disabled?: boolean; className?: string }) {
  const [drag, setDrag] = useState<number | null>(null), all = !!m.also?.length;
  return <Volume value={(all ? loudest(m) : m.volume) ?? undefined} show={has(m, "volume")} drag={drag} setDrag={setDrag} onCommit={v => run(all ? "volume:all" : "volume", v, `${v} %`)} label={all ? "Volume of all speakers" : MEDIA_LABELS.volume} disabled={disabled} className={className} />;
}

// Speakers that play the same thing: one volume for all, then each one's own. The others move along while it is dragged
function Volumes({ media: m, run, disabled }: { media: MediaState; run: MediaRun; disabled?: boolean }) {
  const [drag, setDrag] = useState<number | null>(null), now = drag === null ? m : allTo(m, drag);
  return (
    <div className="grid gap-x-6 gap-y-2 @lg:grid-cols-2">
      <div className="col-span-full">
        <p className="text-sm font-semibold">All speakers</p>
        <Volume value={loudest(m) ?? undefined} show={has(m, "volume")} drag={drag} setDrag={setDrag} onCommit={v => run("volume:all", v, `${v} %`)} label="Volume of all speakers" disabled={disabled} />
      </div>
      <OneVolume name={leadName(m)} value={now.volume} show={has(m, "volume")} onCommit={v => run("volume", v, `${v} %`)} disabled={disabled} />
      {now.also!.map(a => <OneVolume key={a.ref} name={a.name} there={a.there} value={a.volume ?? undefined} show={a.volume !== null} onCommit={v => run(`volume:${a.ref}`, v, `${v} %`)} disabled={disabled} />)}
    </div>
  );
}

function OneVolume({ name, there = true, value, show, onCommit, disabled }: { name: string; there?: boolean; value?: number; show: boolean; onCommit: (v: number) => void; disabled?: boolean }) {
  const [drag, setDrag] = useState<number | null>(null);
  return (
    <div>
      <p className="text-sm font-medium wrap-anywhere">{name}{!there && <span className="font-normal text-destructive"> · doesn&apos;t answer</span>}</p>
      <Volume value={value} show={show} drag={drag} setDrag={setDrag} onCommit={onCommit} label={`Volume of ${name}`} disabled={disabled || !there} />
    </div>
  );
}

function Volume({ value, show, drag, setDrag, onCommit, label, disabled, className }: { value?: number; show: boolean; drag: number | null; setDrag: (v: number | null) => void; onCommit: (v: number) => void; label: string; disabled?: boolean; className?: string }) {
  if (!show) return null;
  const Icon = (drag ?? value) === 0 ? VolumeX : Volume2;
  return (
    <div className={cn("flex items-center gap-2", className)}>
      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <Bar label={label} value={value ?? 0} max={100} disabled={disabled} drag={drag} setDrag={setDrag} onCommit={onCommit} />
      <span className="w-[3ch] shrink-0 text-right text-xs tabular-nums text-muted-foreground">{drag ?? value ?? "—"}</span>
    </div>
  );
}

// Title, artist and album. Something can play without them: another device's sound over AirPlay
export function MediaTitle({ media: m, className, album = true }: { media: MediaState; className?: string; album?: boolean }) {
  if (!m.title) {
    const on = m.state === "playing" || m.state === "paused";
    return (
      <span className={cn("block min-w-0 text-muted-foreground", className)}>
        {on && <span className="block font-semibold text-foreground">{mediaStateText(m)}</span>}
        <span className={cn("block", on && "text-[0.875em]")}>{mediaTitle(m)}</span>
      </span>
    );
  }
  return (
    <span className={cn("block min-w-0", className)}>
      <span className="block wrap-break-word font-semibold">{m.title}</span>
      {m.artist && <span className="block wrap-break-word text-[0.875em] text-muted-foreground">{m.artist}</span>}
      {album && m.album && <span className="block wrap-break-word text-[0.8125em] text-muted-foreground">{m.album}</span>}
    </span>
  );
}

// The device page's player: `search` (Spotify), artwork and what plays, its place, the buttons, volume and where it plays
export function MediaPanel({ media: m, run, disabled, speakers, connect, search, manage, onChanged }: { media: MediaState; run: MediaRun; disabled?: boolean; speakers?: Speaker[]; connect?: string; search?: React.ReactNode; manage?: string; onChanged?: () => void }) {
  return (
    <div className="@container flex flex-col gap-3">
      {search}
      <div className="flex items-center gap-3">
        <MediaArt media={m} className={m.title ? "w-[clamp(5rem,28%,8rem)]" : "w-12"} />
        <MediaTitle media={m} className="flex-1 text-base" />
      </div>
      <MediaProgress media={m} run={run} disabled={disabled} />
      <MediaButtons media={m} run={run} disabled={disabled} extra size="h-10 w-10" bigSize="h-14 w-14" />
      {m.also?.length ? <Volumes media={m} run={run} disabled={disabled} /> : <MediaVolume media={m} run={run} disabled={disabled} />}
      <PlaysOn media={m} run={run} disabled={disabled} speakers={speakers} connect={connect} manage={manage} onChanged={onChanged} />
    </div>
  );
}
