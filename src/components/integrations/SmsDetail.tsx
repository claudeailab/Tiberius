"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ExternalLink, Pencil, Plus, RefreshCw, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useMay } from "@/components/AccessProvider";
import { useDateTime } from "@/components/DateTimeProvider";
import { Pack } from "@/components/Pack";
import { IntegrationActions } from "@/components/integrations/IntegrationActions";
import { Field } from "@/components/integrations/IntegrationForm";
import { SmsCount, SmsTo } from "@/components/integrations/SmsTo";
import { StatusPill } from "@/components/integrations/StatusPill";
import { failed } from "@/components/integrations/device-ui";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { newRequestId } from "@/lib/integrations/rest-types";
import { PHONE, SMS_LONGEST, cleanPhone, smsState, type SmsInfo, type SmsPerson } from "@/lib/integrations/sms-types";
import { ANY_AI, type IntegrationSummary } from "@/lib/integrations/types";
import { pageTitle } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

const card = "ui-card flex min-w-0 flex-col gap-3 rounded-xl border border-edge bg-card p-4 shadow-xs", heading = "text-base font-semibold";
const TONES = { good: "text-success", wait: "text-muted-foreground", bad: "text-destructive" };

function PersonDialog({ person, onSave, onClose }: { person?: SmsPerson; onSave: (p: SmsPerson) => Promise<boolean>; onClose: () => void }) {
  const [name, setName] = useState(person?.name ?? ""), [number, setNumber] = useState(person?.number ?? ""), [busy, setBusy] = useState(false);
  const good = PHONE.test(cleanPhone(number));
  async function save() {
    setBusy(true);
    const done = await onSave({ id: person?.id ?? newRequestId(), name: name.trim(), number: cleanPhone(number) });
    setBusy(false);
    if (done) onClose();
  }
  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{person ? `Edit ${person.name}` : "Add Person"}</DialogTitle><DialogDescription>Then flows, and the AI, know them by name.</DialogDescription></DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); void save(); }}>
          <Field label="Name"><Input value={name} maxLength={100} onChange={e => setName(e.target.value)} autoComplete="off" /></Field>
          <Field label="Mobile number" hint="With + and the country code."><Input type="tel" inputMode="tel" value={number} maxLength={30} onChange={e => setNumber(e.target.value)} autoComplete="off" placeholder="+44 7700 900123" /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy} disabled={!name.trim() || !good}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// SMS.to: send a text message, the people it can go to, and how the last ones arrived
export function SmsDetail({ initial, saved }: { initial: IntegrationSummary; saved: SmsPerson[] }) {
  const router = useRouter(), edit = useMay()("integrations:edit"), { formatRecent } = useDateTime();
  const [i, setI] = useState(initial);
  const [people, setPeople] = useState(saved);
  const [info, setInfo] = useState<SmsInfo | null>(null);
  const [to, setTo] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"send" | "read" | null>(null);
  const [person, setPerson] = useState<SmsPerson | "new" | null>(null);
  const at = `/api/management/integrations/${i.id}/sms`;

  useEffect(() => {
    if (!edit) return;
    let gone = false;
    void fetch(at).then(r => r.ok ? r.json() : null).then((x: SmsInfo | null) => { if (!gone && x) setInfo(x); }).catch(() => {});
    return () => { gone = true; };
  }, [at, edit]);
  async function read() {
    setBusy("read");
    const [res, checked] = await Promise.all([fetch(at).catch(() => null), fetch(`/api/management/integrations/${i.id}/devices`).then(r => r.ok ? r.json() as Promise<{ integration: IntegrationSummary }> : null).catch(() => null)]);
    if (res?.ok) setInfo(await res.json() as SmsInfo); else failed("Couldn't read the messages");
    if (checked) setI(checked.integration);
    setBusy(null);
  }

  async function savePeople(next: SmsPerson[]) {
    const res = await fetch(at, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ people: next }) }).catch(() => null);
    const json = await res?.json().catch(() => null) as { people?: SmsPerson[]; error?: string } | null;
    if (!res?.ok || !json?.people) { failed(json?.error ?? "Couldn't save"); return false; }
    setPeople(json.people);
    setTo(t => t.filter(x => !x.startsWith("p:") || json.people!.some(p => `p:${p.id}` === x)));
    return true;
  }
  async function send() {
    setBusy("send");
    const res = await fetch(at, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to, message }) }).catch(() => null);
    const json = await res?.json().catch(() => null) as { sent?: string[]; error?: string } | null;
    setBusy(null);
    if (!res?.ok || !json?.sent) { failed(json?.error ?? "The message wasn't sent"); return; }
    toast.success(`Sent to ${json.sent.join(", ")}`);
    setMessage("");
    void read();
  }

  const cards = [
    ...(edit ? [{ key: "send", node: (
      <form className={card} onSubmit={e => { e.preventDefault(); void send(); }}>
        <h2 className={heading}>Send a text message</h2>
        <SmsTo people={people.map(p => ({ id: `p:${p.id}`, name: p.name }))} to={to} onChange={setTo} />
        <Textarea aria-label="Message" rows={4} value={message} maxLength={SMS_LONGEST} onChange={e => setMessage(e.target.value)} placeholder="Message" />
        <div className="flex items-center justify-between gap-3"><span className="min-w-0 text-xs text-muted-foreground"><SmsCount text={message} to={to.length} /></span><Button type="submit" className="shrink-0" loading={busy === "send"} disabled={!to.length || !message.trim()}><Send className="mr-1.5 h-4 w-4" />Send</Button></div>
      </form>
    ) }] : []),
    { key: "people", node: (
      <div className={card}>
        <div className="flex items-center justify-between gap-2"><h2 className={heading}>People</h2>{edit && <Button variant="outline" size="sm" onClick={() => setPerson("new")}><Plus className="mr-1.5 h-4 w-4" />Add Person</Button>}</div>
        {people.length ? (
          <ul className="divide-y">
            {people.map(p => (
              <li key={p.id} className="flex items-center gap-1 py-1.5">
                <span className="min-w-0 flex-1"><span className="block text-sm font-medium wrap-anywhere">{p.name}</span><span className="block text-xs text-muted-foreground">{p.number}</span></span>
                {edit && <><Button variant="ghost" size="icon" onClick={() => setPerson(p)} aria-label={`Edit ${p.name}`} title="Edit"><Pencil className="h-4 w-4" /></Button><Button variant="ghost" size="icon" className="text-destructive" onClick={async () => { if (await savePeople(people.filter(x => x.id !== p.id))) toast.success(`Removed ${p.name}`); }} aria-label={`Remove ${p.name}`} title="Remove"><Trash2 className="h-4 w-4" /></Button></>}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted-foreground">Save a name and number once. Then choose them in flows, or say &ldquo;text Alex that dinner is ready&rdquo;, with {ANY_AI} connected.</p>}
      </div>
    ) },
    ...(edit && info && !info.error ? [{ key: "sent", node: (
      <div className={card}>
        <h2 className={heading}>Last messages</h2>
        {info.sent.length ? (
          <ul className="divide-y">
            {info.sent.map(m => { const s = smsState(m.status); return (
              <li key={m.id} className="flex flex-col gap-0.5 py-2">
                <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm"><span className={cn("min-w-0 font-medium", m.name ? "wrap-anywhere" : "whitespace-nowrap")}>{m.name ?? m.to}</span><span className={cn("shrink-0 text-xs", TONES[s.tone])}>{s.label}{m.at && ` · ${formatRecent(m.at)}`}</span></span>
                <span className="line-clamp-2 text-sm text-muted-foreground wrap-anywhere">{m.message}</span>
              </li>
            ); })}
          </ul>
        ) : <p className="text-sm text-muted-foreground">Nothing was sent yet</p>}
      </div>
    ) }] : []),
  ];

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href="/integrations" className={cn(buttonVariants({ variant: "outline" }), "max-md:hidden")}><ArrowLeft className="mr-1.5 h-4 w-4" />Back</Link>
        <h1 className={cn(pageTitle, "min-w-0 wrap-break-word")}>{i.name}</h1>
        <span className="text-sm text-muted-foreground max-xl:order-last max-xl:w-full"><span className="mr-1.5"><StatusPill status={i.status} /></span>{info?.balance ? `${info.balance} left` : i.status === "connected" ? i.statusMessage : ""}{i.sender ? ` · from ${i.sender}` : ""} · <a href="https://sms.to/app#/add-funds" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand hover:underline">Add credit <ExternalLink className="h-3 w-3" /></a></span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {edit && <Button variant="outline" onClick={read} loading={busy === "read"}><RefreshCw className="mr-1.5 h-4 w-4" />Check</Button>}
          <IntegrationActions integration={i} onSaved={g => { setI(g.integration); router.refresh(); void read(); }} />
        </div>
      </div>
      {(info?.error ?? (i.status === "error" && i.statusMessage)) && <p className="mb-3 text-sm text-destructive">{info?.error ?? i.statusMessage}</p>}
      <Pack cards={cards} />
      {person && <PersonDialog person={person === "new" ? undefined : person} onClose={() => setPerson(null)} onSave={p => savePeople(people.some(x => x.id === p.id) ? people.map(x => x.id === p.id ? p : x) : [...people, p])} />}
    </>
  );
}
