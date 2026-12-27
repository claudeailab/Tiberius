"use client";

import { useState } from "react";
import { LocateFixed, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { tellApp, useInApp } from "@/lib/iphone-app";
import { isPhone, sendHere } from "@/lib/phone-info";

const failed = (msg: string) => toast.error(msg, { duration: 15000, closeButton: true });
const GUIDE = "https://claudeailab.github.io/Tiberius/guides/iphone/#the-app";
const BLOCKED = "Location isn't allowed here. On an iPhone: Settings → Privacy & Security → Location Services";

// One's own phone: whether its location works, and what says it arrived or left while Tiberius is closed: the iPhone app
export function PhoneDialog({ onHeard, onClose }: { onHeard: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [here, setHere] = useState<string | null>(null);
  const app = useInApp();

  function check() {
    if (!navigator.geolocation) { failed("This browser can't tell its location"); return; }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(async p => {
      const res = await sendHere({ position: p.coords }).catch(() => null), json = await res?.json().catch(() => null) as { zones?: string[] } | null;
      setBusy(false);
      if (!json?.zones) { failed("Tiberius didn't answer"); return; }
      setHere(json.zones.length ? `It works: you are at ${json.zones.join(" and ")}.` : "It works: you aren't in any zone now.");
      onHeard();
    }, e => { setBusy(false); failed(e.code === e.PERMISSION_DENIED ? BLOCKED : "The location couldn't be found"); }, { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 });   // a fresh one never comes while LocationShare is watching
  }

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>My phone</DialogTitle>
          <DialogDescription>So that flows know when you arrive and leave.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4 text-sm">
          <section className="flex flex-col items-start gap-2">
            <p className="font-medium">While Tiberius is open</p>
            <p className="text-muted-foreground">Open Tiberius on your phone and allow the location when it asks. The rest goes by itself.</p>
            {isPhone() && <Button size="sm" variant="outline" onClick={check} loading={busy}><LocateFixed className="h-4 w-4 mr-1.5" />Check this phone</Button>}
            {here && <p role="status">{here}</p>}
          </section>
          <section className="flex flex-col gap-2">
            <p className="font-medium">While it is closed</p>
            {app ? <>
              <p className="text-muted-foreground">The app says when you arrive at and leave your zones. It needs the location set to Always.</p>
              <Button size="sm" variant="outline" className="self-start" onClick={() => { onClose(); tellApp("settings"); }}><Smartphone className="h-4 w-4 mr-1.5" />App settings</Button>
            </> : <p className="text-muted-foreground">A website gets no location once it is closed. The <a href={GUIDE} target="_blank" rel="noopener noreferrer" className="text-brand underline underline-offset-2">Tiberius app for iPhone</a> does, and says when you arrive and leave.</p>}
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
