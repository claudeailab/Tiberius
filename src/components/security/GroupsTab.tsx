"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { TabActions } from "@/components/ui/tab-card";
import { SecurityRow, SourceChip } from "@/components/security/rows";
import { AccessChooser } from "@/components/security/AccessChooser";
import { AccessChip, FIRST_ACCESS, WIDE } from "@/components/security/UsersTab";
import type { Access } from "@/lib/permissions";
import { save } from "@/lib/instant-save";
import { useLast } from "@/lib/use-last";

export interface Group { id: number; number: number; name: string; description: string | null; access: Access; userCount: number; entra: boolean }

export const members = (g: Group) => `${g.userCount} user${g.userCount === 1 ? "" : "s"}`;
export const toggled = (list: string[], key: string) => list.includes(key) ? list.filter(k => k !== key) : [...list, key];

export function GroupsTab({ groups, add, onChanged }: { groups: Group[]; add: React.ReactNode; onChanged: () => void }) {
  const [editing, setEditing] = useState<Group | null>(null);
  const [removing, setRemoving] = useState<Group | null>(null);
  return (
    <>
      <TabActions><div className="max-md:hidden">{add}</div></TabActions>
      {groups.length === 0 ? <div className="p-4"><EmptyState icon={ShieldCheck} title="No groups yet" description="A group gives everyone in it the same access, on top of their own." /></div> : (
        <div className="divide-y">
          {groups.map(g => (
            <SecurityRow key={g.id} noun="group" name={g.name} line={[members(g), g.description].filter(Boolean).join(" · ")} page={`/security/groups/${g.number}`}
              chips={<><SourceChip entra={g.entra} /><AccessChip access={g.access} none /></>}
              onEdit={() => setEditing(g)} onRemove={() => setRemoving(g)} />
          ))}
        </div>
      )}
      {editing && <GroupDialog group={editing} onClose={() => setEditing(null)} onDone={onChanged} />}
      <RemoveGroupDialog group={removing} onClose={() => setRemoving(null)} onRemoved={onChanged} />
    </>
  );
}

// A new local group, or a group's details: an Entra ID group keeps the name and members it has there
export function GroupDialog({ group, onClose, onDone }: { group?: Group; onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({ name: group?.name ?? "", description: group?.description ?? "", access: group?.access ?? FIRST_ACCESS });
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    const ok = await save(`/api/configuration/groups${group ? `?id=${group.id}` : ""}`, { name: form.name.trim(), description: form.description.trim(), access: form.access }, group ? "PUT" : "POST");
    setBusy(false);
    if (!ok) return;
    toast.success(group ? "Group updated" : "Group added");
    onClose();
    onDone();
  }

  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className={WIDE}>
        <DialogHeader>
          <DialogTitle>{group?.name ?? "Add local group"}</DialogTitle>
          {group?.entra && <DialogDescription>{members(group)} · its name and members come from Entra ID, read every hour and at each sign-in</DialogDescription>}
        </DialogHeader>
        <form onSubmit={e => { e.preventDefault(); if (form.name.trim()) submit(); }} className="flex flex-col gap-4">
          <div className="grid gap-x-3 gap-y-4 md:grid-cols-2">
          {!group?.entra && <Label className="flex flex-col gap-1.5">Name<Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} maxLength={255} /></Label>}
          <Label className="flex flex-col gap-1.5">Description<Input value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} maxLength={500} placeholder="Optional" /></Label>
          </div>
          <AccessChooser value={form.access} onChange={access => setForm(f => ({ ...f, access }))} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!form.name.trim()} loading={busy}>{group ? "Save" : "Add Group"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RemoveGroupDialog({ group: removing, onClose, onRemoved }: { group: Group | null; onClose: () => void; onRemoved: () => void }) {
  const [busy, setBusy] = useState(false);
  const group = useLast(removing);
  async function remove() {
    if (!group) return;
    setBusy(true);
    const ok = await save(`/api/configuration/groups?id=${group.id}`, undefined, "DELETE");
    setBusy(false);
    if (!ok) return;
    onClose();
    onRemoved();
  }
  return (
    <Dialog open={!!removing} onOpenChange={o => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Remove {group?.name}?</DialogTitle></DialogHeader>
        <p className="text-sm">
          {group?.entra ? "Its members lose what it opens; those with no other access leave the list. The group in Entra ID isn't changed, and you can add it again."
            : "The people in it lose what it opens. This can't be undone."}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant="destructive" onClick={remove} loading={busy}>Remove Group</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
