"use client";

import { useState } from "react";
import Link from "next/link";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { WebAnswer, type WebAnswered } from "@/components/integrations/WebAnswer";
import { PickMenu } from "@/components/automations/PickMenu";
import { Field, TextWithValues, type Params } from "@/components/automations/card-inputs";
import type { Catalog } from "@/lib/automations/flow-types";
import { VERBS, valuesIn } from "@/lib/integrations/rest-types";

type Texts = Omit<React.ComponentProps<typeof TextWithValues>, "label" | "rows" | "maxLength">;
const WRITTEN = "", ALL = "";

// "Send a web request": one a REST service has saved, one written here for that service, or to any address. What comes back
// can be used by the cards after it
export function WebRequestInput({ catalog, params, set, withValues }: { catalog: Catalog | null; params: Params; set: (p: Params) => void; withValues: (field: "url" | "body") => Texts }) {
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<WebAnswered | null>(null);
  const services = catalog?.services ?? [], service = services.find(s => s.id === params.service), saved = !!params.request, take = String(params.take ?? "");
  const found = answer?.ok ? valuesIn(answer.text) : [], ready = saved || (service ? !!params.method : /^https?:\/\/[^\s/]+/i.test(String(params.url ?? "")));
  const pick = (id: number) => {
    const s = services.find(x => x.id === id);
    setAnswer(null);
    set(s ? { service: id, request: s.requests[0]?.id, ...(s.requests.length ? { method: undefined, url: undefined, body: undefined, values: undefined } : { method: "POST", url: "", body: "" }) } : { service: undefined, request: undefined, method: "POST", url: "", body: "" });
  };

  async function send() {
    setBusy(true);
    const res = await fetch("/api/automations/flows/request", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...params, take: undefined }) }).catch(() => null);
    const json = await res?.json().catch(() => null) as WebAnswered & { error?: string } | null;
    setBusy(false);
    if (res?.ok && json) setAnswer(json);
    else { setAnswer(null); toast.error(json?.error ?? "It wasn't sent", { duration: 15000, closeButton: true }); }
  }

  return (
    <>
      {(services.length > 0 || !!params.service) && (
        <Field label="To">
          <PickMenu label="To" value={(params.service as number | undefined) ?? 0} items={[{ value: 0, label: "Any address", first: true }, ...services.map(s => ({ value: s.id, label: s.name }))]} onChange={pick} placeholder={catalog ? "A removed service" : "Reading…"} />
        </Field>
      )}
      {!!service && service.requests.length > 0 && (
        <Field label="Request">
          <PickMenu label="Request" value={String(params.request ?? WRITTEN)} items={[{ value: WRITTEN, label: "Write it here", first: true }, ...service.requests.map(r => ({ value: r.id, label: r.name }))]} placeholder="A removed request"
            onChange={(id: string) => { setAnswer(null); set(id ? { request: id, method: undefined, url: undefined, body: undefined, values: undefined } : { request: undefined, method: "POST", url: "", body: "" }); }} />
        </Field>
      )}
      {!saved && (
        <>
          <Field label="Method"><Segmented full value={String(params.method ?? "")} options={VERBS.map(m => ({ value: m, label: m }))} onChange={method => set({ method })} /></Field>
          {service ? <TextWithValues label="Path" hint={`What follows ${service.url}`} rows={2} maxLength={2000} placeholder="/api/start" {...withValues("url")} />
            : <TextWithValues label="Address" hint={catalog && !services.length ? <>A service with a sign-in is saved once under <Link href="/integrations" className="font-medium text-brand hover:underline">Integrations → REST</Link>.</> : undefined} rows={2} maxLength={2000} placeholder="http://192.0.2.10/api/start" {...withValues("url")} />}
          {params.method !== "GET" && <TextWithValues label="What to send" hint="JSON is sent as JSON, anything else as text." rows={4} maxLength={5000} placeholder={'{"on": true}'} {...withValues("body")} />}
        </>
      )}
      <Button variant="outline" className="self-start" onClick={send} loading={busy} disabled={!ready}><Send className="mr-1.5 h-4 w-4" />Send It Now</Button>
      {answer && <WebAnswer answer={answer} />}
      {(found.length > 0 || !!take) && (
        <Field label="Use of the answer" hint="The cards after this one can use it: Insert a value… → The answer.">
          <PickMenu label="Use of the answer" value={take} items={[{ value: ALL, label: "All of it", first: true }, ...(take && !found.some(v => v.path === take) ? [{ value: take, label: take }] : []), ...found.map(v => ({ value: v.path, label: v.path, note: v.value.slice(0, 40) }))]} onChange={(path: string) => set({ take: path || undefined })} placeholder="All of it" />
        </Field>
      )}
    </>
  );
}

