"use client";

import { PlayerList } from "@/components/integrations/PlaysOn";
import { readPage } from "@/lib/page-memory";
import { optionLabel } from "@/lib/integrations/media";
import { createElement, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import * as Popover from "@radix-ui/react-popover";
import { ArrowLeft, Check, ChevronDown, History, Play, Plus, Save, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/empty-state";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Range } from "@/components/ui/range";
import { Switch } from "@/components/ui/switch";
import { ListTile } from "@/components/ui/inset-list";
import { AiChat, CHAT_AND_PAGE, CHAT_SIDE, ChatSheet, useAiChat } from "@/components/ai/AiChat";
import type { Said } from "@/lib/ai-chat/types";
import { DevicePicker } from "@/components/integrations/DevicePicker";
import { useDeviceGroups } from "@/lib/use-device-groups";
import { MoreMenu } from "@/components/ui/more-menu";
import { cardGrid, menuContent, pageWrapper } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";
import { PROVIDER_ICONS } from "@/lib/integrations/icons";
import { isNetworkClient, powerSwitchesOf, shownValue } from "@/lib/integrations/state";
import { DEVICE_KINDS, type AiChoice, type Device, type DeviceControl, type IntegrationDevices, type IntegrationSummary } from "@/lib/integrations/types";
import { SCENE_ICONS, sceneIcon } from "@/lib/automations/scene-icons";
import { settable, type Scene, type SceneAction } from "@/lib/automations/scene-types";
import { runSavedScene } from "./scene-run";
import { leaveAnyway, useUnsaved } from "@/lib/use-unsaved";

type Item = { integration: IntegrationSummary; device: Device };
type NumberDef = Extract<DeviceControl, { type: "number" }>;
const keyOf = (integrationId: number, deviceId: string) => `${integrationId}:${deviceId}`;
const failed = (msg: string) => toast.error(msg, { duration: 15000, closeButton: true });

// A control's value now, as a scene action
function actionOf(item: Item, c: DeviceControl): SceneAction {
  const base = { integrationId: item.integration.id, deviceId: item.device.id, deviceName: item.device.name, key: c.key, label: c.label };
  switch (c.type) {
    case "switch": return { ...base, value: c.on };
    case "select": { const v = c.value || c.options[0]?.value; return { ...base, value: v, valueLabel: optionLabel(c, v) }; }
    case "number": { const v = c.value ?? c.min; return { ...base, value: v, valueLabel: shownValue(c, v) }; }
    case "button": return base;
  }
}

// Automations → a scene: its name and icon, then one card per device with the controls the scene sets (each with the
// value to set; a button is pressed). Devices come from a searchable picker; "Use current states" copies what each
// device shows now. With an AI integration connected, the scene can be built by asking in the chat on the left.
function Editor({ scene, said, ais, dirty, setDirty }: ScenePageProps & { dirty: boolean; setDirty: (dirty: boolean) => void }) {
  const router = useRouter();
  const [title, setTitle] = useState(scene.name);   // as saved
  const [name, setName] = useState(scene.name);
  const [icon, setIcon] = useState(scene.icon);
  const [actions, setActions] = useState<SceneAction[]>(scene.actions);
  const { groups: read, unread } = useDeviceGroups(), groups = unread ? NONE : read;
  const [picking, setPicking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState<"save" | "run" | "delete" | null>(null);
  const edits = useRef(0);   // a change made while saving isn't saved yet
  const edited = () => { edits.current++; setDirty(true); };
  // Devices added with nothing ticked yet (a scene action exists only for what it sets)
  const [empty, setEmpty] = useState<string[]>([]);
  // Below lg the chat is a sheet
  const [wide, setWide] = useState(() => typeof window === "undefined" || matchMedia("(min-width: 64rem)").matches);
  const [chatOpen, setChatOpen] = useState(false);   // only its AI button opens it
  useEffect(() => {
    const media = matchMedia("(min-width: 64rem)");
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  // The AI's scene (or the one before it, on Undo) takes the page; saving it stays with the person
  const chat = useAiChat({
    place: "scene", url: `/api/automations/scenes/${scene.id}`, said, ais, now: () => ({ name, icon, actions }),
    onResult: s => { setName(s.name); setIcon(s.icon); setActions(s.actions); edited(); },
  });

  const items = useMemo(() => new Map((groups ?? []).flatMap(g => g.devices.map(d => [keyOf(g.integration.id, d.id), { integration: g.integration, device: d } as Item]))), [groups]);
  // The scene's devices, in the order they were added
  const inScene = [...new Set(actions.map(a => keyOf(a.integrationId, a.deviceId)))];

  const change = (next: SceneAction[]) => { setActions(next); edited(); };
  function addDevice(item: Item) {
    // Its on/off first (as it is now); the rest can be ticked
    const start = powerSwitchesOf(item.device).map(c => actionOf(item, c));
    if (start.length) change([...actions, ...start]);
    else setEmpty(e => [...e, keyOf(item.integration.id, item.device.id)]);
  }
  const devices = [...inScene, ...empty.filter(k => !inScene.includes(k))];

  function toggleControl(item: Item, c: DeviceControl, on: boolean) {
    const k = keyOf(item.integration.id, item.device.id);
    if (on) {
      // Kept in the device's own control order
      const order = settable(item.device).map(x => x.key);
      const mine = [...actions.filter(a => keyOf(a.integrationId, a.deviceId) === k), actionOf(item, c)].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
      const at = actions.findIndex(a => keyOf(a.integrationId, a.deviceId) === k);
      const rest = actions.filter(a => keyOf(a.integrationId, a.deviceId) !== k);
      change(at < 0 ? [...rest, ...mine] : [...rest.slice(0, at), ...mine, ...rest.slice(at)]);
      setEmpty(e => e.filter(x => x !== k));
    } else {
      const next = actions.filter(a => !(keyOf(a.integrationId, a.deviceId) === k && a.key === c.key));
      if (!next.some(a => keyOf(a.integrationId, a.deviceId) === k)) setEmpty(e => [...e, k]);
      change(next);
    }
  }
  const setValue = (k: string, key: string, value: boolean | string | number, valueLabel?: string) =>
    change(actions.map(a => keyOf(a.integrationId, a.deviceId) === k && a.key === key ? { ...a, value, valueLabel } : a));
  function removeDevice(k: string) {
    change(actions.filter(a => keyOf(a.integrationId, a.deviceId) !== k));
    setEmpty(e => e.filter(x => x !== k));
  }
  function useCurrent() {
    const kept = new Set<string>();   // offline or not found: their settings stay
    change(actions.map(a => {
      const item = items.get(keyOf(a.integrationId, a.deviceId));
      const c = item?.device.online ? item.device.controls.find(x => x.key === a.key) : undefined;
      if (!c) kept.add(item?.device.name ?? a.deviceName);
      return item && c ? actionOf(item, c) : a;
    }));
    if (kept.size) toast.warning(`Not read now, so left as they were: ${[...kept].join(", ")}`, { duration: 15000, closeButton: true });
    else toast.success("Set to what each device shows now");
  }

  async function save() {
    if (!name.trim()) { failed("Give the scene a name"); return false; }
    setBusy("save");
    const sent = edits.current;
    const res = await fetch(`/api/automations/scenes/${scene.id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, icon, actions }),
    }).catch(() => null);
    const json = await res?.json().catch(() => null) as { error?: string } | null;
    setBusy(null);
    if (!res?.ok) { failed(json?.error ?? "Couldn't save the scene"); return false; }
    if (edits.current === sent) setDirty(false);
    setTitle(name.trim());
    toast.success("Scene saved");
    return true;
  }
  async function run() {
    // Runs what is on screen: saved first
    if (dirty && !await save()) return;
    setBusy("run");
    await runSavedScene(scene.id, name.trim());
    setBusy(null);
  }
  async function remove() {
    setBusy("delete");
    const res = await fetch(`/api/automations/scenes/${scene.id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) await readPage("scenes");
    setBusy(null);
    if (!res?.ok) { failed("Couldn't delete the scene"); return; }
    toast.success(`Deleted ${title}`);
    router.push("/scenes");
    router.refresh();
  }

  const back = () => {
    if (dirty && !leaveAnyway()) return;
    if (window.history.length > 1) router.back(); else router.push("/scenes");
  };
  const iconBtn = "@max-3xl:h-9 @max-3xl:w-9 @max-3xl:px-0", words = "@max-3xl:hidden", lead = "h-4 w-4 @3xl:mr-1.5";   // by the header's own width: the chat takes some
  const count = devices.length;

  return (
    <div className={CHAT_AND_PAGE}>
      {wide && chatOpen && <AiChat chat={chat} className={CHAT_SIDE} />}
      <div className={pageWrapper}>
      {/* One line: Back, icon, name, then AI, Run, Save, and Delete behind More (narrow: the name has a line of its own) */}
      <div className="@container mb-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <div className="flex min-w-0 items-center gap-3 @max-xl:w-full">
          <Button variant="outline" onClick={back} className="max-md:hidden"><ArrowLeft className="h-4 w-4 mr-1.5" />Back</Button>
          <IconPick icon={icon} onPick={key => { setIcon(key); edited(); }} />
          <Input aria-label="Name" value={name} maxLength={100} placeholder="Scene name, e.g. Movie night" onChange={e => { setName(e.target.value); edited(); }}
            className="h-9 min-w-0 flex-1 border-transparent bg-transparent text-lg font-semibold shadow-none hover:border-edge focus-visible:border-edge md:w-80" />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {ais.length > 0 && <Button variant="outline" onClick={() => setChatOpen(o => !o)} aria-label="AI" aria-pressed={chatOpen} className={cn(iconBtn, chatOpen && "bg-accent")}><Sparkles className={cn(lead, "text-brand")} /><span className={words}>AI</span></Button>}
          <Button variant="outline" onClick={run} loading={busy === "run"} disabled={!actions.length || !!busy} className="max-md:h-9 max-md:px-3"><Play className="mr-1.5 h-4 w-4" />Run</Button>
          <Button onClick={save} loading={busy === "save"} disabled={!dirty || !!busy} className="max-md:h-9 max-md:px-3"><Save className="mr-1.5 h-4 w-4" />Save</Button>
          <MoreMenu of={title} items={[{ label: "Delete", icon: Trash2, onSelect: () => setRemoving(true), bad: true }]} />
        </div>
      </div>
      </div>

      <div className="mb-3 flex items-center gap-2">
        <h2 className="text-base font-semibold">Devices{count > 0 && <span className="ml-1.5 font-normal text-muted-foreground">{count}</span>}</h2>
        <div className="ml-auto flex items-center gap-2">
          {actions.length > 0 && <Button size="sm" variant="outline" onClick={useCurrent} disabled={!groups}><History className="mr-1.5 h-4 w-4" /><span className="max-sm:hidden">Use current states</span><span className="sm:hidden">Current</span></Button>}
          {count > 0 && <Button size="sm" onClick={() => setPicking(true)}><Plus className="h-4 w-4 mr-1.5" />Add Device</Button>}
        </div>
      </div>

      {(unread || groups?.some(g => g.error)) && (
        <p className="mb-3 text-sm text-destructive wrap-break-word">{unread ? "The devices couldn't be read. Open the page again to change what they do." : groups!.filter(g => g.error).map(g => `${g.integration.name}: ${g.error}`).join(" · ")}</p>
      )}

      {devices.length === 0 ? (
        <EmptyState icon={sceneIcon(icon)} title="No devices yet" description="Add the devices this scene sets, then pick what each one does." action={<Button onClick={() => setPicking(true)}><Plus className="h-4 w-4 mr-1.5" />Add Device</Button>} />
      ) : (
        <div className={cardGrid}>
          {devices.map(k => (
            <DeviceSettings
              key={k} k={k} item={items.get(k)} loading={!groups}
              actions={actions.filter(a => keyOf(a.integrationId, a.deviceId) === k)}
              onToggle={(c, on) => toggleControl(items.get(k)!, c, on)}
              onValue={(key, v, label) => setValue(k, key, v, label)}
              onRemove={() => removeDevice(k)}
            />
          ))}
        </div>
      )}

      <ChatSheet open={!wide && chatOpen} onOpenChange={setChatOpen} chat={chat} hint="Say what the scene should set" />
      {/* Every device with something to set, but network clients */}
      {picking && <DevicePicker
        title={`Devices in ${name.trim() || title}`} description="Press the devices this scene sets."
        items={groups && [...items.values()].filter(x => !isNetworkClient(x.device) && settable(x.device).length > 0)}
        chosen={new Set(devices)} summary={`${count} device${count === 1 ? "" : "s"} in this scene`}
        onFlip={(x, on) => on ? addDevice(x) : removeDevice(keyOf(x.integration.id, x.device.id))} onClose={() => setPicking(false)}
      ><Button onClick={() => setPicking(false)}>Done</Button></DevicePicker>}

      <Dialog open={removing} onOpenChange={setRemoving}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {title}?</DialogTitle>
            <DialogDescription>The scene is removed. Its devices aren&apos;t changed.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" onClick={() => setRemoving(false)}>Cancel</Button>
            <Button variant="destructive" onClick={remove} loading={busy === "delete"}>Delete Scene</Button>
          </div>
        </DialogContent>
      </Dialog>
      </div>
    </div>
  );
}

// The scene's icon, pressed to choose another
function IconPick({ icon, onPick }: { icon: string; onPick: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger aria-label="Icon" title="Choose an icon" className="flex h-9 shrink-0 items-center gap-1 rounded-lg bg-primary/10 px-2 text-brand outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40">{createElement(sceneIcon(icon), { className: "h-5 w-5" })}<ChevronDown aria-hidden className="h-3 w-3 opacity-60" /></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} collisionPadding={16} className={cn(menuContent, "grid grid-cols-6 gap-1 p-2")} role="radiogroup" aria-label="Icon">
          {Object.entries(SCENE_ICONS).map(([key, Icon]) => (
            <button key={key} type="button" role="radio" aria-checked={icon === key} aria-label={key} onClick={() => { onPick(key); setOpen(false); }}
              className={cn("flex h-10 w-10 items-center justify-center rounded-md transition-colors", icon === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground")}><Icon className="h-5 w-5" /></button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const NONE: IntegrationDevices[] = [];
interface ScenePageProps { scene: Scene; said: Said[]; ais: AiChoice[] }

// `version`: what is saved, as the page read it. Read again (Back, Forward, a pull down) with something newer saved, the
// editor starts again from that, except over changes that aren't saved yet
export function SceneEditor({ version, ...props }: ScenePageProps & { version: string }) {
  const [dirty, setDirty] = useState(false);
  const [read, setRead] = useState(version);
  const [shown, setShown] = useState({ version, props });
  if (version !== read) {
    setRead(version);
    if (!dirty) setShown({ version, props });
  }
  useUnsaved(dirty);
  return <Editor key={shown.version} {...shown.props} dirty={dirty} setDirty={setDirty} />;
}

// One device in the scene: every control it has, ticked when the scene sets it, with the value to set
function DeviceSettings({ k, item, loading, actions, onToggle, onValue, onRemove }: {
  k: string; item?: Item; loading: boolean; actions: SceneAction[];
  onToggle: (c: DeviceControl, on: boolean) => void;
  onValue: (key: string, value: boolean | string | number, label?: string) => void;
  onRemove: () => void;
}) {
  const name = item?.device.name ?? actions[0]?.deviceName ?? k;
  const Icon = item ? PROVIDER_ICONS[item.integration.provider] : Check;
  const controls = item ? settable(item.device) : [];
  return (
    <div className="ui-card flex min-w-0 flex-col rounded-xl border border-edge bg-card shadow-xs">
      <div className="flex items-center gap-2.5 border-b px-3 py-2.5">
        <ListTile icon={Icon} />
        <span className="min-w-0 flex-1">
          <span className="block wrap-break-word min-w-0 font-medium">{name}</span>
          <span className="block wrap-break-word min-w-0 text-xs text-muted-foreground">
            {item ? `${DEVICE_KINDS[item.device.kind]} · ${item.integration.name}${item.device.online ? "" : " · offline"}` : loading ? "Reading…" : "Not found now: its settings are kept"}
          </span>
        </span>
        <Button size="icon" variant="ghost" onClick={onRemove} aria-label={`Remove ${name}`} className="h-8 w-8 max-md:h-9 max-md:w-9"><X className="h-4 w-4" /></Button>
      </div>
      <div className="flex flex-col divide-y">
        {item ? controls.map(c => {
          const a = actions.find(x => x.key === c.key);
          return (
            <div key={c.key} className={cn("flex min-h-11 items-center gap-2.5 px-3 py-1.5", c.type === "select" && c.speakers && "flex-wrap")}>
              <input type="checkbox" checked={!!a} onChange={e => onToggle(c, e.target.checked)} aria-label={`Set ${c.label}`} className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--color-primary)]" />
              <span className={cn("min-w-0 flex-1 wrap-break-word text-sm", !a && "text-muted-foreground")}>{c.label}</span>
              {a && <ValueEditor control={c} action={a} onValue={onValue} />}
            </div>
          );
        }) : actions.map(a => (
          <div key={a.key} className="flex min-h-11 items-center justify-between gap-2 px-3 py-1.5 text-sm">
            <span className="wrap-break-word min-w-0">{a.label}</span>
            <span className="shrink-0 text-muted-foreground">{a.valueLabel ?? (typeof a.value === "boolean" ? (a.value ? "On" : "Off") : a.value ?? "Press")}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ValueEditor({ control: c, action: a, onValue }: { control: DeviceControl; action: SceneAction; onValue: (key: string, value: boolean | string | number, label?: string) => void }) {
  switch (c.type) {
    case "switch":
      return (
        <label className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          {a.value === true ? "On" : "Off"}
          <Switch checked={a.value === true} onCheckedChange={v => onValue(c.key, v)} aria-label={`${c.label}: on or off`} />
        </label>
      );
    case "button":
      return <span className="shrink-0 text-xs text-muted-foreground">Pressed</span>;
    case "select":
      if (c.speakers) return <div className="basis-full pl-6"><PlayerList of={c} value={String(a.value ?? "")} onChange={(v, l) => onValue(c.key, v, l)} /></div>;
      return (
        <Select value={String(a.value ?? "")} onValueChange={v => onValue(c.key, v, c.options.find(o => o.value === v)?.label)}>
          <SelectTrigger className="h-8 w-auto max-w-[55%] shrink-0" aria-label={c.label}><SelectValue /></SelectTrigger>
          <SelectContent>{c.options.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
        </Select>
      );
    case "number":
      return <NumberValue control={c} value={typeof a.value === "number" ? a.value : c.min} onChange={v => onValue(c.key, v, shownValue(c, v))} />;
  }
}

function NumberValue({ control: c, value, onChange }: { control: NumberDef; value: number; onChange: (v: number) => void }) {
  return (
    <span className="flex w-1/2 shrink-0 items-center gap-2">
      <Range min={c.min} max={c.max} step={c.step} value={value} onChange={e => onChange(Number(e.target.value))} aria-label={c.label} className="min-w-0 flex-1" />
      <span className="shrink-0 text-xs font-semibold tabular-nums">{shownValue(c, value)}</span>
    </span>
  );
}
