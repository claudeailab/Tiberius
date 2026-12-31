"use client";

import { useEffect, useState } from "react";
import { useDateTime } from "@/components/DateTimeProvider";
import { calendarDateIn, clockIn, monthOf, secondsOf, timeInWords } from "@/lib/datetime";
import { alignOf, type Card } from "@/lib/dashboards/types";
import { cn } from "@/lib/utils";
import { Fit } from "./Fit";
import { Shell, pad } from "./Shell";

// The time now, each second. null on the server and in the first drawing: the two would differ
export function useNow(every = 1000) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const t = setInterval(tick, every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

const title = "text-[clamp(0.625rem,min(5cqi,12cqh),1.5rem)] leading-tight text-muted-foreground [@container(max-height:4rem)]:hidden";
const WEEK = ["M", "T", "W", "T", "F", "S", "S"];

// The time or the date, in the face that was chosen (CLOCKS in lib/dashboards/styles.ts); each as large as the card allows
export function ClockCard({ card }: { card: Card }) {
  const now = useNow();
  const center = alignOf(card) === "center";
  const Face = card.face === "round" || card.face === "numbers" ? Round : card.face === "flip" ? Flip : card.face === "words" ? Words : card.face === "day" ? Day : card.face === "month" ? Month : Digits;
  return (
    <Shell>
      <div className={cn("flex min-h-0 flex-1 flex-col justify-center whitespace-nowrap", pad, center && "items-center text-center")}>
        {card.name && <Fit className={cn("shrink-0", title)}>{card.name}</Fit>}
        {now && <Face card={card} now={now} />}
      </div>
    </Shell>
  );
}

type Face = { card: Card; now: Date };

function Digits({ card, now }: Face) {
  const { formatClock, formatWeekday, formatDate } = useDateTime();
  const show = card.show ?? "both", clock = formatClock(now, card.seconds), date = `${formatWeekday(now)} ${formatDate(now)}`;
  // By how many characters there are across the card, and the lines down it
  const time = clock.time.length * 0.56 + (clock.suffix ? 0.75 : 0);
  return (
    <>
      {show !== "date" && <p className="font-bold leading-none tracking-tight tabular-nums" style={{ fontSize: `min(${(92 / time).toFixed(1)}cqi, ${show === "both" || card.name ? 56 : 84}cqh)` }}>{clock.time}{clock.suffix && <span className="ml-1 text-[0.3em] font-semibold text-muted-foreground">{clock.suffix}</span>}</p>}
      {show !== "time" && <p className={cn("leading-tight", show === "date" ? "font-semibold" : "text-muted-foreground")} style={{ fontSize: `min(${(92 / (date.length * 0.54)).toFixed(1)}cqi, ${show === "date" ? 60 : 19}cqh)` }}>{date}</p>}
    </>
  );
}

// Hands on a dial, with marks or with its twelve numbers
function Round({ card, now }: Face) {
  const { prefs, formatTime } = useDateTime();
  const { minutes } = clockIn(now, prefs.timezone), seconds = secondsOf(now), numbers = card.face === "numbers";
  const hand = (turn: number, to: number, width: number, color = "currentColor", from = 0) =>
    <line x1="50" y1={50 + from} x2="50" y2={50 - to} stroke={color} strokeWidth={width} strokeLinecap="round" transform={`rotate(${turn} 50 50)`} />;
  return (
    <svg viewBox="0 0 100 100" role="img" aria-label={formatTime(now)} className="min-h-0 w-full flex-1">
      <circle cx="50" cy="50" r="48" fill="var(--color-muted)" fillOpacity="0.5" stroke="var(--color-edge)" strokeWidth="1" />
      {Array.from({ length: 60 }, (_, n) => n % 5 && numbers ? null : (
        numbers ? <text key={n} x={50 + 39 * Math.sin(n / 30 * Math.PI)} y={50 - 39 * Math.cos(n / 30 * Math.PI)} textAnchor="middle" dominantBaseline="central" fontSize="10" fontWeight="600" fill="currentColor">{n / 5 || 12}</text>
          : <line key={n} x1="50" y1="5" x2="50" y2={n % 5 ? 7 : n % 15 ? 10 : 13} stroke="currentColor" strokeOpacity={n % 5 ? 0.3 : 0.8} strokeWidth={n % 5 ? 0.8 : 2} strokeLinecap="round" transform={`rotate(${n * 6} 50 50)`} />
      ))}
      {hand(minutes / 2, 23, 4.5)}
      {hand(minutes * 6 + seconds / 10, numbers ? 31 : 35, 3)}
      {card.seconds && hand(seconds * 6, 38, 1.2, "var(--color-primary)", 8)}
      <circle cx="50" cy="50" r="3" fill="var(--color-primary)" />
    </svg>
  );
}

// Two digits on a leaf, as on a station's board
function Flip({ card, now }: Face) {
  const { formatClock, formatTime } = useDateTime();
  const { time, suffix } = formatClock(now, card.seconds), leaves = time.split(":").map(x => x.padStart(2, "0"));
  return (
    <div role="img" aria-label={formatTime(now)} className="flex items-center gap-[0.12em] font-bold leading-none tabular-nums" style={{ fontSize: `min(${(leaves.length > 2 ? 18.5 : 28) - (suffix ? 3 : 0)}cqi, ${card.name ? 60 : 72}cqh)` }}>
      {leaves.map((x, n) => (
        <span key={n} className="relative rounded-[0.16em] border border-edge bg-muted px-[0.12em] py-[0.12em]">
          {x}<span aria-hidden className="absolute inset-x-0 top-1/2 h-[max(1px,0.025em)] bg-card" />
        </span>
      ))}
      {suffix && <span className="text-[0.28em] font-semibold text-muted-foreground">{suffix}</span>}
    </div>
  );
}

function Words({ card, now }: Face) {
  const { prefs, formatWeekday, formatDate } = useDateTime();
  return (
    <>
      <p className="max-w-full whitespace-normal font-semibold leading-tight text-balance text-[clamp(0.75rem,min(11cqi,24cqh),5rem)]">{timeInWords(clockIn(now, prefs.timezone).minutes)}</p>
      {!card.name && <Fit className="mt-[0.3em] text-[clamp(0.625rem,min(5.5cqi,12cqh),2rem)] text-muted-foreground [@container(max-height:5rem)]:hidden">{`${formatWeekday(now)} ${formatDate(now)}`}</Fit>}
    </>
  );
}

// A page of a tear-off calendar
function Day({ now }: Face) {
  const { prefs, formatWeekday } = useDateTime();
  return (
    <div className="flex min-h-0 flex-col items-center justify-center gap-[0.3em] leading-none text-[min(9.5cqi,11cqh)]">
      <p className="rounded-full bg-primary px-[0.8em] py-[0.3em] font-semibold text-primary-foreground">{formatWeekday(now)}</p>
      <p className="text-[4.6em] font-bold tracking-tight tabular-nums">{calendarDateIn(now, prefs.timezone).d}</p>
      <p className="text-muted-foreground">{monthOf(now, prefs).name}</p>
    </div>
  );
}

function Month({ now }: Face) {
  const { prefs } = useDateTime();
  const { name, before, days } = monthOf(now, prefs), today = calendarDateIn(now, prefs.timezone).d;
  return (
    <div className="flex w-full min-h-0 flex-1 flex-col text-center leading-none text-[clamp(0.5rem,min(5cqi,6.6cqh),2rem)]">
      <p className="shrink-0 pb-[0.4em] text-[1.15em] font-semibold">{name}</p>
      <div className="grid min-h-0 flex-1 grid-cols-7 items-center tabular-nums" style={{ gridAutoRows: "minmax(0, 1fr)" }}>
        {WEEK.map((d, n) => <span key={n} className="text-[0.85em] text-muted-foreground">{d}</span>)}
        {Array.from({ length: before }, (_, n) => <span key={`b${n}`} />)}
        {Array.from({ length: days }, (_, n) => n + 1).map(d => (
          <span key={d} aria-current={d === today ? "date" : undefined} className={cn("mx-auto flex h-[1.75em] w-[1.75em] max-h-full items-center justify-center rounded-full", d === today && "bg-primary font-bold text-primary-foreground")}>{d}</span>
        ))}
      </div>
    </div>
  );
}
