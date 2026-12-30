"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useMay } from "@/components/AccessProvider";
import { TopButton } from "@/components/ui/page-top";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { IntegrationForm } from "@/components/integrations/IntegrationForm";
import { failed } from "@/components/integrations/device-ui";
import { MoreMenu } from "@/components/ui/more-menu";
import { readPage } from "@/lib/page-memory";
import { cn } from "@/lib/utils";
import { ANOTHER, isDeviceless, providerInfo, type IntegrationDevices, type IntegrationSummary } from "@/lib/integrations/types";

// The buttons of a header line: icons until the words fit too
export const COMPACT = { button: "max-[112rem]:h-9 max-[112rem]:w-9 max-[112rem]:px-0 max-md:h-9 max-md:w-9 max-md:px-0", icon: "h-4 w-4 min-[112rem]:mr-1.5", text: "max-[112rem]:hidden" };

const ACCOUNTS = ["shelly", "tuya", "roborock", "spotify"];   // reached through an account at their maker

// Another account (server, broker…) of an integration. top: on the page that lists them, whose main button it is. added: those there are, for its name
export function AddAnother({ added, top }: { added: IntegrationSummary[]; top?: boolean }) {
  const edit = useMay()("integrations:edit");
  const [open, setOpen] = useState(false);
  const [forms, setForms] = useState(0);
  const { provider } = added[0], noun = ANOTHER[provider];
  if (!edit || !noun) return null;
  return (
    <>
      {top ? <TopButton icon={Plus} label={`Add ${noun}`} primary onClick={() => { setForms(n => n + 1); setOpen(true); }} />
        : <Button variant="outline" onClick={() => { setForms(n => n + 1); setOpen(true); }} aria-label={`Add ${noun}`} title={`Add ${noun}`} className={COMPACT.button}><Plus className={COMPACT.icon} /><span className={COMPACT.text}>Add {noun}</span></Button>}
      <IntegrationForm key={forms} open={open} onOpenChange={setOpen} added={added} start={provider} />
    </>
  );
}

// Back from one of an integration: to the Integrations page or, with several of it, to their list. The phone's title bar
// reads data-up (MobileShell)
export function BackFrom({ integration: i, alone }: { integration: IntegrationSummary; alone: boolean }) {
  return <Link href={alone ? "/integrations" : `/integrations/${i.provider}`} data-up={alone ? undefined : providerInfo(i.provider)?.label} className={cn(buttonVariants({ variant: "outline" }), "max-md:hidden")}><ArrowLeft className="h-4 w-4 mr-1.5" />Back</Link>;
}

// alone: the only one of its integration, so another is added here. Edit and Remove for an integration: on its own page, and on its device's page when it has just one (the Integrations
// list opens that page directly)
export function IntegrationActions({ integration: i, alone, onSaved }: { integration: IntegrationSummary; alone?: boolean; onSaved: (g: IntegrationDevices) => void }) {
  const may = useMay();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [forms, setForms] = useState(0);   // each opening starts from what is saved, never from an earlier try
  const [removing, setRemoving] = useState(false);
  const [adding, setAdding] = useState(false), noun = alone && ANOTHER[i.provider];
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    const res = await fetch(`/api/management/integrations/${i.id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) await readPage("integrations");
    setBusy(false);
    if (!res?.ok) { failed("Couldn't remove the integration"); return; }
    toast.success(`Removed ${i.name}`);
    router.push("/integrations");
    router.refresh();
  }

  if (!may("integrations:edit")) return null;
  return (
    <>
      <MoreMenu of={i.name} items={[
        ...(noun ? [{ label: `Add ${noun}`, icon: Plus, onSelect: () => { setForms(n => n + 1); setAdding(true); } }] : []),
        { label: "Edit", icon: Pencil, onSelect: () => { setForms(n => n + 1); setEditing(true); } },
        { label: "Remove", icon: Trash2, onSelect: () => setRemoving(true), bad: true },
      ]} />

      {noun && <IntegrationForm key={`add ${forms}`} open={adding} onOpenChange={setAdding} added={[i]} start={i.provider} />}
      <IntegrationForm key={forms} open={editing} onOpenChange={setEditing} editing={i} onSaved={onSaved} />

      <Dialog open={removing} onOpenChange={setRemoving}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove {i.name}?</DialogTitle>
            <DialogDescription>Tiberius forgets this connection and its saved credentials{i.provider === "broadlink" ? " and learned buttons" : ""}. {i.provider === "companion" ? <>The buttons made with it stop working. Companion itself isn&apos;t changed.</> : isDeviceless(i.provider) ? <>Your {providerInfo(i.provider)?.label} account isn&apos;t changed.</> : ACCOUNTS.includes(i.provider) ? <>The devices and the {providerInfo(i.provider)?.label} account aren&apos;t changed.</> : i.provider === "rtsp" ? <>All its cameras leave Tiberius. The cameras themselves aren&apos;t changed.</> : i.provider === "esphome" ? <>All its devices leave Tiberius. The devices themselves aren&apos;t changed.</> : i.provider === "matter" ? <>Its devices leave Tiberius and stay in their other homes, such as Apple Home.</> : <>The devices aren&apos;t changed.</>}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(false)}>Cancel</Button>
            <Button variant="destructive" onClick={remove} loading={busy}>Remove Integration</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
