"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PHONE, cleanPhone, smsParts } from "@/lib/integrations/sms-types";

// Who a text message goes to: people by name, and any other number. For a flow's card and the page of SMS.to.
// known: the people have been read, so one that isn't among them was removed
export function SmsTo({ people, known = true, to, onChange }: { people: { id: string; name: string }[]; known?: boolean; to: string[]; onChange: (to: string[]) => void }) {
  const [number, setNumber] = useState(""), clean = cleanPhone(number), good = PHONE.test(clean);
  const others = to.filter(x => !people.some(p => p.id === x));
  const tick = (id: string, on: boolean) => onChange(on ? [...to, id] : to.filter(x => x !== id));
  const add = () => { if (!good) return; if (!to.includes(clean)) tick(clean, true); setNumber(""); };
  return (
    <div className="flex flex-col gap-1">
      {[...people, ...others.map(id => ({ id, name: id.startsWith("p:") ? known ? "Someone removed" : "…" : id }))].map(p => (
        <label key={p.id} className="flex min-w-0 cursor-pointer items-center gap-2.5 py-1 text-sm">
          <input type="checkbox" checked={to.includes(p.id)} onChange={e => tick(p.id, e.target.checked)} className="h-5 w-5 shrink-0 accent-[var(--color-primary)]" />
          <span className="min-w-0 wrap-anywhere">{p.name}</span>
        </label>
      ))}
      <div className="flex items-center gap-2">
        <Input type="tel" inputMode="tel" autoComplete="off" value={number} maxLength={30} onChange={e => setNumber(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }} aria-label="Another number" placeholder="Another number (+44…)" className="min-w-0 flex-1" />
        <Button type="button" variant="outline" size="icon" className="shrink-0" onClick={add} disabled={!good} aria-label="Add the number" title="Add the number"><Plus className="h-4 w-4" /></Button>
      </div>
      {!good && clean.length > 6 && <span className="text-xs text-warning">Write it with + and its country code</span>}
    </div>
  );
}

// What it is paid as
export function SmsCount({ text, to = 1 }: { text: string; to?: number }) {
  if (!text.trim()) return <>A text message has 160 characters. A longer one is paid as several.</>;
  const n = smsParts(text) * Math.max(1, to);
  return <>{text.length} characters, paid as {n} message{n === 1 ? "" : "s"}{text.includes("{") ? ", depending on its values" : ""}</>;
}
