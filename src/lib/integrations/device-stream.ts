import { knownDevices, readNow } from "./index";
import type { Integration } from "./store";
import type { DeviceLine } from "./types";

// What a page of devices gets, over one connection: first every device as last known, then each one as it answers and
// each integration as its reading ends. Sent as events, which no proxy holds back (see /api/live)
export function streamDevices(list: Integration[], search = false): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: DeviceLine) => { try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(line)}\n\n`)); } catch { /* the page is closed */ } };
      const groups = list.map(knownDevices);
      send({ groups });
      await Promise.all(list.map(async (i, n) => {
        const sent = new Map(groups[n].devices.map(d => [d.id, JSON.stringify(d)]));
        const fresh = (d: (typeof groups)[number]["devices"][number]) => { const now = JSON.stringify(d), is = sent.get(d.id) !== now; sent.set(d.id, now); return is; };
        const group = await readNow(i, d => send({ id: i.id, answered: d.id, ...(fresh(d) ? { device: d } : {}) }), search);
        send({ group: { ...group, devices: group.devices.filter(fresh) }, ids: group.devices.map(d => d.id) });
      })).catch(err => console.error("[devices] not all were read:", err));
      try { controller.close(); } catch { /* the page is closed */ }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-store, no-transform", "X-Accel-Buffering": "no" } });
}
export const wantsStream = (req: Request) => req.headers.get("accept") === "text/event-stream";
