import { canonicalZone } from "./datetime";

// The country a timezone is in ("Europe/London": GB), of these; else the one of the browser's language ("en-GB"). Browsers
// that don't say a country's timezones have only the language
export function countryAt(timezone: string, countries: readonly string[], language = ""): string | undefined {
  const zones = countries.map(c => {
    const l = new Intl.Locale(`und-${c}`) as Intl.Locale & { getTimeZones?: () => string[]; timeZones?: string[] };
    return [c, l.getTimeZones?.() ?? l.timeZones ?? []] as const;
  });
  const here = canonicalZone(timezone);
  const found = zones.find(([, z]) => z.includes(timezone)) ?? zones.find(([, z]) => z.includes(here)) ?? zones.find(([, z]) => z.some(x => canonicalZone(x) === here));
  if (found) return found[0];
  try { const region = new Intl.Locale(language).region; return region && countries.includes(region) ? region : undefined; } catch { return undefined; }
}
