"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Globe, Pencil, Plus, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useMay } from "@/components/AccessProvider";
import { useDateTime } from "@/components/DateTimeProvider";
import { IntegrationActions } from "@/components/integrations/IntegrationActions";
import { RequestDialog } from "@/components/integrations/RequestDialog";
import { StatusPill } from "@/components/integrations/StatusPill";
import { failed } from "@/components/integrations/device-ui";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import type { RestInfo, RestRequest } from "@/lib/integrations/rest-types";
import type { IntegrationSummary } from "@/lib/integrations/types";
import { useLive } from "@/lib/live-client";
import { cardGrid, pageTitle } from "@/lib/ui-conventions";
import { cn } from "@/lib/utils";

// A REST service: its requests, each with a button that sends it, and how it went the last time
export function RestDetail({ initial, info, alone }: { initial: IntegrationSummary; info: RestInfo; alone: boolean }) {
  const router = useRouter(), edit = useMay()("integrations:edit"), { formatRecent } = useDateTime();
  const [i, setI] = useState(initial);
  const [{ requests, last }, setInfo] = useState(info);
  const [open, setOpen] = useState<RestRequest | "new" | null>(null);
  const [deleting, setDeleting] = useState<RestRequest | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const at = `/api/management/integrations/${i.id}/requests`;
  useLive("devices", m => { if (m.integration.id === initial.id) setI(m.integration); });

  const read = async () => { const res = await fetch(at).catch(() => null); if (res?.ok) setInfo(await res.json() as RestInfo); };
  async function put(next: RestRequest[]) {
    const res = await fetch(at, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requests: next }) }).catch(() => null);
    const json = await res?.json().catch(() => null) as RestInfo & { error?: string } | null;
    if (!res?.ok || !json) { failed(json?.error ?? "Couldn't save the request"); return false; }
    setInfo(json);
    return true;
  }
  async function save(r: RestRequest) {
    const done = await put(requests.some(x => x.id === r.id) ? requests.map(x => x.id === r.id ? r : x) : [...requests, r]);
    if (done) toast.success(`Saved ${r.name}`);
    return done;
  }
  async function remove(r: RestRequest) {
    setBusy(r.id);
    if (await put(requests.filter(x => x.id !== r.id))) toast.success(`Deleted ${r.name}`);
    setBusy(null);
    setDeleting(null);
  }
  async function send(r: RestRequest) {
    setBusy(r.id);
    const res = await fetch(at, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: r.id }) }).catch(() => null);
    const json = await res?.json().catch(() => null) as { ok?: boolean; status?: number; error?: string } | null;
    await read();
    setBusy(null);
    if (!res?.ok || !json?.ok) failed(`${r.name}: ${json?.error ?? (json?.status ? `it answered ${json.status}` : "it wasn't sent")}`); else toast.success(`${r.name} sent`);
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href="/integrations" className={cn(buttonVariants({ variant: "outline" }), "max-md:hidden")}><ArrowLeft className="mr-1.5 h-4 w-4" />Back</Link>
        <h1 className={cn(pageTitle, "min-w-0 wrap-break-word")}>{i.name}</h1>
        <span className="min-w-0 text-sm text-muted-foreground wrap-anywhere max-xl:order-last max-xl:w-full"><span className="mr-1.5"><StatusPill status={i.status} /></span>{i.address}</span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {edit && requests.length > 0 && <Button onClick={() => setOpen("new")} aria-label="Add Request" className="max-sm:h-9 max-sm:w-9 max-sm:px-0"><Plus className="h-4 w-4 sm:mr-1.5" /><span className="max-sm:hidden">Add Request</span></Button>}
          <IntegrationActions integration={i} alone={alone} onSaved={g => { setI(g.integration); router.refresh(); }} />
        </div>
      </div>
      {i.status === "error" && i.statusMessage && <p className="mb-3 text-sm text-destructive">{i.statusMessage}</p>}

      {requests.length ? (
        <ul className={cardGrid}>
          {requests.map(r => (
            <li key={r.id} className="ui-card relative flex min-w-0 flex-col gap-2 rounded-xl border border-edge bg-card px-3 py-2.5 shadow-xs transition-colors hover:bg-accent/40">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-brand"><Globe className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1">
                  {edit ? <button type="button" onClick={() => setOpen(r)} title="Change" className="block w-full text-left font-medium wrap-break-word after:absolute after:inset-0 after:rounded-xl">{r.name}</button> : <span className="block font-medium wrap-break-word">{r.name}</span>}
                  <span className="block text-xs text-muted-foreground wrap-anywhere">{r.method} {r.path || "/"}</span>
                </span>
                {edit && <Pencil aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />}
                {edit && <Button variant="ghost" size="icon" className="relative z-10 shrink-0 text-destructive" onClick={() => setDeleting(r)} aria-label={`Delete ${r.name}`} title="Delete"><Trash2 className="h-4 w-4" /></Button>}
              </div>
              <div className="mt-auto flex items-center justify-between gap-2">
                <span className={cn("min-w-0 text-xs wrap-anywhere", last[r.id] && !last[r.id].ok ? "text-destructive" : "text-muted-foreground")}>{last[r.id] ? `${last[r.id].says} · ${formatRecent(last[r.id].at)}` : "Not sent yet"}</span>
                {edit && <Button variant="outline" size="sm" className="relative z-10 shrink-0" onClick={() => send(r)} loading={busy === r.id && !deleting}><Send className="mr-1.5 h-3.5 w-3.5" />Send</Button>}
              </div>
            </li>
          ))}
        </ul>
      ) : <EmptyState icon={Globe} title="No requests yet" description="Give a web request a name. It becomes a button for your flows, scenes, dashboards and voice." action={edit ? <Button onClick={() => setOpen("new")}><Plus className="mr-1.5 h-4 w-4" />Add Request</Button> : undefined} />}

      {open && <RequestDialog id={i.id} url={i.address ?? ""} request={open === "new" ? undefined : open} onSave={save} onSent={read} onClose={() => setOpen(null)} />}
      {deleting && <ConfirmDialog open onOpenChange={o => { if (!o) setDeleting(null); }} title={`Delete ${deleting.name}?`} description="Its button goes from the flows, scenes and dashboards that use it." action="Delete Request" busy={busy === deleting.id} onConfirm={() => remove(deleting)} />}
    </>
  );
}
