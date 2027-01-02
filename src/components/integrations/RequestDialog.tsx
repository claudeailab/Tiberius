"use client";

import { useState } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/integrations/IntegrationForm";
import { WebAnswer, type WebAnswered } from "@/components/integrations/WebAnswer";
import { failed } from "@/components/integrations/device-ui";
import { VERBS, newRequestId, type RestRequest } from "@/lib/integrations/rest-types";

// One request of a REST service: its name, and what is sent where. It can be tried before it is saved
export function RequestDialog({ id, url, request, onSave, onSent, onClose }: { id: number; url: string; request?: RestRequest; onSave: (r: RestRequest) => Promise<boolean>; onSent: () => void; onClose: () => void }) {
  const [r, setR] = useState<RestRequest>(() => request ?? { id: newRequestId(), name: "", method: "POST", path: "", body: "" });
  const [headers, setHeaders] = useState(!!request?.headers);
  const [busy, setBusy] = useState<"save" | "send" | null>(null);
  const [answer, setAnswer] = useState<WebAnswered | null>(null);
  const set = (p: Partial<RestRequest>) => setR(x => ({ ...x, ...p }));

  async function save() {
    setBusy("save");
    const done = await onSave({ ...r, name: r.name.trim(), body: r.method === "GET" ? undefined : r.body || undefined, headers: r.headers?.trim() || undefined });
    setBusy(null);
    if (done) onClose();
  }
  async function send() {
    setBusy("send");
    const res = await fetch(`/api/management/integrations/${id}/requests`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ request: { ...r, name: r.name.trim() || "Try" } }) }).catch(() => null);
    const json = await res?.json().catch(() => null) as WebAnswered & { error?: string } | null;
    setBusy(null);
    if (res?.ok && json) setAnswer(json); else { setAnswer(null); failed(json?.error ?? "It wasn't sent"); }
    onSent();
  }

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{request ? `Edit ${request.name}` : "Add Request"}</DialogTitle>
          <DialogDescription>It becomes a button for flows, scenes, dashboards and voice.</DialogDescription>
        </DialogHeader>
        <form className="flex min-w-0 flex-col gap-4" onSubmit={e => { e.preventDefault(); void save(); }}>
          <Field label="Name"><Input value={r.name} maxLength={100} onChange={e => set({ name: e.target.value })} placeholder="Start the backup" /></Field>
          <div className="flex min-w-0 flex-col gap-1.5"><span className="text-sm font-medium">Method</span><Segmented full value={r.method} options={VERBS.map(m => ({ value: m, label: m }))} onChange={method => set({ method })} /></div>
          <Field label="Path" hint={`What follows ${url}`}><Input value={r.path} maxLength={2000} autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={e => set({ path: e.target.value })} placeholder="/api/start" /></Field>
          {r.method !== "GET" && <Field label="What to send" hint="JSON is sent as JSON, anything else as text. Leave empty to send nothing."><Textarea rows={3} value={r.body ?? ""} maxLength={5000} spellCheck={false} onChange={e => set({ body: e.target.value })} placeholder={'{"on": true}'} /></Field>}
          {headers ? <Field label="Headers" hint="One on each line, as Name: value. The sign-in is added by itself."><Textarea rows={2} value={r.headers ?? ""} maxLength={3000} spellCheck={false} onChange={e => set({ headers: e.target.value })} placeholder="Accept: application/json" /></Field>
            : <button type="button" onClick={() => setHeaders(true)} className="self-start text-sm font-medium text-brand hover:underline">Add headers</button>}
          {answer && <WebAnswer answer={answer} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={send} loading={busy === "send"} disabled={busy === "save"}><Send className="mr-1.5 h-4 w-4" />Send It Now</Button>
            <Button type="submit" loading={busy === "save"} disabled={!r.name.trim() || busy === "send"}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
