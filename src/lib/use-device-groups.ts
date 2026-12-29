"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { mergeDevices, useLive } from "@/lib/live-client";
import type { Device, DeviceLine, IntegrationDevices } from "@/lib/integrations/types";
import { deviceKey } from "@/lib/location/area-types";

const EVERY = "/api/management/devices", NONE: ReadonlySet<string> = new Set();
const LATE = 1000;   // ms: only a device that takes longer is shown as updating
const keysOf = (gs: IntegrationDevices[]) => gs.flatMap(g => (g.waiting ?? []).map(id => deviceKey(g.integration.id, id)));

// The lines of device-stream.ts as they arrive. A plain answer is one line: { groups } or one integration's devices
async function readLines(url: string, signal: AbortSignal, take: (line: DeviceLine) => void) {
  const res = await fetch(url, { cache: "no-store", signal, headers: { Accept: "text/event-stream" } });
  if (!res.ok || !res.body) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  const line = (text: string) => {
    const json = text.replace(/^data: /, "").trim();
    if (!json) return;
    const l = JSON.parse(json) as DeviceLine | IntegrationDevices;
    take("integration" in l ? { groups: [l] } : l);
  };
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    const lines = (rest + (value ?? "")).split("\n");
    rest = done ? "" : lines.pop()!;
    lines.forEach(line);
    if (done) return;
  }
}

function taken(gs: IntegrationDevices[] | null, l: DeviceLine): IntegrationDevices[] | null {
  if ("groups" in l) return l.groups;
  if (!gs) return gs;
  if ("answered" in l) return l.device ? gs.map(g => g.integration.id === l.id ? { ...g, devices: mergeDevices(g.devices, [l.device!]) } : g) : gs;
  return gs.map(g => {
    if (g.integration.id !== l.group.integration.id) return g;
    const now = new Map([...g.devices, ...l.group.devices].map(d => [d.id, d]));
    return { ...l.group, devices: l.ids.flatMap(id => now.get(id) ?? []) };
  });
}

// The devices of a page (Home, Devices, Areas; one integration: its own address). initial: as last known, which came with
// the page; every device is asked again as it opens and after the live stream comes back, shown as each one answers, and
// then changed as they change. updating: one that takes longer than a second. A read that fails keeps what is shown;
// unread: there is nothing to show because it failed. change() works on the device as it is by then, so a late answer
// never undoes another change.
export function useDeviceGroups(initial: IntegrationDevices[] | null = null, url = EVERY) {
  const [groups, setGroups] = useState(initial);
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(() => new Set(keysOf(initial ?? [])));
  const [late, setLate] = useState(false);
  const [failed, setFailed] = useState(false);
  const last = useRef<AbortController>(undefined);

  // search: the local network is searched for new devices too
  const read = useCallback(async (search = false) => {
    last.current?.abort();
    const now = last.current = new AbortController();
    const timer = setTimeout(() => setLate(true), LATE);
    let got = false;
    await readLines(search ? `${url}?search=1` : url, now.signal, l => {
      if (now.signal.aborted) return;
      got = true;
      setGroups(gs => taken(gs, l));
      setWaiting(w => {
        if ("groups" in l) return new Set(keysOf(l.groups));
        const next = new Set(w);
        if ("answered" in l) next.delete(deviceKey(l.id, l.answered));
        else for (const key of w) if (key.startsWith(deviceKey(l.group.integration.id, ""))) next.delete(key);
        return next;
      });
    }).catch(() => { got = false; });
    clearTimeout(timer);
    if (now.signal.aborted) return true;   // the page is closed, or read again meanwhile
    setLate(false);
    setWaiting(NONE);
    setFailed(!got);
    return got;
  }, [url]);
  useEffect(() => {
    const first = setTimeout(read, 0);
    return () => { clearTimeout(first); last.current?.abort(); };
  }, [read]);

  useLive("devices", m => {
    setGroups(gs => gs && gs.map(g => g.integration.id === m.integration.id
      ? { ...g, integration: m.integration, devices: mergeDevices(g.devices, m.devices), error: m.error, searching: m.searching } : g));
  });
  useLive("connected", () => { read(); });

  const put = useCallback((integrationId: number, f: (g: IntegrationDevices) => IntegrationDevices) => setGroups(gs => gs && gs.map(g => g.integration.id === integrationId ? f(g) : g)), []);
  const change = useCallback((integrationId: number, deviceId: string, f: (d: Device) => Device) =>
    put(integrationId, g => ({ ...g, devices: g.devices.map(d => d.id === deviceId ? f(d) : d) })), [put]);
  const updating = useCallback((integrationId: number, deviceId: string) => late && waiting.has(deviceKey(integrationId, deviceId)), [late, waiting]);

  // Nothing known yet (the first start): what there is comes with the first answer
  const known = groups && (groups.some(g => g.devices.length) || !groups.some(g => g.unread)) ? groups : null;
  return { groups: known, unread: failed && !known, read, change, put, updating };
}

// An area's devices as they are now: found (by key), and how many can't be read (their integration doesn't answer).
// One that its integration no longer has is in neither
export function areaDevices(keys: string[], groups: IntegrationDevices[]) {
  const all = new Map(groups.flatMap(g => g.devices.map(device => [deviceKey(g.integration.id, device.id), { integration: g.integration, device }] as const)));
  const down = new Set(groups.filter(g => g.error || g.integration.status !== "connected").map(g => String(g.integration.id)));
  const missing = keys.filter(k => !all.has(k) && down.has(k.slice(0, k.indexOf(":"))));
  return { items: keys.flatMap(k => all.get(k) ?? []), missing };
}
