"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Trash2, Variable } from "lucide-react";
import { toast } from "sonner";
import { Field, ValueInput } from "@/components/automations/card-inputs";
import { ConfigurationTop } from "@/components/automations/ConfigurationTop";
import { paged } from "@/components/paged";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { ListTile } from "@/components/ui/inset-list";
import { TopButton } from "@/components/ui/page-top";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import type { VariableShown } from "@/lib/automations/memory";
import { cardGrid } from "@/lib/ui-conventions";
import { useServerState } from "@/lib/use-server-state";

const isOnOff = (v: VariableShown) => [...v.words, v.value ?? "off"].every(w => /^(on|off)$/i.test(w));

async function send(method: "POST" | "PUT" | "DELETE", body: { name: string; value?: string }): Promise<boolean> {
  const res = await fetch("/api/automations/variables", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (res?.ok) return true;
  toast.error((await res?.json().catch(() => null) as { error?: string } | null)?.error ?? `Couldn't ${method === "DELETE" ? "delete" : "save"} the variable`, { duration: 15000, closeButton: true });
  return false;
}

// Configuration → Variables: every value the flows keep, what it is now, and the flows that name it
function VariablesPage({ variables: initial }: { variables: VariableShown[] }) {
  const router = useRouter();
  const [variables, setVariables] = useServerState(initial);
  const [open, setOpen] = useState<VariableShown | "new" | null>(null);
  const [deleting, setDeleting] = useState<VariableShown | null>(null);
  const [busy, setBusy] = useState(false);
  const show = (name: string, value: string | undefined) => setVariables(list => list.map(v => v.name === name ? { ...v, value } : v));

  async function flip(v: VariableShown, on: boolean) {
    show(v.name, on ? "on" : "off");
    if (!await send("PUT", { name: v.name, value: on ? "on" : "off" })) show(v.name, v.value);
  }
  async function remove(v: VariableShown) {
    setBusy(true);
    if (await send("DELETE", { name: v.name })) toast.success(`Deleted ${v.name}`);
    setBusy(false);
    setDeleting(null);
    router.refresh();
  }

  return (
    <>
      <ConfigurationTop open="Variables" actions={<TopButton icon={Plus} label="Add Variable" primary tight onClick={() => setOpen("new")} />} />
      {variables.length > 0 && <p className="-mt-1 mb-4 text-sm text-muted-foreground">Switches, numbers and words of your own that no device has, such as Guest mode. Flows check and change them.</p>}
      {variables.length ? (
        <ul className={cardGrid}>
          {variables.map(v => (
            <li key={v.name} className="ui-card relative flex min-w-0 flex-col gap-2 rounded-xl border border-edge bg-card px-3 py-2.5 shadow-xs transition-colors hover:bg-accent/40">
              <div className="flex items-center gap-2.5">
                <ListTile icon={Variable} />
                <span className="min-w-0 flex-1">
                  <button type="button" onClick={() => setOpen(v)} title="Change" className="block w-full text-left font-medium wrap-break-word after:absolute after:inset-0 after:rounded-xl">{v.name}</button>
                  <span className="block text-xs text-muted-foreground wrap-anywhere">{v.value === undefined ? "Never set: off, and 0" : isOnOff(v) ? v.value.toLowerCase() === "on" ? "On" : "Off" : v.value || "Empty"}</span>
                </span>
                {!v.flows.length && <Button variant="ghost" size="icon" className="relative z-10 shrink-0 text-destructive" onClick={() => setDeleting(v)} aria-label={`Delete ${v.name}`} title="Delete"><Trash2 className="h-4 w-4" /></Button>}
                {isOnOff(v) ? <Switch className="relative z-10" checked={v.value?.toLowerCase() === "on"} onCheckedChange={on => flip(v, on)} aria-label={`${v.name}: on`} /> : <Pencil aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />}
              </div>
              <p className="mt-auto text-xs text-muted-foreground wrap-anywhere">{v.flows.length ? `In ${new Intl.ListFormat("en").format(v.flows)}` : "Not in a flow yet"}</p>
            </li>
          ))}
        </ul>
      ) : <EmptyState icon={Variable} title="No variables yet" description="A variable is a switch of your own that isn't a device. Make one called Guest mode, and let the flow that turns everything off at night check first that it is off. Flows can also count with one, or keep a word." action={<Button onClick={() => setOpen("new")}><Plus className="mr-1.5 h-4 w-4" />Add Variable</Button>} />}
      {open && <VariableDialog of={open === "new" ? undefined : open} onSaved={() => router.refresh()} onClose={() => setOpen(null)} />}
      {deleting && <ConfirmDialog open onOpenChange={o => { if (!o) setDeleting(null); }} title={`Delete ${deleting.name}?`} description="No flow uses it." action="Delete Variable" busy={busy} onConfirm={() => remove(deleting)} />}
    </>
  );
}

function VariableDialog({ of, onSaved, onClose }: { of?: VariableShown; onSaved: () => void; onClose: () => void }) {
  const [name, setName] = useState(of?.name ?? ""), [value, setValue] = useState(of?.value ?? "off"), [busy, setBusy] = useState(false);
  const word = value.toLowerCase(), [other, setOther] = useState(!/^(on|off)$/i.test(value)), more = (of?.words ?? []).some(w => !/^(on|off)$/i.test(w));
  async function save() {
    setBusy(true);
    const saved = await send(of ? "PUT" : "POST", { name: name.trim(), value: value.trim() });
    setBusy(false);
    if (!saved) return;
    toast.success(`Saved ${name.trim()}`);
    onSaved();
    onClose();
  }
  return (
    <Dialog open onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{of?.name ?? "Add Variable"}</DialogTitle>
          <DialogDescription>{of ? "A flow that starts when it changes starts now too." : "Give it a name and what it is now: on or off, a number or a word."}</DialogDescription>
        </DialogHeader>
        <form id="variable" onSubmit={e => { e.preventDefault(); if (!busy && name.trim() && value.trim()) save(); }} className="flex flex-col gap-4">
          {!of && <Field label="Name"><Input autoFocus aria-label="Name" value={name} maxLength={50} placeholder="Guest mode" onChange={e => setName(e.target.value.replace(/[{}]/g, ""))} /></Field>}
          <Field label="Value">
            {/* The words its flows use are chosen from; without any it is on or off, or what is typed */}
            {more ? <ValueInput v={{ key: name, label: name, kind: "text", value: of?.value ?? "", options: of!.words.map(w => ({ value: w, label: w })) }} op="is" value={value} said={{}} onChange={setValue} /> : (
              <span className="flex flex-col items-start gap-2">
                <Segmented value={other ? "other" : word} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }, { value: "other", label: "Number or text" }]} onChange={x => { setOther(x === "other"); setValue(x === "other" ? "" : x); }} />
                {other && <Input aria-label="Number or text" autoFocus value={value} maxLength={255} placeholder="0" onChange={e => setValue(e.target.value)} />}
              </span>
            )}
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="variable" loading={busy} disabled={!name.trim() || !value.trim()}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export const VariablesScreen = paged("variables", VariablesPage, "Variables");
