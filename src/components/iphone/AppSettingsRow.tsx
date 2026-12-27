"use client";

import { House, Smartphone } from "lucide-react";
import { ListRow, ListSection, ListTile } from "@/components/ui/inset-list";
import { tellApp, useAppHomes, useInApp } from "@/lib/iphone-app";

// On the Account page, in the iPhone app only: with several Tiberius the way to another one, and the app's own settings
export function AppSettingsRow() {
  const homes = useAppHomes();
  if (!useInApp()) return null;
  return (
    <ListSection>
      {homes.map(h => <ListRow key={h.id} label={h.name} checked={h.here} onClick={() => { if (!h.here) tellApp("home", h.id); }} media={<ListTile icon={House} />} />)}
      <ListRow label="App settings" chevron onClick={() => tellApp("settings")} media={<ListTile icon={Smartphone} />} />
    </ListSection>
  );
}
