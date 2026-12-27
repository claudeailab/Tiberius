import type { Place } from "./zone-types";

// Address search for placing a zone, on OpenStreetMap's data (free, no key), through two services:
// - while typing (?suggest=1): Photon, made for search-as-you-type; fair use, so the page waits for a pause in the typing
//   and answers are cached. https://photon.komoot.io/
// - on Enter: Nominatim, better at full addresses with house numbers. Its policy: at most one request a second for the
//   whole application, no search-as-you-type, results cached. https://operations.osmfoundation.org/policies/nominatim/
const PHOTON = "https://photon.komoot.io/api/";
const NOMINATIM = "https://nominatim.openstreetmap.org/search";
const HEADERS = { "User-Agent": "Tiberius/1 (self-hosted smart home server)", "Accept-Language": "en" };
const cache = ((globalThis as { __tiberiusGeocode?: Map<string, { at: number; results: Place[] }> }).__tiberiusGeocode ??= new Map());
let last = 0;

interface Near { suggest?: boolean; lat?: number; lon?: number }   // lat, lon: where the map is, only for suggest
export async function findPlaces(q: string, { suggest, lat, lon }: Near = {}): Promise<Place[]> {
  const key = `${suggest ? `s:${lat}:${lon}` : "f"}:${q.toLowerCase()}`, hit = cache.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600_000) return hit.results;
  const results = await (suggest ? photon(q, lat, lon) : nominatim(q));
  if (cache.size > 1000) cache.clear();
  cache.set(key, { at: Date.now(), results });
  return results;
}

export class Refused extends Error {}
async function ask<T>(url: string, params: Record<string, string>): Promise<T> {
  const res = await fetch(`${url}?${new URLSearchParams(params)}`, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Refused(`Address search answered ${res.status}`);
  return await res.json() as T;
}

async function nominatim(q: string): Promise<Place[]> {
  // One request a second, shared by everyone using this Tiberius
  const wait = last + 1100 - Date.now();
  last = Math.max(Date.now(), last + 1100);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  const rows = await ask<{ display_name: string; lat: string; lon: string }[]>(NOMINATIM, { q, format: "jsonv2", limit: "5" });
  return rows.map(r => ({ name: r.display_name, latitude: Number(r.lat), longitude: Number(r.lon) }));
}

type Feature = { geometry: { coordinates: [number, number] }; properties: Partial<Record<"name" | "street" | "housenumber" | "postcode" | "district" | "city" | "state" | "country", string>> };
async function photon(q: string, lat?: number, lon?: number): Promise<Place[]> {
  const near: Record<string, string> = lat !== undefined && lon !== undefined ? { lat: String(lat), lon: String(lon), zoom: "8" } : {};
  const { features } = await ask<{ features: Feature[] }>(PHOTON, { q, limit: "8", lang: "en", ...near });
  const seen = new Set<string>();
  return features.flatMap(({ geometry, properties: p }) => {
    const street = [p.street, p.housenumber].filter(Boolean).join(" ");
    const name = [...new Set([p.name, street, p.district, [p.postcode, p.city].filter(Boolean).join(" "), p.city ? "" : p.state, p.country])].filter(Boolean).join(", ");
    if (!name || seen.has(name)) return [];   // one street comes as several pieces
    seen.add(name);
    return [{ name, latitude: geometry.coordinates[1], longitude: geometry.coordinates[0] }];
  }).slice(0, 5);
}
