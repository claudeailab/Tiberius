"use client";

import { Activity, AlarmClock, BellOff, CircleArrowUp, CircleX, Gauge, Info, MessagesSquare, Settings, SlidersHorizontal } from "lucide-react";
import { useMay } from "@/components/AccessProvider";
import { SpeakerChat, useTalk } from "@/components/integrations/SpeakerChat";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { TabBody, TabCard } from "@/components/ui/tab-card";
import { grouped, mostUsed, shortLabel, updateOf } from "@/lib/integrations/speaker";
import { mediaKey } from "@/lib/integrations/media";
import { PATIENCES, patienceName, type Device, type DeviceControl } from "@/lib/integrations/types";
import { useWide } from "@/lib/use-narrow";
import { cn } from "@/lib/utils";

const row = "flex min-h-12 items-center justify-between gap-3 py-1.5";
const title = "mb-2 font-semibold";
const CHATS = "chats";   // a list can't have an empty value
const ICONS = [[/snooze/i, AlarmClock], [/alarm/i, BellOff], [/cancel/i, CircleX]] as const;
const iconOf = (label: string) => ICONS.find(([about]) => about.test(label))?.[1];

// Only its icon where the row is too narrow for every name; the open one keeps its name
function Label({ icon: Icon, text, count }: { icon: React.ElementType; text: string; count?: number }) {
  return (
    <span title={text} className="inline-flex items-center gap-1.5">
      <Icon aria-hidden className="h-4 w-4 shrink-0 max-md:h-5 max-md:w-5" />
      <span className="@max-3xl:in-data-[state=inactive]:sr-only">{text}</span>
      {!!count && <span className="font-normal tabular-nums text-muted-foreground @max-5xl:sr-only">{count}</span>}
    </span>
  );
}

// The page of a speaker that listens: what is used most always beside the tabs (a phone has it in them), and one thing at a
// time in the tabs, the chat first. Nothing it has is left out
export function SpeakerView({ device, speaker, url, disabled, busyKey, flip, choose, press, tileOf, buttonsOf, readings, player, settings, activity, info }: {
  device: Device; speaker: string; url: string; disabled: boolean; busyKey: string | null;
  flip: (key: string, on: boolean) => void; choose: (c: Extract<DeviceControl, { type: "select" }>, value: string) => void; press: (c: DeviceControl) => void;
  tileOf: (c: DeviceControl) => React.ReactNode; buttonsOf: (list: DeviceControl[]) => React.ReactNode; readings: (items: Device["readings"]) => React.ReactNode;
  player: React.ReactNode; settings: { count: number; list: React.ReactNode }; activity: React.ReactNode; info: React.ReactNode;
}) {
  const may = useMay(), wide = useWide(), talks = may("devices"), chat = useTalk(talks ? url : null, speaker), thinks = chat.talk?.thinks;
  const used = mostUsed(device), update = updateOf(device);
  const shown = new Set<DeviceControl>([...used.selects, ...used.toggles, ...used.buttons, ...(update ? [update.control] : [])]);
  const rest = grouped(device.controls.filter(c => !shown.has(c) && (!c.key.startsWith("media:") || c.key === mediaKey("volume")) && !(settings.count && c.key.startsWith("set:"))));
  const sensors = device.readings.filter(r => r.group !== "diagnostic"), diagnostics = device.readings.filter(r => r.group === "diagnostic");
  const voice = device.details.find(d => d.label === "Voice")?.value ?? "", wake = used.selects[0]?.options.find(o => o.value === used.selects[0].value)?.label;
  const card = "ui-card rounded-xl border border-edge bg-card p-4 shadow-xs";

  const toggle = (c: (typeof used.toggles)[number]) => (
    <label key={c.key} className={cn(row, "cursor-pointer")}>
      <span className="min-w-0 text-sm font-medium wrap-anywhere">{shortLabel(c.label)}{c.key === "talks" && <span className="block text-xs font-normal text-muted-foreground">Keeps listening after an answer</span>}</span>
      <Switch checked={c.on} onCheckedChange={v => flip(c.key, v)} disabled={disabled} aria-label={shortLabel(c.label)} />
    </label>
  );
  const pick = (label: string, hint: string | null, value: string, options: { value: string; label: string }[], shownAs: string | undefined, onChange: (v: string) => void, off: boolean) => (
    <div key={label} className={row}>
      <span className="min-w-0 text-sm font-medium">{label}{hint && <span className="block text-xs font-normal text-muted-foreground">{hint}</span>}</span>
      <Select value={value} onValueChange={onChange} disabled={off}>
        <SelectTrigger aria-label={label} className="w-auto min-w-28 max-w-[55%] shrink-0 gap-2"><SelectValue placeholder="Choose">{shownAs}</SelectValue></SelectTrigger>
        <SelectContent>{options.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );

  const most = (
    <section aria-label="Most used">
      <h2 className="font-semibold">Most used</h2>
      <div className="divide-y divide-border">
        {used.selects.map(c => pick(c.label, null, c.value, c.options, undefined, v => choose(c, v), disabled))}
        {/* "Anthropic · Opus 5.6" is only the model once chosen */}
        {thinks && may("devices:edit") && pick("Who thinks", "For all speakers and the microphone", thinks.value || CHATS, [{ value: CHATS, label: "The first account" }, ...thinks.ais], thinks.now.split(" · ").slice(1).join(" · ") || thinks.now, v => chat.choose({ answers: v === CHATS ? "" : v }), false)}
        {thinks && may("devices:edit") && pick("Listens for", "Without a word, in every conversation", `${thinks.patience}`, PATIENCES.map(p => ({ value: `${p}`, label: patienceName(p) })), undefined, v => chat.choose({ patience: Number(v) }), false)}
        {used.toggles.map(toggle)}
      </div>
      {used.buttons.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {used.buttons.map(c => { const Icon = iconOf(c.label); return <Button key={c.key} size="sm" variant="outline" className="flex-auto" disabled={disabled || (!!busyKey && busyKey !== c.key)} loading={busyKey === c.key} onClick={() => press(c)}>{Icon && <Icon className="mr-1.5 h-4 w-4" />}{shortLabel(c.label)}</Button>; })}
        </div>
      )}
    </section>
  );
  const news = update && (
    <section aria-label="Update" className="flex items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3">
      <CircleArrowUp aria-hidden className="h-5 w-5 shrink-0 text-warning" />
      <span className="min-w-0 flex-1 text-sm font-medium">Update available{update.version && <span className="block text-xs font-normal text-muted-foreground">{update.version}</span>}</span>
      <Button size="sm" disabled={disabled} loading={busyKey === update.control.key} onClick={() => press(update.control)}>Update</Button>
    </section>
  );

  // Which of its things are few and which are many differs by speaker: a tab with nothing in it isn't there
  const tabs = [
    talks && { value: "chat", label: <Label icon={MessagesSquare} text="Chat" />, className: "relative lg:min-h-96 lg:flex-1", content: (
      <>
        {!wide && <div className="flex flex-col gap-3 border-b px-4 py-3">{player}<div className="flex flex-wrap gap-2 empty:hidden">{used.toggles.filter(c => !/alarm/i.test(c.label)).map(c => tileOf({ ...c, label: shortLabel(c.label) }))}</div></div>}
        <SpeakerChat chat={chat} inline={!wide} name={device.name} problem={voice && !voice.startsWith("Ready") ? voice : undefined} hint={`Nothing was said yet.${wake ? ` Say “${wake}”, or type below.` : ""}`} className="max-lg:h-[max(24rem,60dvh)] lg:absolute lg:inset-0" />
      </>
    ) },
    (rest.length > 0 || !wide) && { value: "controls", label: <Label icon={SlidersHorizontal} text="Controls" count={rest.reduce((n, g) => n + g.controls.length, 0)} />, content: (
      <TabBody className="flex flex-col gap-5 pt-4">
        {!wide && <>{!talks && player}{news}{most}</>}
        {rest.length > 0 && (
          <div className="gap-8 @4xl:columns-2">
            {rest.map(g => {
              const tiled = g.controls.filter(c => c.type !== "button"), buttons = g.controls.filter(c => c.type === "button");
              return (
                <section key={g.title} className="mb-5 break-inside-avoid">
                  <h2 className={title}>{g.title}</h2>
                  {tiled.length > 0 && <div className="flex flex-wrap gap-2">{tiled.map(tileOf)}</div>}
                  {buttons.length > 0 && <div className={cn(tiled.length > 0 && "mt-2")}>{buttonsOf(buttons)}</div>}
                </section>
              );
            })}
          </div>
        )}
      </TabBody>
    ) },
    device.readings.length > 0 && { value: "sensors", label: <Label icon={Gauge} text="Sensors" count={device.readings.length} />, content: (
      <TabBody className="flex flex-col gap-5 pt-4">
        {sensors.length > 0 && <section>{diagnostics.length > 0 && <h2 className={title}>Now</h2>}{readings(sensors)}</section>}
        {diagnostics.length > 0 && <section><h2 className={title}>Diagnostic</h2>{readings(diagnostics)}</section>}
      </TabBody>
    ) },
    { value: "activity", label: <Label icon={Activity} text="Activity" />, content: <TabBody className="@container pt-3">{activity}</TabBody> },
    settings.count > 0 && { value: "settings", label: <Label icon={Settings} text="Settings" count={settings.count} />, content: <TabBody>{settings.list}</TabBody> },
    { value: "info", label: <Label icon={Info} text="Device info" />, content: <TabBody className="pt-3">{info}</TabBody> },
  ].filter(t => t !== false);

  return (
    <div className="grid gap-3 lg:flex-1 lg:grid-cols-[20rem_minmax(0,1fr)]">
      {wide && <div className="flex flex-col gap-3 self-start lg:sticky lg:top-0">{player && <section className={card} aria-label="Player">{player}</section>}<div className={card}>{most}</div>{news}</div>}
      <div className="@container flex min-w-0 flex-col">
        <TabCard tabs={tabs} tab={new URLSearchParams(window.location.search).get("tab") ?? undefined} className="lg:flex lg:flex-1 lg:flex-col" />
      </div>
    </div>
  );
}
