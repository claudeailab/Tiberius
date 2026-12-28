"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PickMenu } from "@/components/automations/PickMenu";
import { failed } from "@/components/integrations/device-ui";
import { acParts } from "@/lib/integrations/ac";
import { STORED } from "@/lib/integrations/infrared/types";
import type { Device } from "@/lib/integrations/types";

interface Version { id: string; brand: string; name: string; recorded: boolean }
type Change = { do: "try" | "use"; version: string } | { do: "is"; on: boolean };

// The protocol an air conditioner is told in: what its codes say, the versions to try when they leave a choice, and all
// others by brand. On its page only
export function AirProtocol({ integrationId, device: d, onChanged }: { integrationId: number; device: Device; onChanged: () => Promise<void> }) {
  const { use, chosen, stored, sure, power, versions } = d.infrared!;
  const [all, setAll] = useState<Version[]>([]);
  const [picked, setPicked] = useState<string>();        // "id brand": one protocol is in the list under each of its brands
  const [busy, setBusy] = useState<string | null>(null);
  const url = `/api/management/integrations/${integrationId}/infrared`;
  useEffect(() => {
    let live = true;
    fetch(url).then(r => r.ok ? r.json() : null).then((j: { versions: Version[] } | null) => { if (live && j) setAll(j.versions); }).catch(() => {});
    return () => { live = false; };
  }, [url]);

  async function change(c: Change, key: string, said: string) {
    setBusy(key);
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceId: d.id, deviceName: d.name, ...c }) }).catch(() => null);
    if (res?.ok) { if (c.do === "use") setPicked(undefined); await onChanged(); toast.success(said); }
    else failed((await res?.json().catch(() => null))?.error ?? "The Shelly didn't respond");
    setBusy(null);
  }

  const settled = !!use && (chosen || sure), name = versions.find(v => v.id === use)?.name, on = !!acParts(d).power?.on;
  const pick = all.find(v => `${v.id} ${v.brand}` === picked), rows = [...(settled ? [] : versions), ...(pick && (settled || !versions.some(v => v.id === pick.id)) ? [pick] : [])];
  const text = settled ? <>Works with <b className="font-semibold text-foreground">{name}</b>. Tiberius makes every signal itself: nothing more has to be stored on the Shelly.</>
    : use ? "Its code fits more than one version. Try them, and keep the one with which it turns on, cools and shows 24°."
    : versions.length ? `It works with its stored codes. Tiberius ${versions.length > 1 ? "recognises them, in more than one version: try them, and keep the one with which it turns on, cools and shows 24°" : "recognises them, and can make every signal itself"}. Then nothing more has to be stored on the Shelly.`
    : stored ? "It works with its stored codes. Their protocol isn't recognised, but you can choose one and try it."
    : "None of its codes is one of an air conditioner that Tiberius knows. Learn one button of its remote on the Shelly, or choose its brand and try it.";
  const other = use || versions.length ? "Another brand or protocol" : "Choose its brand or protocol";
  const help = "text-sm text-muted-foreground";
  return (
    <div className="space-y-3">
      <p className={help}>{text}</p>
      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map(v => (
            <li key={v.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 px-3 py-2">
              <span className="min-w-0 flex-[1_1_9rem] text-sm font-medium wrap-break-word">{v.name}</span>
              {v.id === use && <span className="flex items-center gap-1 text-xs text-muted-foreground"><Check aria-hidden className="h-4 w-4" />In use now</span>}
              <span className="flex gap-2">
                <Button size="sm" variant="outline" disabled={!d.online || !!busy} loading={busy === `try ${v.id}`} onClick={() => change({ do: "try", version: v.id }, `try ${v.id}`, "Sent. Is it on, cooling, at 24°?")}>Try</Button>
                <Button size="sm" disabled={!!busy} loading={busy === `use ${v.id}`} onClick={() => change({ do: "use", version: v.id }, `use ${v.id}`, `Works with ${v.name}`)}>Keep</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <PickMenu label={other} placeholder={other} value={picked} onChange={setPicked} empty="The list couldn't be read"
        items={all.map(v => ({ value: `${v.id} ${v.brand}`, label: v.name, group: v.brand, note: v.id === use ? "in use" : undefined }))} />
      {pick && !pick.recorded && <p className={help}>No recording of a real remote was there to check this one against. Try it before you keep it.</p>}
      {power === "sure" && <p className={help}>One button turns it both on and off. To be sure, Tiberius first makes it run, then waits 5 seconds: on and off take that long.</p>}
      {power === "toggle" && (
        <div className="flex flex-wrap items-center gap-2">
          <p className={`${help} flex-[1_1_14rem]`}>One button turns it both on and off, so what shows here can be wrong, for example after its own remote was used.</p>
          <Button size="sm" variant="outline" disabled={!!busy} loading={busy === "is"} onClick={() => change({ do: "is", on: !on }, "is", `Shown as ${on ? "off" : "on"}`)}>It is {on ? "off" : "on"} now</Button>
        </div>
      )}
      {use && <Button size="sm" variant="ghost" className="-ml-2" disabled={!!busy} loading={busy === STORED} onClick={() => change({ do: "use", version: STORED }, STORED, "Works with its stored codes")}>{stored ? "Use its stored codes" : "Show its stored buttons only"}</Button>}
    </div>
  );
}
