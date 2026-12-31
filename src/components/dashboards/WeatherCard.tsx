"use client";

import { CloudRain, Droplets, Sunrise, Sunset, Sun, Thermometer, Umbrella, Wind } from "lucide-react";
import { useDateTime } from "@/components/DateTimeProvider";
import { wmo } from "@/components/dashboards/weather-icons";
import { formatWeekday, lengthInWords } from "@/lib/datetime";
import type { Weather } from "@/lib/integrations/types";
import type { WeatherText } from "@/lib/integrations/weather-codes";
import { alignOf, COLORS, type Card } from "@/lib/dashboards/types";
import { cn } from "@/lib/utils";
import { useNow } from "./ClockCard";
import { Fit } from "./Fit";
import { Shell, pad } from "./Shell";
import type { Dash } from "./context";

const deg = (n: number) => `${Math.round(n)}°`;
type View = { card: Card; data: Weather };

// The weather at Home, in the way that was chosen (FORECASTS in lib/dashboards/styles.ts)
export function WeatherCard({ card, dash }: { card: Card; dash: Dash }) {
  const w = dash.weather;
  if (!w) return <Shell><div className="h-full animate-pulse bg-muted/50" /></Shell>;
  if (!w.data) return <Shell><p className={cn("m-auto text-center text-xs text-muted-foreground", pad)}>{w.error ?? "Add Weather in Integrations to see the forecast."}</p></Shell>;
  const Way = card.view === "sky" ? Sky : card.view === "today" ? Today : card.view === "hours" ? Hours : card.view === "temperature" || card.view === "rain" ? Ahead : card.view === "list" ? List : card.view === "sun" ? SunPath : NowAndDays;
  return <Way card={card} data={w.data} />;
}

const Heading = ({ children }: { children: React.ReactNode }) => <Fit className="shrink-0 text-[0.9em] font-semibold leading-tight">{children}</Fit>;
const useDay = () => { const { prefs } = useDateTime(); return (date: string) => formatWeekday(`${date}T12:00:00Z`, { ...prefs, timezone: "UTC" }).slice(0, 3); };

function NowAndDays({ card, data }: View) {
  const dayOf = useDay();
  const now = wmo(data.now.code, data.now.day);
  const days = data.days.slice(0, card.days ?? 5);
  const center = alignOf(card) === "center";
  return (
    <Shell>
      <div className={cn("flex min-h-0 flex-1 flex-col justify-evenly gap-[0.3em] leading-tight", pad,
        // The days are left out when the card is too low for them; now then fills it
        days.length ? "text-[clamp(0.625rem,min(4.4cqi,8.6cqh),2rem)] [@container(max-height:6rem)]:text-[clamp(0.625rem,min(4.8cqi,30cqh),2rem)]" : "text-[clamp(0.625rem,min(4.8cqi,24cqh),3rem)]")}>
        <div className={cn("flex items-center gap-[0.8em]", center && "justify-center")}>
          <now.Icon className="h-[2.8em] w-[2.8em] shrink-0 text-brand" aria-hidden />
          <p className="text-[2.6em] font-bold leading-none tabular-nums">{deg(data.now.temperature)}</p>
          <div className="min-w-0 [@container(max-width:8rem)]:hidden">
            <Fit className="font-semibold">{card.name || now.label}</Fit>
            <p className="flex gap-x-[0.8em] whitespace-nowrap text-[0.85em] text-muted-foreground">
              <span className="flex items-center gap-1"><Droplets className="h-[1em] w-[1em]" aria-hidden />{data.now.humidity} %</span>
              <span className="flex items-center gap-1 [@container(max-width:12rem)]:hidden"><Wind className="h-[1em] w-[1em]" aria-hidden />{Math.round(data.now.wind)} km/h</span>
            </p>
          </div>
        </div>
        {days.length > 0 && (
          <div className="grid gap-1 [@container(max-height:6rem)]:hidden" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
            {days.map(d => {
              const x = wmo(d.code);
              return (
                <div key={d.date} className="flex min-w-0 flex-col items-center gap-[0.15em] text-center" title={x.label}>
                  <Fit className="w-full text-[0.85em] text-muted-foreground">{dayOf(d.date)}</Fit>
                  <x.Icon className="h-[1.7em] w-[1.7em]" aria-label={x.label} />
                  <span className="font-medium tabular-nums">{deg(d.max)}</span>
                  <span className="text-[0.85em] tabular-nums text-muted-foreground">{deg(d.min)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Shell>
  );
}

// The colours of the sky as it is, dark enough for white words in both themes
const SKY: Record<WeatherText, [day: string, night: string]> = {
  Clear: ["#1d5fc4, #3f8fd8", "#0a1535, #24376e"], "Mainly clear": ["#2463bd, #4a8fcb", "#0d1838, #2b3d70"], "Partly cloudy": ["#36649f, #5f8bb3", "#131e3c, #36466e"],
  Overcast: ["#4a5a70, #6d7e92", "#1b2434, #3a475b"], Fog: ["#5a6673, #7c8791", "#252d38, #454f5c"], Drizzle: ["#3b5573, #5b7a95", "#16223a, #334a66"], Rain: ["#2b4463, #4a6a88", "#101b30, #2a4058"],
  Snow: ["#55718f, #7f97af", "#24324a, #4b5f7a"], Thunderstorm: ["#2c2f55, #54527e", "#14142e, #38355c"],
};

function Sky({ card, data }: View) {
  const { label, Icon } = wmo(data.now.code, data.now.day), today = data.days[0];
  return (
    <Shell background={`linear-gradient(to bottom, ${SKY[label][data.now.day ? 0 : 1]})`} className="text-white">
      <Icon aria-hidden className="absolute -right-[4cqi] -bottom-[8cqh] h-[min(80cqh,60cqi)] w-[min(80cqh,60cqi)] opacity-25" strokeWidth={1.25} />
      <div className={cn("relative flex min-h-0 flex-1 flex-col justify-center gap-[0.25em] leading-tight text-[clamp(0.625rem,min(7cqi,12.5cqh),2.5rem)]", pad, alignOf(card) === "center" && "items-center text-center")}>
        {card.name && <Fit className="text-[0.85em]">{card.name}</Fit>}
        <p className="text-[3.4em] font-bold leading-none tracking-tight tabular-nums">{deg(data.now.temperature)}</p>
        <Fit className="font-semibold">{label}</Fit>
        {today && <p className="whitespace-nowrap text-[0.85em] tabular-nums [@container(max-height:5rem)]:hidden">High {deg(today.max)} · Low {deg(today.min)}</p>}
      </div>
    </Shell>
  );
}

function Today({ card, data }: View) {
  const { label, Icon } = wmo(data.now.code, data.now.day), today = data.days[0];
  const facts: [React.ElementType, string, string][] = [
    [Thermometer, "Feels like", deg(data.now.feels)], [Droplets, "Humidity", `${Math.round(data.now.humidity)} %`], [Wind, "Wind", `${Math.round(data.now.wind)} km/h`],
    ...(today ? [[Thermometer, "High, low", `${deg(today.max)} ${deg(today.min)}`], ...(today.rain === null ? [] : [[Umbrella, "Rain", `${today.rain} %`]]), ...(today.uv === null ? [] : [[Sun, "UV index", String(Math.round(today.uv))]])] as [React.ElementType, string, string][] : []),
  ];
  return (
    <Shell>
      <div className={cn("flex min-h-0 flex-1 flex-col justify-evenly gap-[0.4em] leading-tight text-[clamp(0.5625rem,min(4.5cqi,8cqh),1.75rem)]", pad)}>
        <div className={cn("flex items-center gap-[0.7em]", alignOf(card) === "center" && "justify-center")}>
          <Icon aria-hidden className="h-[2.4em] w-[2.4em] shrink-0 text-brand" />
          <p className="text-[2.3em] font-bold leading-none tabular-nums">{deg(data.now.temperature)}</p>
          <Fit className="font-semibold">{card.name || label}</Fit>
        </div>
        <dl className="grid grid-cols-3 gap-x-[0.6em] gap-y-[0.5em]">
          {facts.map(([Fact, what, value]) => (
            <div key={what} className="min-w-0 text-center">
              <dt className="flex items-center justify-center gap-[0.3em] text-[0.8em] whitespace-nowrap text-muted-foreground"><Fact aria-hidden className="h-[1em] w-[1em] shrink-0 [@container(max-width:14rem)]:hidden" />{what}</dt>
              <dd className="font-semibold whitespace-nowrap tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Shell>
  );
}

// "3 PM" for a full hour, "15:00"
const useHour = () => { const { formatTime } = useDateTime(); return (at: string) => formatTime(at).replace(/:00 (?=[AP]M)/, " "); };

// The next hours side by side: fewer on a narrow card
const LAST = ["", "", "", "", "[@container(max-width:12rem)]:hidden", "[@container(max-width:15rem)]:hidden", "[@container(max-width:20rem)]:hidden", "[@container(max-width:20rem)]:hidden", "[@container(max-width:27rem)]:hidden", "[@container(max-width:27rem)]:hidden"];
function Hours({ card, data }: View) {
  const hour = useHour();
  return (
    <Shell>
      <div className={cn("flex min-h-0 flex-1 flex-col justify-evenly gap-[0.3em] text-[clamp(0.5625rem,min(6cqi,13cqh),1.75rem)] [@container(min-width:15rem)]:text-[clamp(0.5625rem,min(5cqi,13cqh),1.75rem)] [@container(min-width:20rem)]:text-[clamp(0.5625rem,min(3.9cqi,13cqh),1.75rem)] [@container(min-width:27rem)]:text-[clamp(0.5625rem,min(3.2cqi,13cqh),1.75rem)]", pad)}>
        {card.name && <Heading>{card.name}</Heading>}
        <ol className="flex text-center leading-tight tabular-nums">
          {data.hours.slice(0, LAST.length).map((h, n) => {
            const { label, Icon } = wmo(h.code, h.day);
            return (
              <li key={h.at} title={label} className={cn("flex min-w-0 flex-1 flex-col items-center gap-[0.35em]", LAST[n])}>
                <span className="text-[0.8em] whitespace-nowrap text-muted-foreground">{n ? hour(h.at) : "Now"}</span>
                <Icon role="img" aria-label={label} className="h-[1.9em] w-[1.9em] text-brand" />
                <span className="text-[1.15em] font-semibold">{deg(h.temperature)}</span>
                <span className="text-[0.8em] whitespace-nowrap text-muted-foreground">{h.rain === null ? "\u00a0" : `${h.rain}%`}</span>
              </li>
            );
          })}
        </ol>
      </div>
    </Shell>
  );
}

// The next 24 hours as a graph: the temperature as a line, the chance of rain as bars
function Ahead({ card, data }: View) {
  const hour = useHour();
  const { hours } = data, rain = card.view === "rain", values = hours.map(h => rain ? h.rain ?? 0 : h.temperature);
  const high = Math.max(...values), low = Math.min(...values), top = hours[values.indexOf(high)];
  const y = (v: number) => 92 - (v - low) / Math.max(1, high - low) * 80, line = values.map((v, n) => `${(n / Math.max(1, values.length - 1) * 100).toFixed(2)},${y(v).toFixed(2)}`).join(" ");
  return (
    <Shell>
      <div className={cn("flex min-h-0 flex-1 flex-col gap-[0.4em] text-[clamp(0.5625rem,min(4.6cqi,9.5cqh),1.5rem)]", pad)}>
        <div className="flex shrink-0 items-center gap-[0.5em] leading-tight">
          {rain ? <CloudRain aria-hidden className="h-[1.2em] w-[1.2em] shrink-0 text-brand" /> : <Thermometer aria-hidden className="h-[1.2em] w-[1.2em] shrink-0 text-brand" />}
          <Fit className="flex-1 font-semibold">{card.name || (rain ? "Chance of rain" : "Temperature")}</Fit>
          {hours.length > 0 && <span className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">{!rain ? `${deg(low)} to ${deg(high)}` : high ? `${high}% at ${hour(top.at)}` : "No rain"}</span>}
        </div>
        {rain ? (
          <div className="flex min-h-0 flex-1 items-end gap-[1.5%] border-b border-edge">
            {values.map((v, n) => <span key={n} className="flex-1 rounded-t-[0.2em] bg-primary" style={{ height: `${Math.max(v, 1.5)}%`, opacity: 0.35 + v / 155 }} />)}
          </div>
        ) : (
          <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="min-h-0 w-full flex-1 text-primary">
            <polygon points={`0,100 ${line} 100,100`} fill="currentColor" opacity="0.18" />
            <polyline points={line} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </svg>
        )}
        <div className="flex shrink-0 justify-between text-[0.8em] leading-none tabular-nums text-muted-foreground [@container(max-height:5rem)]:hidden">
          {[0, 6, 12, 18, 23].map(n => hours[n] && <span key={n} className="whitespace-nowrap">{n ? hour(hours[n].at) : "Now"}</span>)}
        </div>
      </div>
    </Shell>
  );
}

// The days under one another, each with where its low and high are among all of them
function List({ card, data }: View) {
  const dayOf = useDay(), days = data.days.slice(0, card.days ?? 7);
  const low = Math.min(...days.map(d => d.min)), span = Math.max(1, Math.max(...days.map(d => d.max)) - low), rows = days.length + (card.name ? 1 : 0);
  return (
    <Shell>
      <div className={cn("flex min-h-0 flex-1 flex-col leading-none", pad)} style={{ fontSize: `clamp(0.5rem, min(5.2cqi, ${(58 / Math.max(rows, 1)).toFixed(1)}cqh), 1.5rem)` }}>
        {card.name && <Heading>{card.name}</Heading>}
        <ul className="flex min-h-0 flex-1 flex-col justify-evenly tabular-nums">
          {days.map((d, n) => {
            const { label, Icon } = wmo(d.code);
            return (
              <li key={d.date} title={label} className="flex items-center gap-[0.6em]">
                <span className="w-[3em] shrink-0 font-medium">{n ? dayOf(d.date) : "Today"}</span>
                <Icon role="img" aria-label={label} className="h-[1.4em] w-[1.4em] shrink-0 text-brand" />
                <span className="w-[2.6em] shrink-0 text-right text-[0.85em] text-muted-foreground [@container(max-width:12rem)]:hidden">{d.rain === null ? "" : `${d.rain}%`}</span>
                <span className="w-[2em] shrink-0 text-right text-muted-foreground">{deg(d.min)}</span>
                <span className="relative h-[0.35em] min-w-0 flex-1 rounded-full bg-muted"><span className="absolute inset-y-0 rounded-full bg-primary" style={{ left: `${(d.min - low) / span * 100}%`, right: `${100 - (d.max - low) / span * 100}%` }} /></span>
                <span className="w-[2em] shrink-0 text-right font-semibold">{deg(d.max)}</span>
              </li>
            );
          })}
        </ul>
      </div>
    </Shell>
  );
}

// Where the sun is between its rise and its set
const SUN = COLORS.amber;
function SunPath({ card, data }: View) {
  const { formatTime } = useDateTime(), now = useNow(60_000);
  const rise = data.sun && Date.parse(data.sun.rise), set = data.sun && Date.parse(data.sun.set);
  if (!rise || !set) return <Shell><p className={cn("m-auto text-center text-[clamp(0.625rem,min(6cqi,16cqh),1.5rem)] text-muted-foreground", pad)}>{data.now.day ? "The sun doesn't set today" : "The sun doesn't rise today"}</p></Shell>;
  const past = now ? Math.max(0, Math.min(1, (now.getTime() - rise) / (set - rise))) : 0, up = past > 0 && past < 1, turn = Math.PI * (1 - past);
  const at = { x: 50 + 44 * Math.cos(turn), y: 44 - 38 * Math.sin(turn) };
  return (
    <Shell>
      <div className={cn("flex min-h-0 flex-1 flex-col gap-[0.35em] text-[clamp(0.5625rem,min(5cqi,9.5cqh),1.75rem)] leading-tight", pad)}>
        {card.name && <Heading>{card.name}</Heading>}
        <svg aria-hidden viewBox="0 0 100 50" className="min-h-0 w-full flex-1 [@container(max-height:5rem)]:hidden">
          <path d="M6 44 A44 38 0 0 1 94 44" fill="none" stroke="var(--color-edge)" strokeWidth="2" strokeDasharray="0.1 3.6" strokeLinecap="round" />
          {up && <path d={`M6 44 A44 38 0 0 1 ${at.x.toFixed(2)} ${at.y.toFixed(2)}`} fill="none" stroke={SUN} strokeWidth="2.4" strokeLinecap="round" />}
          <line x1="1" y1="44" x2="99" y2="44" stroke="var(--color-edge)" strokeWidth="0.8" />
          {up && <circle cx={at.x} cy={at.y} r="4.6" fill={SUN} />}
          <text x="50" y="37" textAnchor="middle" fontSize="7" fontWeight="600" fill="currentColor">{up && now ? `${lengthInWords(set - now.getTime())} left` : `${lengthInWords(set - rise)} of daylight`}</text>
        </svg>
        <div className="flex shrink-0 items-center justify-between whitespace-nowrap font-semibold tabular-nums [@container(max-height:5rem)]:my-auto">
          <span className="flex items-center gap-[0.35em]"><Sunrise role="img" aria-label="Sunrise" className="h-[1.4em] w-[1.4em] text-brand" />{formatTime(data.sun!.rise)}</span>
          <span className="flex items-center gap-[0.35em]"><Sunset role="img" aria-label="Sunset" className="h-[1.4em] w-[1.4em] text-brand" />{formatTime(data.sun!.set)}</span>
        </div>
      </div>
    </Shell>
  );
}
