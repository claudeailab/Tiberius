"use client";

import { useState } from "react";
import { CircleAlert, CircleArrowUp, CircleCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { firmwareOf, updateButton, updateNote, updateWords } from "@/lib/integrations/firmware";
import type { Device, DeviceControl, FirmwareUpdate } from "@/lib/integrations/types";
import { cn } from "@/lib/utils";

const TONES = { offer: "border-warning/40 bg-warning/10", busy: "border-brand/40 bg-brand/10", done: "border-success/40 bg-success/10", failed: "border-destructive/40 bg-destructive/10" };

// How far an installation is: a bar while the device says it, else a moving one
export function UpdateProgress({ update: u, className }: { update: FirmwareUpdate; className?: string }) {
  if (u.state !== "installing" && u.state !== "restarting") return null;
  return (
    <div role="progressbar" aria-label={updateWords(u).title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={u.progress} className={cn("h-1.5 overflow-hidden rounded-full bg-brand/20", className)}>
      <div className={cn("h-full rounded-full bg-brand transition-[width] duration-700", u.progress === undefined && "w-1/3 animate-indeterminate")} style={u.progress === undefined ? undefined : { width: `${Math.max(2, u.progress)}%` }} />
    </div>
  );
}

export function UpdateIcon({ update: u, className }: { update: FirmwareUpdate; className: string }) {
  return u.state === "done" ? <CircleCheck aria-hidden className={cn(className, "text-success")} /> : u.state === "failed" ? <CircleAlert aria-hidden className={cn(className, "text-destructive")} /> : <Spinner className={cn(className, "text-brand")} />;
}

// Above a device's page: new firmware with its button, then how far it is, then that it is done, for two minutes or until it is
// closed. Everything arrives by itself
export function FirmwareBar({ integrationId, device, press, busyKey, className }: { integrationId: number; device: Device; press: (c: DeviceControl) => void; busyKey: string | null; className?: string }) {
  const [closed, setClosed] = useState("");   // gone at once; the server tells the other pages
  const u = device.updating?.at === closed ? undefined : device.updating, button = updateButton(device), offered = firmwareOf(device);
  if (!u && !(offered?.state === "newer" && device.online)) return null;
  const words = u ? updateWords(u) : { title: offered?.version ? `New firmware ${offered.version}` : "New firmware", text: updateNote(device) ?? "It is ready to install" };
  return (
    <section aria-label="Firmware" aria-live="polite" className={cn("rounded-xl border px-4 py-3", TONES[!u ? "offer" : u.state === "done" || u.state === "failed" ? u.state : "busy"], className)}>
      <div className="flex items-center gap-3">
        {u ? <UpdateIcon update={u} className="h-5 w-5 shrink-0" /> : <CircleArrowUp aria-hidden className="h-5 w-5 shrink-0 text-warning" />}
        <span className="min-w-0 flex-1 text-sm font-medium wrap-anywhere">{words.title}<span className="block text-xs font-normal text-muted-foreground">{words.text}</span></span>
        {button && device.online && (!u || u.state === "failed") && <Button size="sm" loading={busyKey === button.key} onClick={() => press(button)}>{u ? "Try again" : "Update"}</Button>}
        {(u?.state === "done" || u?.state === "failed") && <Button size="icon" variant="ghost" aria-label="Close" title="Close" className="-my-1 h-7 w-7 shrink-0 max-md:h-9 max-md:w-9" onClick={() => { setClosed(u.at); void fetch(`/api/management/integrations/${integrationId}/devices/${encodeURIComponent(device.id)}/update`, { method: "DELETE" }).catch(() => {}); }}><X className="h-4 w-4" /></Button>}
      </div>
      {u && <UpdateProgress update={u} className="mt-3" />}
    </section>
  );
}
