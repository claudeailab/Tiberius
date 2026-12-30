// Shared by the server and the pages (no Node imports): a service with a REST API and its requests
import { z } from "zod";

export const VERBS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
// How it knows who asks. header: a header of its own, such as X-API-Key
export const SIGN_INS = [{ key: "none", label: "None" }, { key: "token", label: "Token" }, { key: "login", label: "Password" }, { key: "header", label: "Header" }] as const;

const NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
export const restRequest = z.object({
  id: z.string().regex(/^[a-z0-9]{6,12}$/), name: z.string().trim().min(1, "Give the request a name").max(100), method: z.enum(VERBS),
  path: z.string().trim().max(2000), body: z.string().max(5000).optional(),
  headers: z.string().max(3000).refine(t => t.split("\n").every(l => !l.trim() || headerOf(l)), "Write each header on a line of its own, as Name: value").optional(),
});
export type RestRequest = z.infer<typeof restRequest>;
export const restRequests = z.object({ requests: z.array(restRequest).max(100).refine(r => new Set(r.map(x => x.id)).size === r.length, "Two requests have the same id") });

export const headerName = (name: string) => NAME.test(name);
export function headerOf(line: string): [string, string] | null {
  const at = line.indexOf(":"), name = line.slice(0, at).trim(), value = line.slice(at + 1).trim();
  return at > 0 && headerName(name) && /^[\x20-\x7e\x80-\xff]*$/.test(value) ? [name, value] : null;
}
export const headersOf = (text = "") => Object.fromEntries(text.split("\n").map(l => l.trim() ? headerOf(l) : null).filter(x => !!x));

// The service's address with a request's path. null: it isn't an address, or leads to another place than the service
export function restUrl(base: string, path: string): URL | null {
  try {
    const at = new URL(base), url = new URL(`${base.replace(/\/+$/, "")}${/^[?#]/.test(path) || !path ? "" : "/"}${path.replace(/^\/+/, "")}`);
    return url.origin === at.origin && /^https?:$/.test(url.protocol) ? url : null;
  } catch { return null; }
}

export const newRequestId = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => (b % 36).toString(36)).join("");
export const REST_DEVICE = "requests";   // the one device whose buttons are a service's requests
export const requestKey = (id: string) => `request:${id}`;
// How a request went the last time, on the service's page
export interface RestLast { at: string; ok: boolean; says: string }
export interface RestInfo { requests: RestRequest[]; last: Record<string, RestLast> }

// ---- A value inside an answer: "main.temp", "days[0].rain" ----

const steps = (path: string) => path.split(/[.[\]]+/).filter(Boolean);
export function pickFrom(text: string, path: string): string | null {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return null; }
  for (const s of steps(path)) { if (!v || typeof v !== "object" || !Object.hasOwn(v, s)) return null; v = (v as Record<string, unknown>)[s]; }
  return v === null || v === undefined ? null : typeof v === "object" ? JSON.stringify(v) : String(v);
}
// Every single value in it, to choose from
export function valuesIn(text: string, most = 200): { path: string; value: string }[] {
  const out: { path: string; value: string }[] = [];
  const walk = (v: unknown, path: string) => {
    if (out.length >= most) return;
    if (Array.isArray(v)) v.slice(0, 20).forEach((x, n) => walk(x, `${path}[${n}]`));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (!/[.[\]]/.test(k)) walk(x, path ? `${path}.${k}` : k); }
    else if (path && v !== null) out.push({ path, value: String(v).slice(0, 200) });
  };
  try { walk(JSON.parse(text), ""); } catch { /* not JSON: used whole */ }
  return out;
}
