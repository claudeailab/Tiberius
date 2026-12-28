"use client";

import { useSyncExternalStore } from "react";

function screen(query: string) {
  const listen = (on: () => void) => { const m = matchMedia(query); m.addEventListener("change", on); return () => m.removeEventListener("change", on); };
  return () => useSyncExternalStore(listen, () => matchMedia(query).matches, () => false);
}

// Narrower than md: what opens beside something on a computer is a sheet
export const useNarrow = screen("(max-width: 47.999rem)");
// From lg there is room for a column beside the page's main card
export const useWide = screen("(min-width: 64rem)");
