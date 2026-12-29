"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useMay } from "@/components/AccessProvider";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export interface HomeChoice { current: { id: number; number: number; name: string } | null; dashboards: { id: number; name: string }[]; automatic: boolean; rooms: boolean }   // automatic: they may have the page made from the areas. rooms: an area has devices

const AUTOMATIC = "automatic", NEW = "new";

// Sets what Home shows. A new dashboard that is still empty opens in its editor
export function useSetHome() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [loading, reload] = useTransition();

  async function choose(value: string) {
    setSaving(true);
    const body = value === NEW ? {} : { dashboardId: value === AUTOMATIC ? null : Number(value) };
    const res = await fetch("/api/home", { method: value === NEW ? "POST" : "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setSaving(false);
    const json = await res?.json().catch(() => null) as { error?: string; number?: number; empty?: boolean } | null;
    if (!res?.ok) { toast.error(json?.error ?? "Home wasn't changed"); return; }
    reload(() => { if (json?.empty) router.push(`/dashboards/${json.number}`); else router.refresh(); });
  }
  return { choose, create: () => choose(NEW), busy: saving || loading };
}

// What Home shows, for the signed-in user: the page made from the areas, a dashboard, or a new one; nothing with one thing to choose. ask: said in place of the choice
export function HomePicker({ current, dashboards, automatic, rooms, ask, className }: HomeChoice & { ask?: string; className?: string }) {
  const { choose, busy } = useSetHome(), edit = useMay()("dashboards:edit");
  if (!edit && dashboards.length + (automatic ? 1 : 0) < 2) return null;

  const item = (value: string, name: string, about: string) => (
    <SelectItem key={value} value={value} textValue={name}><span className="block">{name}</span><span className="block text-xs text-muted-foreground">{about}</span></SelectItem>
  );
  return (
    <Select value={current ? String(current.id) : AUTOMATIC} onValueChange={choose} disabled={busy}>
      <SelectTrigger aria-label="What Home shows" title="What Home shows" className={cn("w-auto min-w-0 max-w-60 gap-2", className)}><span>{ask ?? current?.name ?? "Automatic"}</span></SelectTrigger>
      <SelectContent align="end">
        {automatic && item(AUTOMATIC, "Automatic", "Your areas, by themselves")}
        {dashboards.map(d => item(String(d.id), d.name, "Dashboard"))}
        {edit && (rooms ? item(NEW, "New from my areas", "Makes a dashboard you can change") : item(NEW, "New Dashboard", "Empty, for you to fill"))}
      </SelectContent>
    </Select>
  );
}
