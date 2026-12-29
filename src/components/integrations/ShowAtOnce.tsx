"use client";

import { useState } from "react";
import { failed } from "@/components/integrations/device-ui";
import { Switch } from "@/components/ui/switch";

// Whether Tiberius keeps this camera's video open (camera-ready.ts), in its Device info
export function ShowAtOnce({ integrationId, deviceId, ready, edit }: { integrationId: number; deviceId: string; ready: boolean; edit: boolean }) {
  const [on, setOn] = useState(ready);
  async function change(v: boolean) {
    setOn(v);
    const res = await fetch(`/api/management/integrations/${integrationId}/ready?device=${encodeURIComponent(deviceId)}`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ready: v }),
    }).catch(() => null);
    if (!res?.ok) { setOn(!v); failed((await res?.json().catch(() => null))?.error ?? "Couldn't save"); }
  }
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <dt className="min-w-0"><span className="text-muted-foreground">Show at once</span><span className="block text-xs text-muted-foreground">{on ? "The video is kept open day and night" : "The video takes a few seconds to start"}</span></dt>
      <dd className="shrink-0">{edit ? <Switch checked={on} onCheckedChange={change} aria-label="Show at once" /> : on ? "On" : "Off"}</dd>
    </div>
  );
}
