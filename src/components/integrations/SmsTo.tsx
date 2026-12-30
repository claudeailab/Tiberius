"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { smsParts } from "@/lib/integrations/sms-types";

export const PhoneInput = dynamic(() => import("@/components/integrations/PhoneInput"), { ssr: false, loading: () => <Input disabled aria-label="Phone number" className="min-w-0 flex-1" /> });

// Who a text message goes to: people by name, and any other number. For a flow's card and the page of SMS.to.
// known: the people have been read, so one that isn't among them was removed
export function SmsTo({ people, known = true, to, onChange }: { people: { id: string; name: string }[]; known?: boolean; to: string[]; onChange: (to: string[]) => void }) {
  const [number, setNumber] = useState<string | null>(null), [added, setAdded] = useState(0);
  const others = to.filter(x => !people.some(p => p.id === x));
  const tick = (id: string, on: boolean) => onChange(on ? [...to, id] : to.filter(x => x !== id));
  const add = () => { if (!number) return; if (!to.includes(number)) tick(number, true); setNumber(null); setAdded(n => n + 1); };
  return (
    <div className="flex flex-col gap-1">
      {[...people, ...others.map(id => ({ id, name: id.startsWith("p:") ? known ? "Someone removed" : "…" : id }))].map(p => (
        <label key={p.id} className="flex min-w-0 cursor-pointer items-center gap-2.5 py-1 text-sm">
          <input type="checkbox" checked={to.includes(p.id)} onChange={e => tick(p.id, e.target.checked)} className="h-5 w-5 shrink-0 accent-[var(--color-primary)]" />
          <span className="min-w-0 wrap-anywhere">{p.name}</span>
        </label>
      ))}
      <div className="flex items-start gap-2">
        <PhoneInput key={added} label="Another number" onChange={setNumber} onEnter={add} />
        <Button type="button" variant="outline" size="icon" className="shrink-0" onClick={add} disabled={!number} aria-label="Add the number" title="Add the number"><Plus className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

// What it is paid as
export function SmsCount({ text, to = 1 }: { text: string; to?: number }) {
  if (!text.trim()) return <>A text message has 160 characters. A longer one is paid as several.</>;
  const n = smsParts(text) * Math.max(1, to);
  return <>{text.length} characters, paid as {n} message{n === 1 ? "" : "s"}{text.includes("{") ? ", depending on its values" : ""}</>;
}
