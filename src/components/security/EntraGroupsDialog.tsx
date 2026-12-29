"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RowsSkeleton } from "@/components/ui/skeleton";
import { AccessChooser } from "@/components/security/AccessChooser";
import { toggled } from "@/components/security/GroupsTab";
import { FIRST_ACCESS, WIDE } from "@/components/security/UsersTab";
import { keysOf } from "@/lib/permissions";

interface DirectoryGroup { oid: string; name: string; description: string | null }

// Groups of the directory that aren't here yet: tick them, then choose what their members may do; those come along as users
export function EntraGroupsDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [groups, setGroups] = useState<DirectoryGroup[] | null>(null);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [access, setAccess] = useState(FIRST_ACCESS);
  const [step, setStep] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    let live = true;
    fetch("/api/configuration/groups/entra").catch(() => null).then(async r => {
      const d = await r?.json().catch(() => null);
      if (!live) return;
      if (!r?.ok || !d) { toast.error(d?.error ?? "Couldn't read the groups", { duration: 15000, closeButton: true }); close.current(); return; }
      setGroups(d.groups);
    });
    return () => { live = false; };
  }, []);

  async function add() {
    setBusy(true);
    const picked = groups!.filter(g => chosen.includes(g.oid)).map(g => ({ oid: g.oid, name: g.name }));
    let count = 0, members = 0;
    // The API takes up to 50 groups per request. What was added before a failure stays, and shows in the list
    for (let i = 0; i < picked.length; i += 50) {
      const r = await fetch("/api/configuration/groups/entra", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ groups: picked.slice(i, i + 50), access }) }).catch(() => null);
      const d = await r?.json().catch(() => null);
      if (!r?.ok || !d) { toast.error(d?.error ?? "Couldn't add the groups", { duration: 15000, closeButton: true }); setBusy(false); onDone(); return; }
      count += d.count; members += d.members;
    }
    setBusy(false);
    onDone();
    toast.success(`Added ${count} group${count === 1 ? "" : "s"} with ${members} user${members === 1 ? "" : "s"}`);
    onClose();
  }

  const q = query.trim().toLowerCase();
  const shown = (groups ?? []).filter(g => !q || g.name.toLowerCase().includes(q));
  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className={step === 2 ? WIDE : "max-w-lg"}>
        <DialogHeader>
          <DialogTitle>{step === 1 ? "Add groups from Entra ID" : `Access for ${chosen.length} new group${chosen.length === 1 ? "" : "s"}`}</DialogTitle>
          <DialogDescription>{step === 1 ? "Their members can sign in with Microsoft. Who is in a group stays up to Entra ID." : groups?.filter(g => chosen.includes(g.oid)).map(g => g.name).join(", ")}</DialogDescription>
        </DialogHeader>
        {!groups ? <RowsSkeleton rows={4} /> : step === 2 ? <AccessChooser value={access} onChange={setAccess} /> : (
          <div className="flex flex-col gap-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" aria-label="Search groups" placeholder="Search" value={query} onChange={e => setQuery(e.target.value)} className="pl-9" />
            </div>
            <div className="max-h-64 divide-y overflow-y-auto rounded-lg border">
              {shown.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{groups.length ? "No Results" : "Every group is already here"}</p>}
              {shown.map(g => (
                <label key={g.oid} className="flex cursor-pointer items-center gap-2.5 px-3 py-2 transition-colors hover:bg-accent/50">
                  <input type="checkbox" checked={chosen.includes(g.oid)} onChange={() => setChosen(c => toggled(c, g.oid))} className="h-4 w-4 shrink-0 rounded accent-primary" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium wrap-break-word">{g.name}</span>
                    {g.description && <span className="block text-xs wrap-break-word text-muted-foreground">{g.description}</span>}
                  </span>
                </label>
              ))}
            </div>
          </div>
        )}
        <DialogFooter>
          {step === 1 ? (
            <>
              <Button variant="outline" onClick={onClose}>Cancel</Button>
              <Button onClick={() => setStep(2)} disabled={!chosen.length}>Next: access<ArrowRight className="ml-1.5 h-4 w-4" /></Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => setStep(1)} disabled={busy}><ArrowLeft className="mr-1.5 h-4 w-4" />Back</Button>
              <Button onClick={add} disabled={!keysOf(access).length} loading={busy}>{chosen.length > 1 ? `Add ${chosen.length} Groups` : "Add Group"}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
