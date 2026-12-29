"use client";

import Link from "next/link";
import { useMay } from "@/components/AccessProvider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { failed } from "@/components/integrations/device-ui";
import { AI_PLACES, aiName, type AiPlace, type AiUses } from "@/lib/integrations/types";

const HREF: Partial<Record<AiPlace, string>> = { flow: "/flows", scene: "/scenes", dashboard: "/dashboards", floorplan: "/floorplans" };
const HINT: Partial<Record<AiPlace, string>> = { notification: "The ones a flow has written" };
const SAME = "0";   // the default account

async function save(url: string, method: string, body: object): Promise<{ uses?: AiUses } | null> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  const json = await res?.json().catch(() => null) as { uses?: AiUses; error?: string } | null;
  if (res?.ok && json) return json;
  failed(json?.error ?? "Couldn't save");
  return null;
}

// Which account of Claude or ChatGPT is used where: the same card on every account's page
export function AiUsesCard({ uses, self, onChange }: { uses: AiUses; self: number; onChange: (uses: AiUses) => void }) {
  const accounts = uses.ais.map(a => ({ value: String(a.id), label: aiName(a, uses.ais), short: a.name }));
  const { voice } = uses, edit = useMay()("integrations:edit");

  async function choose(place: AiPlace | "default", id: number) {
    onChange(place === "default" ? { ...uses, default: id } : { ...uses, places: { ...uses.places, [place]: id || undefined } });
    onChange((await save("/api/management/ai-uses", "PUT", { place, id }))?.uses ?? uses);
  }
  async function chooseVoice(value: string) {
    onChange({ ...uses, voice: { ...voice!, value } });
    if (!await save(`/api/management/integrations/${voice!.id}`, "PATCH", { answers: value })) onChange(uses);
  }

  const row = (label: string, value: string, pick: (v: string) => void, options: { value: string; label: string; short?: string }[], hint?: string, href?: string) => (
    <li key={label} className="flex items-center justify-between gap-4 py-2 first:pt-0 last:pb-0">
      <span className="min-w-0 shrink-0 text-sm font-medium max-sm:max-w-[45%]">{href ? <Link href={href} className="hover:underline">{label}</Link> : label}{hint && <span className="block text-xs font-normal text-muted-foreground">{hint}</span>}</span>
      <Select value={value} onValueChange={pick} disabled={!edit}>
        <SelectTrigger className="w-auto min-w-0" aria-label={`Account for ${label}`}><SelectValue>{(o => o?.short ?? o?.label)(options.find(o => o.value === value))}</SelectValue></SelectTrigger>
        <SelectContent>{options.map(o => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
      </Select>
    </li>
  );
  const own = [{ value: SAME, label: "Default" }, ...accounts];
  return (
    <section className="ui-card flex min-w-0 flex-col gap-3 rounded-xl border border-edge bg-card p-4 shadow-xs">
      <div>
        <h2 className="font-semibold">Which account is used where</h2>
        <p className="text-sm text-muted-foreground">{uses.ais.length > 1 ? `The same for everyone.${uses.ais.some(a => a.id === self) ? "" : " This one can be chosen once it is signed in."}` : "Add another Claude or ChatGPT account under Integrations to choose between them."}</p>
      </div>
      {uses.ais.length > 1 && <ul className="divide-y divide-border">
        {row("Default", String(uses.default), v => choose("default", Number(v)), accounts, "Where nothing else is chosen")}
        {(Object.keys(AI_PLACES) as AiPlace[]).map(p => row(AI_PLACES[p], String(uses.places[p] ?? SAME), v => choose(p, Number(v)), own, HINT[p], HREF[p]))}
        {voice && row("Voice", voice.value || SAME, v => chooseVoice(v === SAME ? "" : v), [{ value: SAME, label: "Default" }, ...voice.ais], "The microphone and speakers")}
      </ul>}
    </section>
  );
}
