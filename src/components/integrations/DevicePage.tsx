"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronDown, ChevronRight, Power, RefreshCw, SearchX } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useMay } from "@/components/AccessProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { RowsSkeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useDateTime } from "@/components/DateTimeProvider";
import { DevicesUnread, failed, powerSwitchesOf, putBack, runControl, switchesOf, toggle } from "@/components/integrations/device-ui";
import { FirmwareBar } from "@/components/integrations/FirmwareBar";
import { updateButton } from "@/lib/integrations/firmware";
import { deviceHref } from "@/lib/integrations/href";
import { NumberControl } from "@/components/integrations/NumberControl";
import { isSpeaker } from "@/lib/integrations/speaker";
import { pressLook } from "@/components/integrations/press-icons";
import { firstButtons, settingsOf, shownValue } from "@/lib/integrations/state";
import { AddAddressDevice, EditAddressDevice } from "@/components/integrations/AddressDevice";
import { DEVICE_KINDS, behindOf, type BehindDevice, type Device, type DeviceControl, type DeviceReport, type IntegrationDevices, type IntegrationSummary } from "@/lib/integrations/types";
import { UpdatingDot } from "@/components/integrations/UpdatingDot";
import { ViaChip } from "@/components/integrations/StatusPill";
import { CameraView } from "@/components/integrations/CameraView";
import { ScreenView } from "@/components/integrations/ScreenView";
import { COMPACT, IntegrationActions } from "@/components/integrations/IntegrationActions";
import { AddMatterDevice, EditMatterDevice } from "@/components/integrations/MatterDevice";
import { RemoteButtons } from "@/components/integrations/RemoteButtons";
import { VacuumMap } from "@/components/integrations/VacuumMap";
import { MediaPanel } from "@/components/integrations/MediaPlayer";
import { SpeakerView } from "@/components/integrations/SpeakerView";
import { ForecastCard } from "@/components/integrations/ForecastCard";
import { SongSearch } from "@/components/integrations/SongSearch";
import { AcRemote, onRemote } from "@/components/integrations/AcRemote";
import { AirProtocol } from "@/components/integrations/AirProtocol";
import { sendAc } from "@/lib/integrations/ac";
import { PLAY_FOUND, changesTrack, isMediaKey, mediaKey, sendMedia, startSong } from "@/lib/integrations/media";
import type { MediaCommand, Song } from "@/lib/integrations/types";
import { ShowAtOnce } from "@/components/integrations/ShowAtOnce";
import { canHold } from "@/lib/integrations/camera-hold";
import { AreaSelect } from "@/components/location/AreaSelect";
import { Pack, type PackCard } from "@/components/Pack";
import { cn } from "@/lib/utils";
import { kindIcon } from "@/components/integrations/DeviceCard";
import { pageTitle } from "@/lib/ui-conventions";
import { useLive } from "@/lib/live-client";
import { Pagination } from "@/components/ui/pagination";
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, pageSizeFrom } from "@/lib/pagination";

interface DeviceEvent { id: number; text: string; userEmail: string | null; at: string }
export interface Loaded { integration?: IntegrationSummary; device: Device | null; behind: BehindDevice[]; error?: string; events: DeviceEvent[]; total: number; readAt: string }

// The page of Activity shown, and how many entries a page holds (remembered on this device)
interface Shown { page: number; size: number }
const SIZE_KEY = "activity-page-size";
const FIRST: Shown = { page: 1, size: DEFAULT_PAGE_SIZE };
function firstPage(): Shown {
  try { return { page: 1, size: pageSizeFrom(localStorage.getItem(SIZE_KEY)) }; } catch { return FIRST; }
}

async function fetchDevice(integrationId: number, deviceId: string, { page, size }: Shown): Promise<Loaded | null> {
  const res = await fetch(`/api/management/integrations/${integrationId}/devices/${encodeURIComponent(deviceId)}?page=${page}&size=${size}`, { cache: "no-store" }).catch(() => null);
  if (!res?.ok) return null;
  const json = await res.json() as Omit<Loaded, "readAt">;
  return { ...json, readAt: new Date().toISOString() };
}

const card = "ui-card rounded-xl border border-edge bg-card p-4 shadow-xs";
// Tiles share each row: the last ones grow, so a row never ends in a hole. Sliders take a wide tile
const tiles = "flex flex-wrap gap-2";
const tile = "flex min-w-0 flex-[1_1_7.5rem] flex-col rounded-lg bg-muted/50 px-3 py-2";
const label = "text-xs text-muted-foreground wrap-break-word";

// A change pushed for the device shown. The page may know more than the list (Tuya: a specification read only for
// the device's page): then its controls keep their shape and take the new states. For any other device the push is all there
// is: a control that isn't in it is gone (the button of an update that is installed)
function freshen(page: Device, live: Device, more: boolean): Device {
  const keys = new Set(live.controls.map(c => c.key));
  if (!more || page.controls.every(c => keys.has(c.key))) return { ...live, report: page.report };
  const byKey = new Map(live.controls.map(c => [c.key, c]));
  const controls = page.controls.map((c): DeviceControl => {
    const l = byKey.get(c.key);
    if (!l || l.type !== c.type) return c;
    if (c.type === "switch" && l.type === "switch") return { ...c, on: l.on };
    if (c.type === "select" && l.type === "select") return { ...c, value: l.value };
    if (c.type === "number" && l.type === "number") return { ...c, value: l.value };
    return c;
  });
  const read = new Map(live.readings.map(r => [r.key, r]));
  return { ...live, controls, readings: page.readings.map(r => read.get(r.key) ?? r), report: page.report };
}

// On and off of a wall display's screen, shown with it
const SCREEN_KEYS = ["ui:on", "ui:off"];

// One device: as last known (known, with the page), read when it opens and on Refresh; its changes then arrive as they happen
// (with its history). While a read takes longer than a second, the dot of its state says so.
// Its cards: what it does most (its switches, a cover's or a vacuum's buttons, a camera's picture, its map); its other controls and
// sensors; diagnostics and history; what it is. Pack arranges them to fit the screen.
export function DevicePage({ integration, known, alone, deviceId, ready }: { integration: IntegrationSummary; known: Loaded | null; alone: boolean; deviceId: string; ready: boolean }) {
  const { formatRecent } = useDateTime();
  const router = useRouter();
  // Back to the page the device was opened from (the list, an integration); straight from a link: to Devices
  const back = () => (window.history.length > 1 ? router.back() : router.push("/devices"));
  const may = useMay(), edit = may("devices:edit", "integrations:edit");
  const [data, setData] = useState(known);
  const [loaded, setLoaded] = useState(!!known);
  const [late, setLate] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [shown, setShown] = useState(FIRST);
  const latest = useRef(shown);   // an answer for a page no longer shown is dropped
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [learnName, setLearnName] = useState("");
  const [learning, setLearning] = useState(false);

  useEffect(() => {
    let live = true;
    const slow = setTimeout(() => setLate(true), 1000), asked = latest.current = firstPage();
    fetchDevice(integration.id, deviceId, asked).then(d => {
      clearTimeout(slow);
      if (!live) return;
      setData(x => kept(d, x, asked));
      setShown(latest.current);
      setLoaded(true);
      setLate(false);
    });
    return () => { live = false; clearTimeout(slow); };
  }, [integration.id, deviceId]);

  useLive("devices", m => {
    if (m.integration.id !== integration.id) return;
    const live = m.devices.find(d => d.id === deviceId), behind = new Map(m.devices.filter(d => d.through?.id === deviceId).map(d => [d.id, behindOf(d)]));
    if (behind.size) setData(x => x && { ...x, behind: [...x.behind.filter(d => !behind.has(d.id)), ...behind.values()].sort((a, b) => a.name.localeCompare(b.name)) });
    if (!live) return;
    setData(x => x && { ...x, device: x.device ? freshen(x.device, live, integration.provider === "tuya") : live, readAt: new Date().toISOString() });
    after(true);
  });
  useLive("connected", () => { reload(true); });

  // A read that fails keeps the device as it was, and an activity page no longer shown is left out
  function kept(d: Loaded | null, was: Loaded | null, asked: Shown): Loaded | null {
    if (!d || !was) return d ?? was;
    const now = !d.device && d.error && was.device ? { ...d, device: was.device, readAt: was.readAt } : d;
    return asked === latest.current ? now : { ...now, events: was.events, total: was.total };
  }

  // quiet: not asked for by the user, so it says nothing
  async function reload(quiet = false) {
    const asked = latest.current;
    const d = await fetchDevice(integration.id, deviceId, asked);
    if (!d) { if (!quiet) failed("Couldn't read the device"); return; }
    setData(x => kept(d, x, asked));
    if (d.error && !quiet) failed(d.error);
  }

  async function refresh() {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }

  // The integration as last read; with this as its only device, it is edited and removed here
  const summary = data?.integration ?? integration;
  function saved(g: IntegrationDevices) {
    if (g.devices.some(d => d.id === deviceId)) reload();
    else router.replace(`/integrations/${integration.number}`);   // it reaches another device now, or none
    router.refresh();
  }

  async function showPage(next: Shown) {
    latest.current = next;
    setShown(next);
    if (!await readEvents()) failed("Couldn't read the activity");
  }

  function resize(size: number) {
    try { localStorage.setItem(SIZE_KEY, String(size)); } catch {}
    showPage({ page: 1, size });
  }

  const device = data?.device ?? null;
  const change = (f: (d: Device) => Device) => setData(x => x?.device ? { ...x, device: f(x.device) } : x);
  const setDevice = (d: Device) => change(() => d);

  // A change made here is in the history at once: only the history is read back (the platform may still report the
  // old state for a moment, so the device itself is not)
  async function after(ok: boolean) {
    if (ok) await readEvents();
  }

  async function readEvents(): Promise<boolean> {
    const asked = latest.current;
    const res = await fetch(`/api/management/integrations/${integration.id}/devices/${encodeURIComponent(deviceId)}?only=events&page=${asked.page}&size=${asked.size}`, { cache: "no-store" }).catch(() => null);
    const json = res?.ok ? await res.json().catch(() => null) as { events: DeviceEvent[]; total: number } | null : null;
    if (json && asked === latest.current) setData(x => x && { ...x, events: json.events, total: json.total });
    return !!json;
  }

  async function flip(key: string, on: boolean) {
    if (!device) return;
    await after(await toggle({ integration, device }, key, on, change));
  }

  async function press(c: DeviceControl) {
    if (!device) return;
    setBusyKey(c.key);
    const ok = await runControl(integration, device, c.key, c.label);
    setBusyKey(null);
    if (ok && c !== updateButton(device)) toast.success(`Sent ${c.label}`);   // the bar says how an update goes
    await after(ok);
  }

  async function choose(c: Extract<DeviceControl, { type: "select" }>, value: string) {
    if (!device) return;
    const option = c.options.find(o => o.value === value);
    change(d => ({ ...d, controls: d.controls.map(x => x.key === c.key ? { ...c, value } : x) }));
    const ok = await runControl(integration, device, c.key, c.label, value, option?.label);
    if (!ok) change(d => putBack(d, device, c.key));
    await after(ok);
  }

  async function setNumber(c: Extract<DeviceControl, { type: "number" }>, value: number) {
    if (!device) return;
    if (device.media && c.key === mediaKey("volume")) return media("volume", value, shownValue(c, value));   // the player's bar goes with it
    change(d => ({ ...d, controls: d.controls.map(x => x.key === c.key ? { ...c, value } : x) }));
    const ok = await runControl(integration, device, c.key, c.label, value, shownValue(c, value));
    if (!ok) change(d => putBack(d, device, c.key));
    await after(ok);
  }

  // An air conditioner: what goes with a change (its power, what a mode has) is shown at once too
  async function climate(key: string, value: boolean | string | number) {
    if (device) await after(await sendAc(device, key, value, (d, k, label, v, vl) => runControl(integration, d, k, label, v, vl), change));
  }

  // A media player: shown at once; after a new song or another output, read again a moment later for what plays now
  async function media(key: MediaCommand, value?: boolean | number | string, valueLabel?: string) {
    if (!device) return;
    const ok = await sendMedia(device, key, value, valueLabel, (d, k, label, v, vl) => runControl(integration, d, k, label, v, vl), change);
    await after(ok);
    if (ok && changesTrack(key)) setTimeout(() => { reload(true).catch(() => {}); }, 1500);
  }

  // Chosen from the search: shown at once, and what plays is read a moment later (or put back when Spotify refused)
  async function playSong(s: Song) {
    if (!device) return;
    change(d => startSong(d, s));
    const ok = await runControl(integration, device, PLAY_FOUND, "Play", s.play, [s.title, s.by].filter(Boolean).join(" · ").slice(0, 100));
    if (!ok) { reload(true); return; }
    await after(ok);
    setTimeout(() => { reload(true).catch(() => {}); }, 2000);
  }

  // Broadlink: the remote's learned buttons, as they are saved now
  function withButtons(buttons: { key: string; name: string }[]): Device {
    return { ...device!, controls: buttons.map(b => ({ type: "button" as const, key: b.key, label: b.name })) };
  }

  async function commands(method: "POST" | "DELETE", name: string) {
    const res = await fetch(`/api/management/integrations/${integration.id}/commands`, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceId, name }),
    }).catch(() => null);
    const json = await res?.json().catch(() => null) as { buttons?: { key: string; name: string }[]; error?: string } | null;
    if (!res?.ok || !json?.buttons) { failed(json?.error ?? (method === "POST" ? "Couldn't learn the button" : "Couldn't remove the button")); return false; }
    setDevice(withButtons(json.buttons));
    return true;
  }

  async function learn() {
    setLearning(true);
    const ok = await commands("POST", learnName.trim());
    setLearning(false);
    if (ok) { toast.success(`Learned ${learnName.trim()}`); setLearnName(""); }
  }

  if (!loaded) return <RowsSkeleton rows={6} boxed />;
  if (!data) return <DevicesUnread onRetry={() => reload()} />;
  if (!device) {
    return (
      <EmptyState
        icon={SearchX}
        title={data.error ? "Couldn't read the device" : "Device not found"}
        description={data.error ?? `${integration.name} has no device with this id now.`}
        action={<Link href="/devices" className="text-sm text-brand hover:underline">Back to Devices</Link>}
      />
    );
  }

  // A camera's card is its live view and pan / tilt / zoom; its switches (lights, alerts…) are entities
  const camera = !!device.live;
  const player = device.media;
  // What turns it on and off; its other switches (settings) stand with the controls
  const power = powerSwitchesOf(device), vacuum = device.kind === "vacuum";
  const switches = camera || device.media || device.ac || vacuum ? [] : device.kind === "cover" || power.length ? power : switchesOf(device);
  const moves = device.controls.filter(c => c.type === "button" && /^(ptz|preset):/.test(c.key));
  // The controls card: switches, a cover's open / stop / close and position, a vacuum's start / pause / stop / dock, a light's brightness
  const mainButtons = vacuum ? firstButtons(device) : device.controls.filter(c => c.type === "button" && /:(open|stop|close)$/.test(c.key));
  const mainSliders = player || device.ac ? [] : device.controls.filter((c): c is Extract<DeviceControl, { type: "number" }> =>
    c.type === "number" && /(:position|:slat|:brightness|^percent_control(_\d)?)$/.test(c.key));
  const away = device.kind === "display" && device.online && !device.screen;   // its screen is only on its own API
  const main = away || switches.length > 0 || mainButtons.length > 0 || mainSliders.length > 0 || camera || !!player || !!device.ac;
  // A media player's controls are its player card
  const settings = settingsOf(device);
  const otherControls = device.controls.filter(c => c !== updateButton(device) && !settings.includes(c) && !switches.includes(c as never) && !mainButtons.includes(c) && !mainSliders.includes(c as never) && !moves.includes(c) && !(device.screen && SCREEN_KEYS.includes(c.key)) && !(player && isMediaKey(c.key)) && !(device.ac && onRemote(c)));
  const buttons = otherControls.filter(c => c.type === "button"), tiled = otherControls.filter(c => c.type !== "button");
  const sensors = device.readings.filter(r => r.group !== "diagnostic");
  const diagnostics = device.readings.filter(r => r.group === "diagnostic");
  const disabled = !device.online;

  const tileOf = (c: DeviceControl) => c.type === "switch" ? (
            <label key={c.key} className={cn(tile, "cursor-pointer")}>
              <span className={label}>{c.label}</span>
              <span className="mt-auto flex pt-1 items-center justify-between gap-2">
                <span className="font-semibold">{c.on ? "On" : "Off"}</span>
                <Switch checked={c.on} onCheckedChange={v => flip(c.key, v)} disabled={disabled} aria-label={c.label} />
              </span>
            </label>
          ) : c.type === "select" ? (
            <div key={c.key} className={cn(tile, "basis-40")}>
              <span className={label}>{c.label}</span>
              <Select value={c.value} onValueChange={v => choose(c, v)} disabled={disabled}>
                <SelectTrigger aria-label={c.label} className="mt-auto h-8 w-full bg-card"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{c.options.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          ) : c.type === "number" ? (
            <div key={c.key} className={cn(tile, "basis-52")}>
              <NumberControl control={c} disabled={disabled} onCommit={v => setNumber(c, v)} />
            </div>
          ) : null;

  const buttonsOf = (list: DeviceControl[]) => <RemoteButtons list={list} disabled={disabled} busyKey={busyKey} press={press} remove={edit && device.learn ? c => commands("DELETE", c.label) : undefined} />;
  const reports = !!device.report && (device.report.more.length > 0 || device.report.missed.length > 0);
  const activity = (
    <>
    {data!.events.length ? (
      <ol className="text-sm @4xl:columns-2 @4xl:gap-8">
        {data!.events.map(e => (
          <li key={e.id} className="flex break-inside-avoid flex-col border-b border-border py-2 last:border-b-0 @md:flex-row @md:items-baseline @md:gap-3">
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums @md:w-32 @md:text-sm">{formatRecent(e.at)}</span>
            <span className="min-w-0 flex-1">
              <span className="font-medium">{e.text}</span>
              {(e.userEmail || !device.weather && !/^(Went offline|Came back online)$/.test(e.text)) && <span className="text-muted-foreground"> · {e.userEmail ? /: | by /.test(e.userEmail) ? e.userEmail : `by ${e.userEmail} in Tiberius` : "outside Tiberius"}</span>}
            </span>
          </li>
        ))}
      </ol>
    ) : (
      <p className="text-sm text-muted-foreground">{device.weather ? "Nothing yet. Sunrise and sunset appear here as they happen." : "No changes recorded yet. Changes made here, and changes made outside Tiberius, appear here as they happen."}</p>
    )}
    {data!.total > PAGE_SIZES[0] && (
      <Pagination page={shown.page} pages={Math.max(1, Math.ceil(data!.total / shown.size))} pageSize={shown.size}
        onPage={page => showPage({ ...shown, page })} onPageSize={resize} />
    )}
    </>
  );
  const info = (
    <dl className="divide-y divide-border text-sm">
      <div className="flex items-center justify-between gap-4 py-1.5">
        <dt className="shrink-0 text-muted-foreground">Area</dt>
        <dd className="min-w-0 text-right"><AreaSelect integrationId={integration.id} deviceId={device.id} deviceName={device.name} /></dd>
      </div>
      {canHold(integration.provider, device) && <ShowAtOnce integrationId={integration.id} deviceId={device.id} ready={ready} edit={edit} />}
      {device.through && (
        <div className="flex items-baseline justify-between gap-4 py-2">
          <dt className="shrink-0 text-muted-foreground">Added to</dt>
          <dd className="min-w-0 text-right wrap-anywhere"><Link href={deviceHref(integration.number, device.through.id)} className="text-brand hover:underline">{device.through.name}</Link></dd>
        </div>
      )}
      {[...(device.model && !device.details.some(d => /^model$/i.test(d.label)) ? [{ label: "Model", value: device.model }] : []), ...device.details].map(d => (
        <div key={d.label} className="flex items-baseline justify-between gap-4 py-2">
          <dt className="shrink-0 text-muted-foreground">{d.label}</dt>
          <dd className="min-w-0 text-right wrap-anywhere">{d.value}</dd>
        </div>
      ))}
    </dl>
  );
  const mediaPanel = player && <MediaPanel media={player} run={media} disabled={disabled} speakers={device.speakers} connect={integration.provider === "spotify" ? `/api/management/integrations/${integration.id}/connect` : undefined}
    search={integration.provider === "spotify" && player.supports.length > 0 && <SongSearch url={`/api/management/integrations/${integration.id}/songs?`} onPick={playSong} />}
    manage={integration.provider === "spotify" && edit ? `/api/management/integrations/${integration.id}/players` : undefined} onChanged={() => reload(true)} />;
  const speaker = isSpeaker(device);

  const behind = (data!.behind.length > 0 || !!device.adds) && { key: "behind", wide: data!.behind.length > 6 ? 3 : 1, node: <Entities title="Devices added to it"><Behind list={data!.behind} none={device.adds} integration={integration.number} /></Entities> };

  const infrared = edit && !!device.infrared && { key: "infrared", node: <Entities title="Air conditioner protocol"><AirProtocol integrationId={integration.id} device={device} onChanged={() => reload(true)} /></Entities> };

  // In the order a phone shows them; a wider screen arranges them to fit (Pack)
  const cards: (PackCard | false)[] = [
    !!device.weather && { key: "forecast", node: <section className={card}><ForecastCard weather={device.weather} /></section> },
    main && { key: "main", wide: camera ? 3 : 1, hero: camera, node: (
      <section className={card} aria-label="Controls">
        {away && <p className="mb-3 text-sm text-muted-foreground">Its screen shows here when Tiberius reaches it on the local network. Device info says how it is connected now.</p>}
        {device.screen && (
          <ScreenView name={device.name} picture={`/api/management/integrations/${integration.id}/snapshot?device=${encodeURIComponent(device.id)}`}
            touch={`/api/management/integrations/${integration.id}/screen?device=${encodeURIComponent(device.id)}`} power={device.controls.filter(c => SCREEN_KEYS.includes(c.key))} onPower={press} buttons />
        )}
        {camera && !device.screen && <CameraView sharper={device.liveLarge} mp4={device.live === "mp4"} live={`/api/management/integrations/${integration.id}/live?device=${encodeURIComponent(device.id)}`} picture={`/api/management/integrations/${integration.id}/snapshot?device=${encodeURIComponent(device.id)}`} name={device.name} />}
        {mediaPanel}
        {device.ac && <AcRemote device={device} disabled={disabled} set={climate} press={press} busy={busyKey} />}
        {moves.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-2">
            {moves.map(c => (
              <Button key={c.key} size="sm" variant="outline" disabled={disabled || (!!busyKey && busyKey !== c.key)} loading={busyKey === c.key} onClick={() => press(c)}>{c.label}</Button>
            ))}
          </div>
        )}
        {switches.length > 0 && (
          <div className="flex flex-col gap-2">
            {switches.map(c => (
              <button
                key={c.key}
                type="button"
                role="switch"
                aria-checked={c.on}
                aria-label={c.label}
                disabled={disabled}
                onClick={() => flip(c.key, !c.on)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-60",
                  c.on ? "border-primary bg-primary text-primary-foreground" : "border-edge bg-muted/50 hover:bg-muted",
                )}
              >
                <span className={cn("flex h-11 w-11 shrink-0 items-center justify-center rounded-lg", c.on ? "bg-primary-foreground/20" : "bg-card")}>
                  <Power className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-lg font-semibold leading-tight">{switches.length > 1 ? `${c.label} · ` : ""}{c.on ? "On" : "Off"}</span>
                  <span className={cn("block text-xs", c.on ? "text-primary-foreground/80" : "text-muted-foreground")}>
                    {disabled ? "Offline" : `Tap to turn ${c.on ? "off" : "on"}`}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
        {mainButtons.length > 0 && (
          <div className={cn("grid gap-2", mainButtons.length % 2 ? "grid-cols-3" : "grid-cols-2", switches.length > 0 && "mt-3")}>
            {mainButtons.map(c => (
              <Button key={c.key} variant="outline" className="px-2 max-sm:h-auto max-sm:py-2" disabled={disabled || (!!busyKey && busyKey !== c.key)} loading={busyKey === c.key} onClick={() => press(c)}><Look c={c} kind={device.kind} /></Button>
            ))}
          </div>
        )}
        {mainSliders.map((c, n) => (
          <div key={c.key} className={cn((n > 0 || switches.length > 0 || mainButtons.length > 0) && "mt-3")}>
            <NumberControl control={c} disabled={disabled} onCommit={v => setNumber(c, v)} />
          </div>
        ))}
      </section>
    ) },
    !!device.ac && infrared,
    !!device.map && { key: "map", wide: 2, node: (
      <section className={card} aria-label="Map">
        <VacuumMap src={`/api/management/integrations/${integration.id}/map?device=${encodeURIComponent(device.id)}`} name={device.name} />
      </section>
    ) },
    !!device.adds && behind,   // what an infrared controller is for: before its own buttons
    (otherControls.length > 0 || !!device.learn) && { key: "controls", wide: tiled.length > 3 ? 3 : 1, node: (
      <Entities title="Controls">
        {tiled.length > 0 && (
          <div className={tiles}>
            {tiled.map(tileOf)}
          </div>
        )}
        {buttons.length > 0 && (
          <div className={cn(tiled.length > 0 && "mt-2")}>{buttonsOf(buttons)}</div>
        )}
        {edit && device.learn && (
          <form onSubmit={e => { e.preventDefault(); if (learnName.trim()) learn(); }} className={cn(otherControls.length > 0 && "mt-4 border-t pt-4")}>
            <div className="flex items-center gap-2">
              <Input aria-label="New button name" placeholder="New button, e.g. TV Power" maxLength={60} value={learnName} onChange={e => setLearnName(e.target.value)} className="min-w-0 flex-1" />
              <Button type="submit" disabled={!learnName.trim()} loading={learning}>Learn</Button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">Name the button, tap Learn, then press that button on the original remote, aimed at the Broadlink, within 25 seconds.</p>
          </form>
        )}
      </Entities>
    ) },
    !device.ac && infrared,   // a remote that may be one: after its buttons
    !device.adds && behind,
    settings.length > 0 && { key: "settings", wide: 3, node: <Folded title="Settings" count={settings.length}><Settings all={settings} tileOf={tileOf} /></Folded> },
    sensors.length > 0 && { key: "sensors", wide: sensors.length > 4 ? 3 : 1, node: <Entities title="Sensors"><Readings items={sensors} /></Entities> },
    diagnostics.length > 0 && { key: "diagnostic", wide: diagnostics.length > 4 ? 3 : 1, node: diagnostics.length > MANY ? <Folded title="Diagnostic" count={diagnostics.length}><div className="mt-2"><Readings items={diagnostics} /></div></Folded> : <Entities title="Diagnostic"><Readings items={diagnostics} /></Entities> },
    { key: "activity", wide: data!.events.length > 4 ? 3 : 1, node: <section className={cn(card, "@container")}><h2 className="mb-2 font-semibold">Activity</h2>{activity}</section> },
    reports && { key: "report", node: <Folded title="Everything else it reports"><Report report={device.report!} /></Folded> },
    { key: "info", node: <Entities title="Device info">{info}</Entities> },
  ];

  // The Integrations list opens this page directly, so what is on the integration's page is here too. With another device
  // added there is a choice again: on that page
  const only = summary.link?.total === 1, added = async () => router.push(`/integrations/${integration.number}`);
  return (
    <div className={cn(speaker && "lg:flex lg:min-h-full lg:flex-col")}>
      {/* One line: Back, name, state, what it is, Refresh (phones: the shell's back button is in the title bar; name and
          Refresh, then the state and details) */}
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button variant="outline" onClick={back} className="max-md:hidden"><ArrowLeft className="h-4 w-4 mr-1.5" />Back</Button>
        <h1 className={cn(pageTitle, "min-w-0 wrap-break-word max-sm:flex-1")}>{device.name}</h1>
        <span className="min-w-0 text-sm text-muted-foreground max-sm:order-last max-sm:w-full sm:flex-1 sm:basis-40">
          <span className={cn("mr-2 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 align-[0.0625rem] text-xs font-medium", device.online ? "bg-success/12 text-success" : "bg-destructive/12 text-destructive")}>
            {late ? <UpdatingDot className="h-1.5 w-1.5" /> : <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", device.online ? "bg-success" : "bg-destructive")} />}
            {device.online ? "Online" : "Offline"}
          </span>
          <span className="text-sm text-muted-foreground">
            {DEVICE_KINDS[device.kind]} · {may("integrations") ? <Link href={`/integrations/${integration.number}`} className="hover:text-foreground hover:underline">{summary.name}</Link> : summary.name} · read {formatRecent(data!.readAt)}{device.via || device.radio ? <> <ViaChip device={device} /></> : null}
          </span>
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {summary.provider === "matter" ? <>{only && <AddMatterDevice integration={summary} first={false} onAdded={added} />}<EditMatterDevice integration={summary} device={device} onSaved={() => reload()} /></>
            : summary.provider === "rtsp" || summary.provider === "esphome" ? <>{only && <AddAddressDevice provider={summary.provider} first={false} onAdded={added} />}<EditAddressDevice provider={summary.provider} integration={summary} device={device} onSaved={() => reload()} /></>
            : only && <IntegrationActions integration={summary} alone={alone} onSaved={saved} />}
          <Button variant="outline" onClick={refresh} loading={refreshing} aria-label="Refresh" title="Refresh" className={COMPACT.button}>
            <RefreshCw className={COMPACT.icon} /><span className={COMPACT.text}>Refresh</span>
          </Button>
        </div>
      </div>

      {speaker ? (
        <SpeakerView device={device} speaker={`${integration.id}:${device.id}`} url={`/api/management/integrations/${integration.id}/talk?device=${encodeURIComponent(device.id)}`}
          disabled={disabled} busyKey={busyKey} flip={flip} choose={choose} press={press} tileOf={tileOf} buttonsOf={buttonsOf} readings={items => <Readings items={items} />} player={mediaPanel}
          settings={{ count: settings.length, list: <Settings all={settings} tileOf={tileOf} /> }} activity={activity}
          info={<>{info}{reports && <section className="mt-5"><h2 className="font-semibold">Everything else it reports</h2><Report report={device.report!} /></section>}</>} />
      ) : <><FirmwareBar integrationId={integration.id} device={device} press={press} busyKey={busyKey} className="mb-3" /><Pack cards={cards.filter(c => c !== false)} /></>}
    </div>
  );
}

// A main button: its icon, where it has one, and its name; on a phone under it, where three stand side by side
function Look({ c, kind }: { c: DeviceControl; kind: Device["kind"] }) {
  const { Icon, word } = pressLook(kind, c);
  return <span className="flex items-center gap-1.5 max-sm:flex-col max-sm:gap-0.5">{Icon && <Icon className="h-4 w-4 shrink-0" />}{word}</span>;
}

// A card of the device's entities, under its name
function Entities({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className={card}>
      <h2 className="mb-2 font-semibold">{title}</h2>
      {children}
    </section>
  );
}

// The devices added to this one (an infrared controller's remotes, what is on a bridge): each has its own page
function Behind({ list, none, integration }: { list: BehindDevice[]; none?: string; integration: number }) {
  if (!list.length) return <p className="text-sm text-muted-foreground">{none}</p>;
  return (
    <ul className={tiles}>
      {list.map(d => {
        const Icon = kindIcon(d.kind);
        return (
          <li key={d.id} className="flex min-w-0 flex-[1_1_14rem]">
            <Link href={deviceHref(integration, d.id)} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg bg-muted/50 px-3 py-2 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40">
              <Icon aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium wrap-break-word">{d.name}</span>
                <span className="block text-xs text-muted-foreground wrap-break-word">{[d.model ?? DEVICE_KINDS[d.kind], !d.online && "Offline"].filter(Boolean).join(" · ")}</span>
              </span>
              <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// What is rarely looked at: closed until asked for
const MANY = 8;
function Folded({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <details className={cn(card, "group")}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-md font-semibold focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 [&::-webkit-details-marker]:hidden">
        <span>{title}{count !== undefined && <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">{count}</span>}</span>
        <ChevronDown aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      {children}
    </details>
  );
}

// Everything else the device says, as it came, and what couldn't be read or isn't used
function Report({ report: { more, missed } }: { report: DeviceReport }) {
  // Many things missing for the same reason are one line
  const reasons = [...new Set(missed.map(m => m.why))].map(why => [why, missed.filter(m => m.why === why)] as const);
  return (
    <>
      {more.length > 0 && (
        <dl className="mt-2 divide-y divide-border text-sm">
          {more.map((r, n) => (
            <div key={n} className="flex items-baseline justify-between gap-4 py-1.5">
              <dt className="max-w-1/2 shrink-0 text-muted-foreground wrap-anywhere">{r.label}</dt>
              <dd className="min-w-0 text-right wrap-anywhere">{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {reasons.map(([why, list]) => (
        <p key={why} className="mt-3 text-sm"><span className="font-medium">{why}: </span><span className="text-muted-foreground wrap-anywhere">{list.map(m => m.what).join(", ")}</span></p>
      ))}
    </>
  );
}

// The settings of a device that has many, with a search
function Settings({ all, tileOf }: { all: DeviceControl[]; tileOf: (c: DeviceControl) => React.ReactNode }) {
  const [find, setFind] = useState("");
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean), shown = all.filter(c => words.every(w => c.label.toLowerCase().includes(w)));
  return (
    <>
      <Input type="search" value={find} onChange={e => setFind(e.target.value)} placeholder="Search…" aria-label="Search the settings" className="my-3 sm:max-w-64" />
      {shown.length ? <div className={tiles}>{shown.map(tileOf)}</div> : <p className="text-sm text-muted-foreground">Nothing found.</p>}
    </>
  );
}

function Readings({ items }: { items: Device["readings"] }) {
  return (
    <div className={tiles}>
      {items.map(r => (
        <div key={r.key} className={tile}>
          <span className={label}>{r.label}</span>
          <span className="line-clamp-4 font-semibold leading-snug wrap-break-word" title={r.value}>{r.value}</span>
        </div>
      ))}
    </div>
  );
}
