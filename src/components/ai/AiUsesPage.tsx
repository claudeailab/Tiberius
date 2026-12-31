"use client";

import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { ConfigureTop } from "@/components/automations/ConfigureTop";
import { paged } from "@/components/paged";
import { EmptyState } from "@/components/ui/empty-state";
import { ListMenu, ListRow, ListSection } from "@/components/ui/inset-list";
import { AI_PLACES, ANY_AI, aiName, type AiPlace } from "@/lib/integrations/types";
import type { PageData } from "@/lib/pages";
import { useServerState } from "@/lib/use-server-state";

const send = (url: string, method: string, body: object) => fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);

// Configure → AI Usage: who answers in each chat and by voice, for everyone, and the connected accounts with their models
function AiUsesPage({ uses: initial }: PageData<"aiUses">) {
  const router = useRouter(), [uses, setUses] = useServerState(initial), { ais, places, voice } = uses;
  async function change(next: typeof uses, asked: () => ReturnType<typeof send>) {
    const before = uses;
    setUses(next);
    const res = await asked();
    if (!res?.ok) { setUses(before); toast.error((await res?.json().catch(() => null) as { error?: string } | null)?.error ?? "Couldn't save", { duration: 15000, closeButton: true }); }
    router.refresh();
  }
  const accounts = ais.map(a => ({ value: String(a.id), label: `${aiName(a, ais)} · ${a.model}` }));
  return (
    <>
      <ConfigureTop open="AI Usage" />
      {ais.length ? (
        <div className="grid items-start gap-x-4 lg:grid-cols-2">
          <ListSection header="Who answers" footer="For everyone. AI cards in a flow have their own choice.">
            {(Object.keys(AI_PLACES) as AiPlace[]).map(p => (
              <ListMenu key={p} label={AI_PLACES[p]} value={String(places[p])} options={accounts} onChange={v => change({ ...uses, places: { ...places, [p]: Number(v) } }, () => send("/api/management/ai-uses", "PUT", { place: p, id: Number(v) }))} />
            ))}
            {voice && <ListMenu label="Voice and speakers" value={voice.value} options={[{ value: "", label: "The first account" }, ...voice.options]} onChange={answers => change({ ...uses, voice: { ...voice, value: answers } }, () => send(`/api/management/integrations/${voice.id}`, "PATCH", { answers }))} />}
          </ListSection>
          <ListSection header="Connected" footer="Model, effort and usage of each.">
            {ais.map(a => <ListRow key={a.id} href={`/integrations/${a.number}`} label={aiName(a, ais)} value={a.model} />)}
          </ListSection>
        </div>
      ) : <EmptyState icon={Sparkles} title="No AI connected" description={`Connect ${ANY_AI} in Integrations. Here you then choose which one answers where.`} />}
    </>
  );
}

export const AiUsesScreen = paged("aiUses", AiUsesPage, "AI Usage");
