"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Circle, CircleAlert, MonitorSpeaker } from "lucide-react";
import { toast } from "sonner";
import { buttonVariants } from "@/components/ui/button-variants";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { ConnectInfo, Speaker } from "@/lib/integrations/types";
import { cn } from "@/lib/utils";

// An address Spotify's iPhone app opens by itself, meant for its list of devices. Computers and Android open the app as it is
const PICKER = "https://open.spotify.com/connect-device-picker";
const isApple = () => /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isPhone = () => isApple() || /Android/.test(navigator.userAgent);
const both = (names: string[]) => new Intl.ListFormat("en").format(names);

// The first time only: every HomePod waiting for Spotify, ticked off as it is chosen in the Spotify app. The server does the
// rest (spotify-connect.ts), so it goes on while the phone shows Spotify
export function ConnectHomePods({ url, known, onChanged, onDone }: { url: string; known: Speaker[]; onChanged?: () => void; onDone: () => void }) {
  const [names] = useState(() => known.map(s => s.name));
  const [info, setInfo] = useState<ConnectInfo>({ phase: null, speakers: known });
  const [pressed, setPressed] = useState(false);
  const asked = pressed || !!info.phase;
  const [missing, setMissing] = useState(false);
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const told = useRef({ onChanged, onDone });
  useEffect(() => { told.current = { onChanged, onDone }; });

  const read = useCallback(async () => {
    const res = await fetch(url, { cache: "no-store" }).catch(() => null);
    const j = res?.ok ? await res.json().catch(() => null) as ConnectInfo | null : null;
    // Just pressed: the server may not have begun yet
    if (j) setInfo(was => !j.phase && Date.now() - last.current < 3000 ? { ...j, phase: was.phase } : j);
  }, [url]);
  // Back from the Spotify app: at once
  useEffect(() => {
    const every = setInterval(() => { if (!document.hidden) read(); }, 1500), back = () => { if (!document.hidden) read(); };
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(every); clearTimeout(timer.current); document.removeEventListener("visibilitychange", back); };
  }, [read]);

  const list = names.map(name => info.speakers.find(s => s.name === name) ?? known.find(s => s.name === name)!);
  const ready = list.filter(s => s.state === "ready").length, left = list.filter(s => s.state === "pair").map(s => s.name);
  useEffect(() => {
    if (!ready) return;
    told.current.onChanged?.();
    if (ready < names.length) return;
    toast.success(`${both(names)} ${names.length > 1 ? "play" : "plays"} Spotify now`);
    const t = setTimeout(() => told.current.onDone(), 1200);
    return () => clearTimeout(t);
  }, [ready, names]);

  function open() {
    const phone = isPhone();
    last.current = Date.now();
    setPressed(true);
    setMissing(false);
    setInfo(was => ({ ...was, phase: "open" }));
    fetch(url, { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: phone ? "phone" : "computer" }) }).catch(() => {});
    if (phone && isApple()) window.open(PICKER, "_blank", "noopener");
    else window.location.href = "spotify:";
    // A page can't ask whether the app is there: when this page is still in front, it isn't
    clearTimeout(timer.current);
    if (phone) timer.current = setTimeout(() => setMissing(!document.hidden), 3000);
  }

  const which = left.length > 1 ? <>each HomePod, one after another</> : <span className="font-medium text-foreground">{left[0]}</span>;
  const icon = <MonitorSpeaker role="img" aria-label="devices" className="inline h-4 w-4 align-text-bottom text-foreground" />;
  return (
    <div className="text-sm">
      <ul>
        {list.map(s => (
          <li key={s.name} className="flex min-h-11 items-center gap-3 border-b border-border py-1.5">
            {s.state === "ready" ? <Check aria-label="Connected" className="h-5 w-5 shrink-0 text-success" /> : s.state === "problem" ? <CircleAlert aria-hidden className="h-5 w-5 shrink-0 text-destructive" /> : s.state === "wait" || (asked && info.phase) ? <Spinner className="h-5 w-5 text-muted-foreground" /> : <Circle aria-hidden className="h-5 w-5 shrink-0 text-muted-foreground" />}
            <span className="min-w-0 flex-1 font-medium wrap-anywhere">{s.name}</span>
            {(s.state === "problem" || s.state === "wait") && <span className={cn("min-w-0 text-right wrap-anywhere", s.state === "problem" ? "text-destructive" : "text-muted-foreground")}>{s.text}</span>}
          </li>
        ))}
      </ul>
      {left.length > 0 && (
        <div className="mt-3 flex flex-col gap-3 text-muted-foreground">
          <p role="status">
            {!asked ? <>Spotify opens and a song starts. There, press {icon} and choose {which}. Only this once.</>
              : info.phase === "open" ? <>Waiting for Spotify to open. There, press {icon} and choose {which}.</>
              : info.phase === "playing" ? <>Music is on. In Spotify, press {icon} and choose {which}.</>
              : info.phase === "press" ? <>Play any song in Spotify, then press {icon} and choose {which}.</>
              : <>Not connected yet. The phone or computer with Spotify must be on the same network as the HomePod.</>}
          </p>
          {asked && info.phase === "open" && (
            <div className="flex items-center gap-4 pointer-coarse:hidden">
              <svg viewBox="-3 -3 35 35" role="img" aria-label="Code that opens Spotify on a phone" shapeRendering="crispEdges" className="w-32 shrink-0 rounded-md bg-white text-black"><path fill="currentColor" d={CODE} /></svg>
              <p>No Spotify on this computer? Scan this with your phone, on the same network.</p>
            </div>
          )}
          {missing && info.phase === "open" && <p className="text-foreground">Spotify didn&apos;t open. <a href="https://www.spotify.com/download/" target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">Get the app</a></p>}
          <button type="button" onClick={open} className={cn(buttonVariants({ variant: asked && info.phase ? "outline" : "default" }), "self-start")}>{!asked ? "Connect" : info.phase ? "Open Spotify again" : "Try again"}</button>
        </div>
      )}
    </div>
  );
}

// The last step of setting Spotify up: opens by itself when HomePods wait for it
export function ConnectAfterSignIn({ url, onChanged }: { url: string; onChanged?: () => void }) {
  const [known, setKnown] = useState<Speaker[]>([]);
  useEffect(() => {
    let gone = false;
    fetch(url, { cache: "no-store" }).then(r => r.ok ? r.json() : null).catch(() => null).then((j: ConnectInfo | null) => { if (!gone && j) setKnown(j.speakers.filter(s => s.state === "pair" || s.state === "wait")); });
    return () => { gone = true; };
  }, [url]);
  const close = () => setKnown([]);
  return (
    <Dialog open={known.length > 0} onOpenChange={o => { if (!o) close(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Play on your {known.length > 1 ? "HomePods" : "HomePod"}</DialogTitle><DialogDescription>Spotify adds a new speaker through its own app.</DialogDescription></DialogHeader>
        {known.length > 0 && <ConnectHomePods url={url} known={known} onChanged={onChanged} onDone={close} />}
      </DialogContent>
    </Dialog>
  );
}

// PICKER as a QR code
const CODE = "M0 0h7v1h-7zM10 0h1v1h-1zM12 0h2v1h-2zM16 0h5v1h-5zM22 0h7v1h-7zM0 1h1v1h-1zM6 1h1v1h-1zM8 1h1v1h-1zM10 1h1v1h-1zM15 1h1v1h-1zM17 1h1v1h-1zM20 1h1v1h-1zM22 1h1v1h-1zM28 1h1v1h-1zM0 2h1v1h-1zM2 2h3v1h-3zM6 2h1v1h-1zM12 2h1v1h-1zM14 2h1v1h-1zM16 2h1v1h-1zM19 2h1v1h-1zM22 2h1v1h-1zM24 2h3v1h-3zM28 2h1v1h-1zM0 3h1v1h-1zM2 3h3v1h-3zM6 3h1v1h-1zM8 3h3v1h-3zM12 3h6v1h-6zM22 3h1v1h-1zM24 3h3v1h-3zM28 3h1v1h-1zM0 4h1v1h-1zM2 4h3v1h-3zM6 4h1v1h-1zM9 4h1v1h-1zM16 4h5v1h-5zM22 4h1v1h-1zM24 4h3v1h-3zM28 4h1v1h-1zM0 5h1v1h-1zM6 5h1v1h-1zM8 5h2v1h-2zM11 5h3v1h-3zM15 5h2v1h-2zM22 5h1v1h-1zM28 5h1v1h-1zM0 6h7v1h-7zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h1v1h-1zM18 6h1v1h-1zM20 6h1v1h-1zM22 6h7v1h-7zM9 7h3v1h-3zM14 7h3v1h-3zM19 7h2v1h-2zM0 8h5v1h-5zM6 8h4v1h-4zM11 8h1v1h-1zM13 8h3v1h-3zM17 8h3v1h-3zM21 8h1v1h-1zM23 8h1v1h-1zM25 8h1v1h-1zM27 8h1v1h-1zM0 9h1v1h-1zM2 9h3v1h-3zM7 9h1v1h-1zM10 9h1v1h-1zM12 9h1v1h-1zM16 9h4v1h-4zM21 9h2v1h-2zM24 9h1v1h-1zM28 9h1v1h-1zM0 10h1v1h-1zM5 10h3v1h-3zM10 10h1v1h-1zM14 10h2v1h-2zM17 10h1v1h-1zM20 10h1v1h-1zM22 10h1v1h-1zM0 11h1v1h-1zM5 11h1v1h-1zM8 11h1v1h-1zM12 11h1v1h-1zM14 11h3v1h-3zM21 11h3v1h-3zM25 11h1v1h-1zM27 11h1v1h-1zM2 12h3v1h-3zM6 12h1v1h-1zM8 12h3v1h-3zM12 12h2v1h-2zM15 12h1v1h-1zM17 12h1v1h-1zM19 12h2v1h-2zM25 12h2v1h-2zM0 13h1v1h-1zM3 13h3v1h-3zM7 13h1v1h-1zM9 13h1v1h-1zM13 13h1v1h-1zM16 13h1v1h-1zM18 13h3v1h-3zM22 13h3v1h-3zM28 13h1v1h-1zM5 14h4v1h-4zM11 14h2v1h-2zM14 14h5v1h-5zM21 14h1v1h-1zM23 14h4v1h-4zM1 15h5v1h-5zM8 15h4v1h-4zM14 15h3v1h-3zM19 15h2v1h-2zM22 15h3v1h-3zM27 15h1v1h-1zM1 16h3v1h-3zM5 16h2v1h-2zM10 16h5v1h-5zM17 16h1v1h-1zM25 16h2v1h-2zM0 17h2v1h-2zM3 17h3v1h-3zM7 17h1v1h-1zM9 17h1v1h-1zM12 17h1v1h-1zM14 17h1v1h-1zM17 17h4v1h-4zM22 17h3v1h-3zM26 17h1v1h-1zM28 17h1v1h-1zM0 18h1v1h-1zM2 18h7v1h-7zM10 18h1v1h-1zM12 18h1v1h-1zM15 18h1v1h-1zM17 18h1v1h-1zM20 18h2v1h-2zM24 18h1v1h-1zM26 18h1v1h-1zM0 19h1v1h-1zM3 19h1v1h-1zM7 19h1v1h-1zM10 19h3v1h-3zM15 19h2v1h-2zM21 19h1v1h-1zM24 19h1v1h-1zM27 19h1v1h-1zM0 20h1v1h-1zM5 20h3v1h-3zM9 20h1v1h-1zM13 20h5v1h-5zM19 20h6v1h-6zM26 20h3v1h-3zM8 21h4v1h-4zM13 21h1v1h-1zM16 21h3v1h-3zM20 21h1v1h-1zM24 21h5v1h-5zM0 22h7v1h-7zM8 22h2v1h-2zM15 22h3v1h-3zM19 22h2v1h-2zM22 22h1v1h-1zM24 22h3v1h-3zM0 23h1v1h-1zM6 23h1v1h-1zM14 23h1v1h-1zM18 23h3v1h-3zM24 23h1v1h-1zM27 23h2v1h-2zM0 24h1v1h-1zM2 24h3v1h-3zM6 24h1v1h-1zM8 24h3v1h-3zM12 24h4v1h-4zM17 24h1v1h-1zM20 24h5v1h-5zM26 24h1v1h-1zM28 24h1v1h-1zM0 25h1v1h-1zM2 25h3v1h-3zM6 25h1v1h-1zM8 25h1v1h-1zM10 25h2v1h-2zM16 25h3v1h-3zM23 25h1v1h-1zM25 25h4v1h-4zM0 26h1v1h-1zM2 26h3v1h-3zM6 26h1v1h-1zM8 26h1v1h-1zM13 26h1v1h-1zM15 26h3v1h-3zM19 26h1v1h-1zM21 26h7v1h-7zM0 27h1v1h-1zM6 27h1v1h-1zM8 27h5v1h-5zM14 27h3v1h-3zM18 27h3v1h-3zM22 27h2v1h-2zM25 27h1v1h-1zM27 27h1v1h-1zM0 28h7v1h-7zM8 28h1v1h-1zM10 28h6v1h-6zM17 28h1v1h-1zM19 28h1v1h-1zM22 28h2v1h-2zM26 28h1v1h-1z";
