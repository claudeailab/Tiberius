"use client";

// A group on a phone (/security/groups/[id]): every change is saved the moment it is made. From md it is edited in
// a dialog (GroupDialog)
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ListSection, ListRow, ListField } from "@/components/ui/inset-list";
import { AccessChooser } from "@/components/security/AccessChooser";
import { members, RemoveGroupDialog, type Group } from "@/components/security/GroupsTab";
import { save, goUp } from "@/lib/instant-save";

export function GroupSettings({ group }: { group: Group }) {
  const router = useRouter();
  const [form, setForm] = useState({ name: group.name, description: group.description ?? "", access: group.access });
  const [removing, setRemoving] = useState(false);
  const saved = useRef(form);

  async function put(next: typeof form) {
    setForm(next);
    const body = { name: next.name, description: next.description, access: next.access };
    if (await save(`/api/configuration/groups?id=${group.id}`, body, "PUT")) { saved.current = next; router.refresh(); }
    else setForm(saved.current);
  }

  function commitText(key: "name" | "description") {
    const value = form[key].trim();
    if (key === "name" && !value) { setForm(f => ({ ...f, name: saved.current.name })); return; }
    if (value === saved.current[key]) { setForm(f => ({ ...f, [key]: value })); return; }
    put({ ...form, [key]: value });
  }

  return (
    <>
      <ListSection footer={`${members(group)}${group.entra ? ". Its name and members come from Entra ID, read every hour and at each sign-in." : ""}`}>
        {group.entra ? <ListRow label="Name" value={group.name} /> : <ListField label="Name" maxLength={255} value={form.name} onChange={v => setForm(f => ({ ...f, name: v }))} onCommit={() => commitText("name")} />}
        <ListField label="Description" maxLength={500} placeholder="Optional" value={form.description} onChange={v => setForm(f => ({ ...f, description: v }))} onCommit={() => commitText("description")} />
      </ListSection>
      <div className="mb-8"><AccessChooser value={form.access} onChange={access => put({ ...form, access })} /></div>
      <ListSection>
        <ListRow label={<span className="block text-center">Remove Group</span>} tone="destructive" onClick={() => setRemoving(true)} />
      </ListSection>
      <RemoveGroupDialog group={removing ? group : null} onClose={() => setRemoving(false)} onRemoved={() => goUp(router, "/security?tab=groups")} />
    </>
  );
}
