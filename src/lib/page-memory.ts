"use client";

import { useSyncExternalStore } from "react";
import type { PageData, PageName } from "@/lib/pages";

// What the pages of the menu showed last, for as long as Tiberius is open in this browser tab (logging out loads the page
// anew, which empties it). Only written in the browser: on the server this module is everyone's
const known = new Map<PageName, { data: unknown; text: string }>();
const asked = new Map<PageName, number>();
const listeners = new Set<() => void>();
let asks = 0;

export const isKnown = (name: PageName) => known.has(name);

export function keepPage(name: PageName, data: unknown, text = JSON.stringify(data)) {
  if (known.get(name)?.text === text) return;   // the same: what is on screen isn't touched
  known.set(name, { data, text });
  for (const l of listeners) l();
}

// Reads a page's data again; the page follows when it is open. The answer to the newest question counts. Gives the status, 0 when nothing answered
export async function readPage(name: PageName): Promise<number> {
  const mine = ++asks;
  asked.set(name, mine);
  try {
    const res = await fetch(`/api/pages/${name}`, { cache: "no-store" });
    const text = res.ok ? await res.text() : "";
    if (res.ok && asked.get(name) === mine) keepPage(name, JSON.parse(text), text);
    return res.status;
  } catch { return 0; }
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useKnownPage = <N extends PageName>(name: N) =>
  useSyncExternalStore(subscribe, () => known.get(name)?.data, () => undefined) as PageData<N> | undefined;
