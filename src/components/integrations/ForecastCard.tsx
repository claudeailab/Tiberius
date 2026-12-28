"use client";

import { useDateTime } from "@/components/DateTimeProvider";
import { wmo } from "@/components/dashboards/weather-icons";
import { formatWeekday } from "@/lib/datetime";
import { cn } from "@/lib/utils";
import type { Weather } from "@/lib/integrations/types";

// The Weather page's days: from today, each with its high, low, rain and UV index; the next hours above them
const NEXT = 12;   // hours: two rows of six on every screen

export function ForecastCard({ weather: { hours, days } }: { weather: Weather }) {
  const { prefs, formatTime } = useDateTime();
  return (
    <>
      <h2 className="mb-2 font-semibold">Next hours</h2>
      <ol className="mb-4 grid grid-cols-6 gap-x-1 gap-y-3 text-center text-[0.8125rem] tabular-nums">
        {hours.slice(0, NEXT).map((h, n) => {
          const { label, Icon } = wmo(h.code, h.day);
          return (
            <li key={h.at} title={label} className="min-w-0">
              <p className="text-xs text-muted-foreground">{n === 0 ? "Now" : formatTime(h.at)}</p>
              <Icon className="mx-auto my-1 h-5 w-5 text-brand" role="img" aria-label={label} />
              <p className="font-semibold">{Math.round(h.temperature)}°</p>
              {h.rain !== null && <p className="text-xs text-muted-foreground">{h.rain}%</p>}
            </li>
          );
        })}
      </ol>
      <h2 className="font-semibold">Next days</h2>
      <table className="w-full text-[0.8125rem] tabular-nums">
        <thead className="text-xs text-muted-foreground">
          <tr>{["Day", "", "Low", "High", "Rain", "UV"].map((x, n) => <th key={n} scope="col" className={cn("pb-1 font-normal", n ? "text-right" : "text-left")}>{x || <span className="sr-only">Weather</span>}</th>)}</tr>
        </thead>
        <tbody>
          {days.map((d, n) => {
            const { label, Icon } = wmo(d.code);
            return (
              <tr key={d.date} title={label} className="border-t border-border">
                <th scope="row" className="py-1.5 text-left font-medium">{n === 0 ? "Today" : formatWeekday(`${d.date}T12:00:00Z`, { ...prefs, timezone: "UTC" }).slice(0, 3)}</th>
                <td><Icon className="ml-auto h-5 w-5 text-brand" role="img" aria-label={label} /></td>
                <td className="text-right text-muted-foreground">{Math.round(d.min)}°</td>
                <td className="text-right font-semibold">{Math.round(d.max)}°</td>
                <td className="text-right whitespace-nowrap">{d.rain === null ? "—" : `${d.rain}%`}{!!d.amount && <span className="block text-xs text-muted-foreground">{Math.round(d.amount * 10) / 10} mm</span>}</td>
                <td className="text-right">{d.uv === null ? "—" : Math.round(d.uv)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-xs text-muted-foreground hover:text-foreground hover:underline">Weather data by Open-Meteo.com</a>
    </>
  );
}
