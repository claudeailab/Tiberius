import http from "http";
import https from "https";
import net from "net";

// A web request to an address somebody gave: a flow's "Send a web request", and the REST integration. A name or address
// of the home network may have a certificate of its own; on the internet it must be a valid one

const PATIENCE = 15_000, MOST = 1_000_000, HOPS = 5;
export interface Answered { status: number; ok: boolean; text: string }

// Home addresses: private ones, and names that only a home network has
export function atHome(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (net.isIPv4(h)) return /^(10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h);
  if (net.isIPv6(h)) return h === "::1" || /^f[cd]|^fe[89ab]/.test(h);
  return !h.includes(".") || /\.(local|lan|home|internal|home\.arpa)$/.test(h);
}

const once = (url: URL, method: string, headers: Record<string, string>, body?: string) => new Promise<{ status: number; to?: string; text: string }>((resolve, reject) => {
  const lib = url.protocol === "https:" ? https : http, payload = body === undefined ? undefined : Buffer.from(body);
  const req = lib.request(url, {
    method, signal: AbortSignal.timeout(PATIENCE), ...(url.protocol === "https:" && atHome(url.hostname) ? { rejectUnauthorized: false } : {}),
    headers: { "Accept-Encoding": "identity", "User-Agent": "Tiberius", ...headers, ...(payload ? { "Content-Length": payload.length } : {}) },
  }, res => {
    const parts: Buffer[] = [];
    let size = 0;
    const done = () => resolve({ status: res.statusCode ?? 0, to: res.headers.location, text: Buffer.concat(parts).toString("utf8") });
    res.on("data", (d: Buffer) => { if (size < MOST) parts.push(d); size += d.length; if (size >= MOST) { done(); req.destroy(); } });
    res.on("end", done);
    res.on("error", reject);
  });
  req.on("error", err => reject(err.name === "AbortError" || err.name === "TimeoutError" ? new Error(`${url.host} didn't answer in ${PATIENCE / 1000} seconds`) : err));
  req.end(payload);
});

// secret: headers that only the address itself may see, not one it leads to
export async function webRequest(r: { url: URL; method: string; headers?: Record<string, string>; secret?: Record<string, string>; body?: string }): Promise<Answered> {
  let { url, method, body } = r;
  const given = Object.keys(r.headers ?? {}).some(h => h.toLowerCase() === "content-type");
  for (let hop = 0; ; hop++) {
    let json = false;
    try { json = body !== undefined && typeof JSON.parse(body) === "object"; } catch { /* plain text */ }
    const a = await once(url, method, { ...(body === undefined || given ? {} : { "Content-Type": json ? "application/json" : "text/plain; charset=utf-8" }), ...r.headers, ...(url.origin === r.url.origin ? r.secret : {}) }, body);
    if (![301, 302, 303, 307, 308].includes(a.status) || !a.to) return { status: a.status, ok: a.status >= 200 && a.status < 300, text: a.text };
    if (hop >= HOPS) throw new Error(`${url.host} leads from one address to the next without end`);
    url = new URL(a.to, url);
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("It leads to an address that isn't a web address");
    // As a browser does: what was sent isn't sent again, unless the answer asks for it
    if (a.status < 307 && method !== "GET") { method = "GET"; body = undefined; }
  }
}
