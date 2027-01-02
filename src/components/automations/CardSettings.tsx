"use client";

import { PlayerList } from "@/components/integrations/PlaysOn";
import { useEffect, useState } from "react";
import { Copy, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import { CARD_TYPES, MAX_CASES, WEEK, isSum, numberOf, valueText, type CardType, type Catalog, type DeviceValue, type Other, type TextValue } from "@/lib/automations/flow-types";
import type { DeviceGroup } from "@/lib/automations/device-groups";
import { DevicePick } from "@/components/automations/DevicePick";
import { GroupAlso, GroupCheck, alsoOf, GroupInput, groupValue } from "@/components/automations/GroupInput";
import { SmsCount, SmsTo } from "@/components/integrations/SmsTo";
import { WebRequestInput } from "@/components/automations/WebRequestInput";
import { SMS_LONGEST } from "@/lib/integrations/sms-types";
import { PickMenu } from "@/components/automations/PickMenu";
import { BACK, CalendarInput, ClockInput, EmailTo, Field, HookAddress, NumberInput, OnlyFound, OptionalWait, SendTo, SetHow, Several, SunOffset, TextWithValues, TryIt, ValueFrom, ValueInput, VariablePick, WaitInput, WhichAi, variableValue, type Params } from "@/components/automations/card-inputs";
import { AI_NEEDED, CARD_ICONS, KIND_STYLE, WAIT_FOR, canSet } from "@/components/automations/flow-ui";

type Case = { id: string; op: string; value: string };

// Cards without settings of their own: what they do
const NOTES: Partial<Record<CardType, string>> = {
  manual: "Not needed to start a flow by Test, voice, a Stream Deck or another flow. With it, those begin here and not at the other When cards.",
  starts: "Starts the flow about 15 seconds after Tiberius itself has started, when its integrations have connected.",
  join: "Join several cards to this one: the flow goes on from here once, when all that leads here is done. What an And card didn't choose isn't waited for.",
};

// One card's settings: in the side panel (wide screens) or a sheet (phones)
export function CardSettings({ type, params, catalog, flowId, flowName, onGroup, onChange, onDuplicate, onDelete }: {
  type: CardType; params: Params; catalog: Catalog | null; flowId: number; flowName: string;
  onGroup: (g: DeviceGroup) => void; onChange: (p: Params) => void; onDuplicate: () => void; onDelete: () => void;
}) {
  const set = (patch: Params) => onChange({ ...params, ...patch });
  const info = CARD_TYPES[type];
  const Icon = CARD_ICONS[type];
  const devices = catalog?.devices ?? [];
  const device = devices.find(d => d.ref === params.device);
  const value = device?.values.find(v => v.key === params.key);
  const waits = type === "wait_until" ? params.what : undefined, chooses = type === "choose";
  const [byVariable, setByVariable] = useState(!!params.name);   // "Choose by value": of a variable, not a device
  const isDevice = type === "device_changes" || type === "device_is" || type === "device_set" || waits === "device" || (chooses && !byVariable);
  const isVariable = type === "variable_changes" || type === "variable_is" || waits === "variable" || (chooses && byVariable);
  const isGroup = type === "group_changes" || type === "group_is" || waits === "group";
  const compared = isGroup ? groupValue(catalog, params) : isVariable ? variableValue(catalog, params.name) : value;   // what "is", "above"… is about
  const happens = type === "device_changes" || type === "variable_changes";
  const valueChoices = (device?.values ?? []).filter(v => type === "device_set" ? canSet(v) : v.kind !== "button");

  // What the device was seen to say, for the values that are words
  const [said, setSaid] = useState<{ device: string; words: Record<string, string[]> } | null>(null);
  const asks = isDevice && type !== "device_set" ? device?.ref : undefined;
  useEffect(() => {
    if (!asks) return;
    let gone = false;
    fetch(`/api/automations/flows/words?device=${encodeURIComponent(asks)}`).then(r => r.ok ? r.json() : null).catch(() => null)
      .then((words: Record<string, string[]> | null) => { if (!gone && words) setSaid({ device: asks, words }); });
    return () => { gone = true; };
  }, [asks]);

  // One of two is chosen at once; of a longer list the person chooses
  const firstWanted = (v?: DeviceValue) => v?.kind === "switch" ? "on" : v?.kind === "online" ? "offline" : v?.kind === "text" && (v.options?.length ?? 0) > 2 ? "" : v?.options?.[0]?.value ?? "";

  // A device comes with what it is mostly about: its power, a vacuum's state, a door
  const pickDevice = (ref: string) => {
    const values = devices.find(d => d.ref === ref)?.values.filter(v => type === "device_set" ? canSet(v) : v.kind !== "button") ?? [];
    const v = values.find(x => x.main) ?? (values.length === 1 ? values[0] : undefined);
    onChange({ ...params, device: ref, key: undefined, value: undefined, other: undefined, by: undefined, back: undefined, been: undefined, ...(chooses ? { cases: [] } : {}), ...(v ? withValue(v) : {}) });
  };

  // The value list's choice resets what depends on it
  const pickValue = (key: string) => { const v = device?.values.find(x => x.key === key); if (v) set({ other: undefined, by: undefined, back: undefined, been: undefined, ...withValue(v) }); };
  function withValue(v: DeviceValue): Params {
    const { key } = v;
    if (type === "device_set") return { key, value: v?.kind === "switch" ? true : v?.kind === "option" ? v.options?.[0]?.value : v?.kind === "number" ? v.value ?? v.min : undefined };
    if (chooses) return { key, cases: casesOf(v) };
    return { key, op: type === "device_changes" ? (v?.kind === "number" ? "above" : "becomes") : v?.kind === "number" ? "above" : "is", value: firstWanted(v) };
  }

  // Each of a few states has its way at once; for a number or a longer list the first is chosen
  const casesOf = (v: DeviceValue): Case[] => {
    const words = v.kind === "switch" ? ["on", "off"] : v.kind === "online" ? ["online", "offline"] : (v.options ?? []).map(o => o.value);
    return v.kind === "number" ? [{ id: "a", op: "above", value: "" }] : (words.length && words.length <= 5 && !v.speakers ? words : [""]).map((w, i) => ({ id: "abcde"[i], op: "is", value: w }));
  };
  const cases = (params.cases as Case[] | undefined) ?? [];
  const setCase = (id: string, patch: Partial<Case>) => set({ cases: cases.map(c => c.id === id ? { ...c, ...patch } : c) });

  const ops = happens
    ? [{ value: "becomes", label: "Becomes" }, { value: "changes", label: "Changes" }, ...(isVariable || value?.kind === "number" ? [{ value: "above", label: "Goes above" }, { value: "below", label: "Goes below" }] : [])]
    : isSum(params.match) ? [{ value: "above", label: "Above" }, { value: "below", label: "Below" }]
    : [...(type === "group_changes" && params.match === "any" ? [{ value: "changes", label: "Changes" }] : []), { value: "is", label: "Is" }, { value: "is_not", label: "Is not" }, ...(isVariable || compared?.kind === "number" ? [{ value: "above", label: "Above" }, { value: "below", label: "Below" }] : [])];

  // On or off, online or offline: "is" says it all
  const plain = !happens && type !== "group_changes" && params.op === "is" && !params.other && (compared?.kind === "switch" || compared?.kind === "online");

  const words = said && said.device === params.device ? said.words : {};
  const [span, setSpan] = useState(params.seconds === 3600 ? "3600" : params.seconds === 0 ? "0" : "other");
  const text = (field: string, label: string, hint?: React.ReactNode, placeholder?: string, max = 200) => <Field label={label} hint={hint}><Input aria-label={label} value={String(params[field] ?? "")} maxLength={max} placeholder={placeholder} onChange={e => set({ [field]: e.target.value })} /></Field>;
  const noAi = catalog && !catalog.ais.length ? <span className="text-destructive">{AI_NEEDED}</span> : undefined;
  const withValues = (field: "message" | "payload" | "url" | "body" | "value") => ({
    value: String(params[field] ?? ""), values: (params.values as TextValue[] | undefined) ?? [], catalog,
    texts: ["title", "subject", "message", "payload", "url", "body", "value"].filter(f => f !== field).map(f => String(params[f] ?? "")),
    onChange: (text: string, values?: TextValue[]) => set({ [field]: text, ...(values ? { values } : {}) }),
  });

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex items-center gap-2.5">
        <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-md", KIND_STYLE[info.kind].badge)}><Icon className="h-4 w-4" /></span>
        <span className="min-w-0">
          <span className="block text-xs font-medium uppercase tracking-wide text-muted-foreground">{KIND_STYLE[info.kind].title}</span>
          <span className="block truncate font-semibold">{info.label}</span>
        </span>
      </div>

      {type === "wait_until" && (
        <Field label="Until"><PickMenu label="Until" value={params.what as keyof typeof WAIT_FOR} placeholder="Choose" onChange={what => onChange({ ...WAIT_FOR[what], again: params.again, limit: params.limit })}
          items={[{ value: "device", label: "A device is…" }, { value: "group", label: "A group is…" }, { value: "variable", label: "A variable is…" }, { value: "time", label: "It is a time" }, { value: "sun", label: "Sunrise or sunset" }, { value: "person", label: "Someone is there, or nobody" }]} /></Field>
      )}
      {chooses && <Field label="By"><Segmented value={byVariable ? "variable" : "device"} options={[{ value: "device", label: "A device" }, { value: "variable", label: "A variable" }]} onChange={x => { setByVariable(x === "variable"); onChange({ cases: x === "variable" ? [{ id: "a", op: "is", value: "on" }] : [] }); }} /></Field>}

      {isDevice && (
        <>
          <Field label="Device"><DevicePick devices={devices} value={params.device} onChange={pickDevice} filter={type === "device_set" ? d => d.values.some(canSet) : undefined} /></Field>
          {device && (
            <Field label={type === "device_set" ? "Control" : "What"}>
              <PickMenu label="What" value={params.key as string | undefined} placeholder="Choose" onChange={pickValue}
                items={valueChoices.map(v => ({ value: v.key, label: v.label, note: v.kind === "button" ? "button" : v.value !== null && v.kind !== "switch" && v.kind !== "online" ? `now ${valueText(v, v.value)}` : undefined }))} />
            </Field>
          )}
          {value && type === "device_set" && value.kind === "switch" && (
            <Field label="Turn" hint={params.back ? BACK : undefined}><Segmented value={params.back ? "back" : params.value === "toggle" ? "toggle" : params.value ? "on" : "off"} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }, { value: "toggle", label: "Toggle" }, { value: "back", label: "As before" }]} onChange={x => set(x === "back" ? { back: true, value: undefined } : { back: undefined, value: x === "toggle" ? "toggle" : x === "on" })} /></Field>
          )}
          {value && type === "device_set" && value.kind === "option" && <Field label="How" hint={params.back ? BACK : undefined}><Segmented value={params.back ? "back" : "to"} options={[{ value: "to", label: "Set to" }, { value: "back", label: "As before" }]} onChange={x => set(x === "back" ? { back: true, value: undefined } : { back: undefined, value: value.options?.[0]?.value })} /></Field>}
          {value && type === "device_set" && value.kind === "option" && !params.back && (
            <Field label={value.speakers ? value.label : "Option"}>{value.speakers ? <PlayerList of={{ options: value.options ?? [], speakers: value.speakers }} value={String(params.value ?? "")} onChange={x => set({ value: x })} /> : <PickMenu label="Option" value={params.value as string | undefined} items={value.options ?? []} onChange={x => set({ value: x })} placeholder="Choose" />}</Field>
          )}
          {value && type === "device_set" && value.kind === "number" && (
            <SetHow key={`${params.device} ${params.key}`} params={params} set={set} unit={value.unit} back><ValueFrom catalog={catalog} other={params.other as Other | undefined} number onChange={other => set({ other })}><Field label="Value" hint={value.min !== undefined ? `From ${value.min} to ${value.max}${value.unit ? ` ${value.unit}` : ""}` : undefined}>
              <span className="flex items-center gap-2">
                <NumberInput key={`${params.device} ${params.key}`} label="Value" min={value.min} max={value.max} value={params.value as number | undefined} onChange={n => set({ value: n })} />
                {value.unit && <span className="shrink-0 text-sm text-muted-foreground">{value.unit}</span>}
              </span>
            </Field></ValueFrom></SetHow>
          )}
        </>
      )}
      {isGroup && <GroupCheck catalog={catalog} params={params} starts={type === "group_changes"} onGroup={onGroup} set={set} first={firstWanted} />}
      {(isVariable || type === "variable_set") && (
        <Field label="Variable" hint={type === "variable_set" ? "A value your flows keep, also over a restart. Give it a name to make one." : "“Set a variable” gives it its value. Never set, it is off, and 0."}>
          <VariablePick catalog={catalog} value={params.name} onChange={name => set({ name })} />
        </Field>
      )}
      {compared && (isDevice || isVariable || isGroup) && type !== "device_set" && !chooses && (
        <>
          {!plain && <Field label="Condition"><PickMenu label="Condition" value={params.op as string} items={ops} onChange={op => set({ op, by: undefined, ...(op === "changes" ? { stays: undefined } : !params.value ? { value: firstWanted(compared) } : {}) })} placeholder="Choose" /></Field>}
          {params.op !== "changes" && (() => {
            const field = <Field label={plain ? "Is" : "Value"}><ValueInput key={`${params.device} ${params.key} ${params.group} ${params.of} ${said?.device}`} v={compared} op={String(params.op)} value={params.value} said={words} onChange={x => set({ value: x })} /></Field>;
            return happens || type === "group_changes" || (params.lights !== undefined && !params.other) ? field : <ValueFrom catalog={catalog} other={params.other as Other | undefined} number={compared.kind === "number" || params.op === "above" || params.op === "below"} onChange={other => set({ other })}>{field}</ValueFrom>;
          })()}
          {type === "device_changes" && params.op === "changes" && value?.kind === "number" && (
            <Field label={`By at least${value.unit ? ` (${value.unit})` : ""}`} hint="Leave empty for any change."><NumberInput label="By at least" optional min={0.000001} value={params.by as number | undefined} onChange={by => set({ by })} /></Field>
          )}
          {isGroup && <GroupAlso catalog={catalog} params={params} starts={type === "group_changes"} set={set} first={firstWanted} />}
          {((type === "device_changes" && params.op !== "changes") || (type === "group_changes" && params.op !== "changes" && !alsoOf(catalog, params).some(a => a.op === "changes")) || type === "wait_until") && <Field label="And stays so"><OptionalWait key={String(params.op === "changes")} label="Stays so for" off="Even briefly" on="For a while" first={300} seconds={params.stays as number | undefined} onChange={stays => set({ stays })} /></Field>}
          {(type === "device_is" || type === "group_is") && compared.kept && (!isGroup || alsoOf(catalog, params).every(a => a.v?.kept)) && !isSum(params.match) && <Field label="Since when" hint={params.been ? "By what the device's history says." : undefined}><OptionalWait key={`${params.device} ${params.key} ${params.group} ${params.of}`} label="For at least" off="Just now is fine" on="For at least" first={600} max={7_776_000} seconds={params.been as number | undefined} onChange={been => set({ been })} /></Field>}
        </>
      )}
      {compared && chooses && !!(params.name || params.key) && (
        <>
          {cases.map((c, i) => (
            <div key={c.id} className="flex flex-col gap-2 rounded-lg border border-edge p-3">
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1"><PickMenu label={`Case ${i + 1}`} value={c.op} items={ops} onChange={op => setCase(c.id, { op })} placeholder="Choose" /></span>
                {cases.length > 1 && <Button variant="ghost" size="icon" aria-label={`Remove case ${i + 1}`} title="Remove" onClick={() => set({ cases: cases.filter(x => x.id !== c.id) })}><X className="h-4 w-4 text-muted-foreground" /></Button>}
              </span>
              <ValueInput key={`${params.device} ${params.key} ${said?.device}`} v={compared} op={c.op} value={c.value} said={words} onChange={x => setCase(c.id, { value: x })} />
            </div>
          ))}
          {cases.length < MAX_CASES && <Button variant="outline" className="self-start" onClick={() => set({ cases: [...cases, { id: "abcdefghi".split("").find(x => !cases.some(c => c.id === x))!, op: compared.kind === "number" ? "above" : "is", value: compared.kind === "switch" ? "on" : compared.kind === "online" ? "online" : "" }] })}><Plus className="h-4 w-4 mr-1.5" />Add a Case</Button>}
          <p className="text-xs text-muted-foreground">Each case has its output on the card. The first that is so, from the top, is taken; none: Otherwise.</p>
        </>
      )}

      {type === "time" && (
        <>
          <Field label="Time"><ClockInput label="Time" value={Number(params.at ?? 0)} onChange={at => set({ at })} /></Field>
          <CalendarInput value={params} onChange={c => set({ ...c })} />
        </>
      )}
      {type === "interval" && (
        <Field label="Every" hint="Minutes, counted from midnight (every 15: at :00, :15, :30, :45).">
          <NumberInput label="Minutes" whole min={1} max={1440} value={params.minutes as number | undefined} onChange={minutes => set({ minutes })} />
        </Field>
      )}
      {waits === "time" && <Field label="Time" hint="The next time the clock shows this time."><ClockInput label="Time" value={Number(params.at ?? 0)} onChange={at => set({ at })} /></Field>}
      {(type === "sun" || waits === "sun") && (
        <>
          <Field label="When"><Segmented value={(params.event as string) ?? "sunset"} options={[{ value: "sunrise", label: "Sunrise" }, { value: "sunset", label: "Sunset" }]} onChange={event => set({ event })} /></Field>
          <Field label="Minutes" hint={catalog && !catalog.home ? <span className="text-destructive">Set Home in Location → Zones: the sun&apos;s times are Home&apos;s.</span> : "0: exactly then."}>
            <SunOffset value={Number(params.offset ?? 0)} onChange={offset => set({ offset })} />
          </Field>
        </>
      )}
      {(type === "person_moves" || type === "person_is" || waits === "person") && (
        <>
          <Field label="Who">
            <PickMenu label="Who" value={params.person as number | undefined} items={[{ value: 0, label: "Anyone", first: true }, ...(catalog?.people ?? []).map(x => ({ value: x.id, label: x.name }))]} onChange={person => set({ person })} placeholder="Choose" />
          </Field>
          <Field label="Zone" hint={catalog && !catalog.zones.length ? "No zones yet: add them in Location → Zones." : "Those who use Tiberius on their phone: Location → People."}>
            <PickMenu label="Zone" value={params.zone as number | undefined} items={(catalog?.zones ?? []).map(z => ({ value: z.id, label: z.name }))} onChange={zone => set({ zone })} placeholder="Choose a zone" />
          </Field>
          {type === "person_moves"
            ? <Field label="When"><Segmented value={(params.event as string) ?? "arrives"} options={[{ value: "arrives", label: "Arrives" }, { value: "leaves", label: "Leaves" }]} onChange={event => set({ event })} /></Field>
            : <Field label="Is"><Segmented value={(params.is as string) ?? "in"} options={params.person ? [{ value: "in", label: "There" }, { value: "out", label: "Not there" }] : [{ value: "in", label: "Anyone there" }, { value: "out", label: "Nobody there" }]} onChange={is => set({ is })} /></Field>}
          {waits === "person" && <Field label="And stays so"><OptionalWait label="Stays so for" off="Even briefly" on="For a while" first={300} seconds={params.stays as number | undefined} onChange={stays => set({ stays })} /></Field>}
        </>
      )}
      {(type === "mqtt_message" || type === "mqtt_send") && (
        <>
          {catalog && catalog.brokers.length !== 1 && (
            <Field label="Broker" hint={catalog.brokers.length ? undefined : "No broker yet: add MQTT in Integrations."}>
              <PickMenu label="Broker" value={params.broker as number | undefined} items={catalog.brokers.map(b => ({ value: b.id, label: b.name }))} onChange={broker => set({ broker })} placeholder="Choose a broker" />
            </Field>
          )}
          <Field label="Topic" hint={type === "mqtt_message" ? "+ stands for any one part, # at the end for all that follow." : undefined}>
            <Input aria-label="Topic" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={String(params.topic ?? "")} maxLength={500} placeholder="home/door" onChange={e => set({ topic: e.target.value, ...(!params.broker && catalog?.brokers.length === 1 ? { broker: catalog.brokers[0].id } : {}) })} />
          </Field>
          {type === "mqtt_send" ? <TextWithValues label="Message" rows={2} maxLength={5000} {...withValues("payload")} /> : (
            <Field label="Message" hint="Leave empty for any message.">
              <Textarea aria-label="Message" rows={2} autoCapitalize="off" spellCheck={false} value={String(params.payload ?? "")} maxLength={1000} onChange={e => set({ payload: e.target.value })} />
            </Field>
          )}
          {type === "mqtt_send" && <Field label="Keep it on the broker" hint="Devices that connect later get it too."><Segmented value={params.retain ? "yes" : "no"} options={[{ value: "no", label: "No" }, { value: "yes", label: "Yes" }]} onChange={x => set({ retain: x === "yes" })} /></Field>}
        </>
      )}
      {NOTES[type] && <p className="text-sm text-muted-foreground">{NOTES[type]}</p>}
      {type === "webhook" && <HookAddress value={String(params.key ?? "")} onChange={key => set({ key })} />}
      {type === "limit" && (
        <>
          <Field label="At most (times)"><NumberInput label="Times" whole min={1} max={100} value={params.times as number | undefined} onChange={times => set({ times })} /></Field>
          <Field label="In" hint={params.seconds === 0 ? "From midnight to midnight." : "Counted back from now, also over a restart."}>
            <Segmented value={span} options={[{ value: "3600", label: "An hour" }, { value: "0", label: "A day" }, { value: "other", label: "Another time" }]} onChange={x => { setSpan(x); set({ seconds: x === "other" ? 600 : Number(x) }); }} />
            {span === "other" && <WaitInput label="In" max={WEEK} seconds={Number(params.seconds) || 600} onChange={seconds => set({ seconds })} />}
          </Field>
        </>
      )}
      {type === "time_between" && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="From"><ClockInput label="From" value={Number(params.from ?? 0)} onChange={from => set({ from })} /></Field>
          <Field label="To"><ClockInput label="To" value={Number(params.to ?? 0)} onChange={to => set({ to })} /></Field>
        </div>
      )}
      {type === "days" && <CalendarInput value={params} onChange={c => set({ ...c })} />}
      {type === "answer_is" && (
        <>
          {text("take", "What of it", "Leave empty for the whole answer. From a JSON answer you can take one value, such as main.temp or days[0].rain.", "main.temp")}
          <Field label="Condition"><PickMenu label="Condition" value={params.op as string} items={[{ value: "is", label: "Is" }, { value: "is_not", label: "Is not" }, { value: "contains", label: "Contains" }, { value: "above", label: "Above" }, { value: "below", label: "Below" }]} onChange={op => set({ op })} placeholder="Choose" /></Field>
          {text("value", "Value", "The answer is what the web request, message or AI before this card brought.")}
        </>
      )}
      {type === "chance" && <Field label="Yes, times in a hundred"><NumberInput label="Yes, times in a hundred" whole min={1} max={99} value={params.percent as number | undefined} onChange={percent => set({ percent })} /></Field>}
      {type === "ai_is" && (
        <>
          <Field label="Question" hint={noAi ?? "A question with yes or no as its answer. It knows every device's state and history, and the internet. Cards after it have its reason as {The answer}."}>
            <Textarea aria-label="Question" rows={3} value={String(params.question ?? "")} maxLength={2000} placeholder="Is there a parcel at the door?" onChange={e => set({ question: e.target.value })} />
          </Field>
          {devices.some(d => d.kind === "camera") && <Field label="Show it what these see" hint="Up to four."><Several most={4} items={devices.filter(d => d.kind === "camera").map(d => ({ id: d.ref, name: d.name }))} value={(params.see as string[] | undefined) ?? []} onChange={see => set({ see: see.length ? see : undefined })} /></Field>}
          <WhichAi catalog={catalog} label="Who answers" params={params} set={set} />
        </>
      )}
      {type === "sun_is" && (
        <Field label="The sun is" hint={catalog && !catalog.home ? <span className="text-destructive">Set Home in Location → Zones first.</span> : undefined}>
          <Segmented value={(params.is as string) ?? "down"} options={[{ value: "up", label: "Up" }, { value: "down", label: "Down" }]} onChange={is => set({ is })} />
        </Field>
      )}
      {type === "area_power" && (
        <>
          <Field label="Area" hint={params.area === 0 ? "Every light, also one you add later." : undefined}>
            <PickMenu label="Area" value={params.area as number | undefined} items={[{ value: 0, label: "The whole home", first: true }, ...(catalog?.areas ?? []).map(a => ({ value: a.id, label: a.name }))]} onChange={area => set({ area, ...(area ? {} : { what: "lights" }) })} placeholder="Choose an area" />
          </Field>
          {params.area !== 0 && <Field label="Which"><Segmented value={(params.what as string) ?? "lights"} options={[{ value: "lights", label: "Lights" }, { value: "switches", label: "Switches" }, { value: "all", label: "All" }]} onChange={what => set({ what })} /></Field>}
          <Field label="Turn"><Segmented value={params.on === "toggle" ? "toggle" : params.on ? "on" : "off"} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }, { value: "toggle", label: "On or off" }]} onChange={x => set({ on: x === "toggle" ? "toggle" : x === "on", ...(x === "on" ? {} : { level: undefined }) })} /></Field>
          {params.on === true && params.what !== "switches" && <Field label="Brightness (%)" hint="Leave empty to keep the last brightness."><NumberInput label="Brightness" whole optional min={1} max={100} value={params.level as number | undefined} onChange={level => set({ level })} /></Field>}
          <OnlyFound params={params} set={set} />
        </>
      )}
      {type === "ai_do" && (
        <>
          <Field label="What should it do?" hint={noAi ?? "It knows every device's state and history, what the cameras see and the internet, and can set devices, scenes, flows and music. It never opens doors, gates or locks. Cards after it have what it says as {The answer}."}>
            <Textarea aria-label="What should it do?" rows={5} value={String(params.instructions ?? "")} maxLength={4000} placeholder="Set the blinds for the weather of the next hours. Leave them as they are when someone moved them by hand today." onChange={e => set({ instructions: e.target.value })} />
          </Field>
          <WhichAi catalog={catalog} label="Who does it" params={params} set={set} />
        </>
      )}
      {type === "say" && (
        <>
          <Field label="Speakers" hint={catalog && !catalog.speakers?.length ? <span className="text-destructive">None of your speakers can speak by itself yet. An Echo with ESPHome can.</span> : undefined}><Several items={catalog?.speakers ?? []} value={(params.speakers as string[] | undefined) ?? []} onChange={speakers => set({ speakers })} /></Field>
          <TextWithValues label="Message" rows={3} maxLength={600} {...withValues("message")} />
        </>
      )}
      {type === "email" && (
        <>
          <Field label="Who gets it" hint={catalog && !catalog.email ? <span className="text-destructive">No email server is set up yet: an administrator does that in Email Settings.</span> : "Several: with commas between them."}><EmailTo value={(params.to as string[] | undefined) ?? []} onChange={to => set({ to })} /></Field>
          {text("subject", "Subject")}
          <TextWithValues label="Message" rows={5} maxLength={5000} {...withValues("message")} />
        </>
      )}
      {type === "group_set" && <GroupInput catalog={catalog} params={params} onGroup={onGroup} set={set} />}
      {type === "scene" && (
        <Field label="Scene" hint={catalog && !catalog.scenes.length ? "No scenes yet: add them in Automations → Scenes." : undefined}>
          <PickMenu label="Scene" value={params.scene as number | undefined} items={(catalog?.scenes ?? []).map(s => ({ value: s.id, label: s.name }))} onChange={scene => set({ scene })} placeholder="Choose a scene" />
        </Field>
      )}
      {type === "delay" && (
        <>
          <Field label="Wait"><WaitInput seconds={Number(params.seconds ?? 60)} onChange={seconds => set({ seconds })} /></Field>
          <Field label="Up to" hint={params.upTo ? "A random time between the two, each time." : undefined}><OptionalWait label="Up to" off="Always this long" on="A random time" first={Math.min(86_400, Number(params.seconds ?? 60) * 2)} seconds={params.upTo as number | undefined} onChange={upTo => set({ upTo })} /></Field>
        </>
      )}
      {type === "wait_until" && (
        <Field label="Time limit" hint={params.limit ? "The card gets a second output for when it takes longer." : undefined}><OptionalWait label="Time limit" off="None" on="At most" first={600} max={WEEK} seconds={params.limit as number | undefined} onChange={limit => set({ limit })} /></Field>
      )}
      {(type === "delay" || type === "wait_until") && (
        <Field label="If the flow gets here again meanwhile" hint={params.again === "restart" ? "Lights off 5 minutes after the last movement, not the first." : params.again === "ignore" ? "The first goes on, the new one ends here." : "Each waits on its own."}>
          <Segmented value={(params.again as string) ?? "each"} options={[{ value: "restart", label: "Start over" }, { value: "ignore", label: "Ignore it" }, { value: "each", label: "Wait too" }]} onChange={again => set({ again })} />
        </Field>
      )}
      {type === "repeat" && <Field label="Times" hint="Connect what repeats to “Each time”, and what comes after the last one to “Afterwards”."><NumberInput label="Times" whole min={2} max={100} value={params.times as number | undefined} onChange={times => set({ times })} /></Field>}
      {type === "variable_set" && (
        <>
          <Field label="Do"><Segmented value={params.values ? "text" : (params.how as string) ?? "set"} options={[{ value: "set", label: "Set" }, { value: "text", label: "Text" }, { value: "add", label: "Add" }, { value: "toggle", label: "On or off" }]} onChange={how => set({ how: how === "text" ? "set" : how, value: how === "set" ? "on" : how === "add" ? "1" : how === "text" ? "" : undefined, other: undefined, values: how === "text" ? [] : undefined })} /></Field>
          {!!params.values && <TextWithValues label="Text" rows={3} maxLength={255} {...withValues("value")} />}
          {params.how !== "toggle" && !params.values && <ValueFrom key={String(params.how)} catalog={catalog} other={params.other as Other | undefined} number={params.how === "add"} onChange={other => set({ other })}>{params.how === "add" ? <Field label="Add" hint="To subtract, use a minus, such as -1."><NumberInput label="Add" value={numberOf(params.value) ?? undefined} onChange={n => set({ value: n === undefined ? undefined : String(n) })} /></Field>
            : <Field label="To"><ValueInput v={variableValue(catalog, params.name)} op="is" value={params.value} said={{}} onChange={x => set({ value: x })} /></Field>}</ValueFrom>}
        </>
      )}
      {type === "web_request" && <WebRequestInput catalog={catalog} params={params} set={set} withValues={withValues} />}
      {type === "sms" && (
        <>
          <Field label="Who gets it" hint={catalog && !catalog.sms ? <span className="text-destructive">Add SMS.to in Integrations first.</span> : !catalog?.sms?.length ? "Save people by name on the SMS.to page in Integrations." : undefined}><SmsTo people={catalog?.sms ?? []} known={!!catalog} to={(params.to as string[] | undefined) ?? []} onChange={to => set({ to })} /></Field>
          <TextWithValues label="Message" hint={<SmsCount text={String(params.message ?? "")} to={((params.to as string[] | undefined) ?? []).length} />} rows={4} maxLength={SMS_LONGEST} {...withValues("message")} />
        </>
      )}
      {(type === "flow_enable" || type === "flow_run" || type === "flow_stop" || type === "flow_fails") && (
        <Field label="Flow">
          <PickMenu label="Flow" value={params.flow as number | undefined} placeholder="Choose a flow" onChange={flow => set({ flow })}
            items={[...(type === "flow_run" ? [] : [{ value: 0, label: type === "flow_enable" ? "This flow" : type === "flow_stop" ? "This flow (its other runs)" : "Any other flow", first: true }]), ...(catalog?.flows ?? []).filter(f => f.id !== flowId).map(f => ({ value: f.id, label: f.name }))]} />
        </Field>
      )}
      {type === "flow_enable" && <Field label="Turn"><Segmented value={params.enabled ? "on" : "off"} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} onChange={x => set({ enabled: x === "on" })} /></Field>}
      {type === "flow_run" && <Field label="Then"><Segmented value={params.wait ? "wait" : "go"} options={[{ value: "go", label: "Go on at once" }, { value: "wait", label: "When it is done" }]} onChange={x => set({ wait: x === "wait" || undefined })} /></Field>}
      {(type === "notify" || type === "ai_notify") && <SendTo catalog={catalog} to={params.to as string[] | undefined} onChange={to => set({ to })} />}
      {type === "notify" && (
        <>
          <Field label="Title" hint="Leave empty to use the app's name."><Input aria-label="Title" value={String(params.title ?? "")} maxLength={100} onChange={e => set({ title: e.target.value })} /></Field>
          <TextWithValues label="Message" rows={3} maxLength={500} {...withValues("message")} />
        </>
      )}
      {type === "ai_notify" && (
        <>
          <Field label="What should it tell you?" hint={noAi ?? "It knows what started the flow, every device's state and history, what the flows did, what the cameras see, the time and the internet. It can't change anything."}>
            <Textarea aria-label="What should it tell you?" rows={5} value={String(params.instructions ?? "")} maxLength={2000} placeholder="Tell me the vacuum has finished, how long it took and whether its bin or tanks need me. Keep it cheerful." onChange={e => set({ instructions: e.target.value })} />
          </Field>
          <Field label="Title" hint="Leave empty to use the app's name."><Input aria-label="Title" value={String(params.title ?? "")} maxLength={100} onChange={e => set({ title: e.target.value })} /></Field>
          <WhichAi catalog={catalog} label="Who writes it" params={params} set={set} />
          {!!catalog?.ais.length && <TryIt params={params} flowName={flowName} />}
        </>
      )}

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onDuplicate}><Copy className="h-4 w-4 mr-1.5" />Duplicate</Button>
        <Button variant="outline" onClick={onDelete} className="text-destructive hover:text-destructive"><Trash2 className="h-4 w-4 mr-1.5" />Remove</Button>
      </div>
    </div>
  );
}
