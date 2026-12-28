"use client";

import { useEffect, useRef, useState } from "react";
import { buttonVariants } from "@/components/ui/button-variants";

// Spotify lets a new speaker in through its own app only, once. A page can't ask whether the app is there: when the link
// leaves this page in front, it isn't
export function PairSteps({ name }: { name: string }) {
  const [missing, setMissing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const tried = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setMissing(!document.hidden && document.hasFocus()), 2000);
  };
  return (
    <div className="flex flex-col gap-1.5">
      <p>1. Open the Spotify app on a phone or computer on this network.</p>
      {missing && <p role="status" className="text-foreground">The Spotify app didn&apos;t open on this device. Use your phone, or get the app.</p>}
      <div className="flex flex-wrap gap-2">
        <a href="spotify:" onClick={tried} className={buttonVariants({ variant: "outline", size: "sm" })}>Open Spotify</a>
        {missing && <a href="https://www.spotify.com/download/" target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>Get the app</a>}
      </div>
      <p>2. Play a song, press the devices icon and choose <span className="font-medium text-foreground">{name}</span>.</p>
      <p>Once only: Spotify adds a new speaker through its app, never through its website. Then it is on spotify.com and here too.</p>
    </div>
  );
}
