"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Boxes, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { GroupDialog } from "@/components/automations/GroupDialog";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { notThere, type DeviceGroup } from "@/lib/automations/device-groups";
import { cardGrid, pageTitle } from "@/lib/ui-conventions";

export type GroupShown = DeviceGroup & { devices: string[]; gone: number; flows: string[] };

// Flows → Groups: a name and any devices, used by every flow that names it
export function GroupsPage({ groups }: { groups: GroupShown[] }) {
  const router = useRouter();
  const [open, setOpen] = useState<GroupShown | "new" | null>(null);
  const [deleting, setDeleting] = useState<GroupShown | null>(null);
  const [busy, setBusy] = useState(false);
  const back = () => (window.history.length > 1 ? router.back() : router.push("/flows"));

  async function remove(g: GroupShown) {
    setBusy(true);
    const res = await fetch(`/api/automations/groups/${g.id}`, { method: "DELETE" }).catch(() => null);
    const json = await res?.json().catch(() => null) as { error?: string } | null;
    setBusy(false);
    setDeleting(null);
    if (res?.ok) toast.success(`Deleted ${g.name}`); else toast.error(json?.error ?? "Couldn't delete the group", { duration: 15000, closeButton: true });
    router.refresh();
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button variant="outline" onClick={back} className="max-md:hidden"><ArrowLeft className="mr-1.5 h-4 w-4" />Back</Button>
        <h1 className={pageTitle}>Groups</h1>
        <span className="text-sm text-muted-foreground max-sm:order-last max-sm:w-full">Your devices together, for any flow</span>
        {groups.length > 0 && <Button onClick={() => setOpen("new")} aria-label="Add Group" className="ml-auto max-sm:h-9 max-sm:w-9 max-sm:px-0"><Plus className="h-4 w-4 sm:mr-1.5" /><span className="max-sm:hidden">Add Group</span></Button>}
      </div>
      {groups.length ? (
        <ul className={cardGrid}>
          {groups.map(g => (
            <li key={g.id} className="ui-card relative flex min-w-0 flex-col gap-2 rounded-xl border border-edge bg-card px-3 py-2.5 shadow-xs transition-colors hover:bg-accent/40">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-brand"><Boxes className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1">
                  <button type="button" onClick={() => setOpen(g)} title="Change" className="block w-full text-left font-medium wrap-break-word after:absolute after:inset-0 after:rounded-xl">{g.name}</button>
                  <span className="block text-xs text-muted-foreground">{g.members.length} device{g.members.length === 1 ? "" : "s"}</span>
                </span>
                <Pencil aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
                {!g.flows.length && <Button variant="ghost" size="icon" className="relative z-10 shrink-0 text-destructive" onClick={() => setDeleting(g)} aria-label={`Delete ${g.name}`} title="Delete"><Trash2 className="h-4 w-4" /></Button>}
              </div>
              <p className="text-sm wrap-anywhere">{[...g.devices, ...notThere(g.gone)].join(", ")}</p>
              <p className="mt-auto text-xs text-muted-foreground wrap-anywhere">{g.flows.length ? `In ${new Intl.ListFormat("en").format(g.flows)}` : "Not in a flow yet"}</p>
            </li>
          ))}
        </ul>
      ) : <EmptyState icon={Boxes} title="No groups yet" description="Give a group a name and choose any of your devices. Your flows can then check all of them, or control them, in one card." action={<Button onClick={() => setOpen("new")}><Plus className="mr-1.5 h-4 w-4" />Add Group</Button>} />}
      {open && <GroupDialog group={open === "new" ? undefined : open} onSaved={g => { toast.success(`Saved ${g.name}`); router.refresh(); }} onClose={() => setOpen(null)} />}
      {deleting && <ConfirmDialog open onOpenChange={o => { if (!o) setDeleting(null); }} title={`Delete ${deleting.name}?`} description="Its devices stay as they are." action="Delete Group" busy={busy} onConfirm={() => remove(deleting)} />}
    </>
  );
}
