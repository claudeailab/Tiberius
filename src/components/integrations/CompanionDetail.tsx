"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Copy, ExternalLink, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { useMay } from "@/components/AccessProvider";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IntegrationActions } from "@/components/integrations/IntegrationActions";
import { StatusPill } from "@/components/integrations/StatusPill";
import { failed } from "@/components/integrations/device-ui";
import type { IntegrationDevices, IntegrationSummary } from "@/lib/integrations/types";
import { copyText } from "@/lib/copy";
import { useLive } from "@/lib/live-client";
import { cn } from "@/lib/utils";
import { pageTitle } from "@/lib/ui-conventions";

function ToCopy({ what, text }: { what: string; text: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <code className="min-w-0 flex-1 break-all rounded bg-muted px-2 py-1.5 text-xs">{text}</code>
      <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={`Copy the ${what}`} title="Copy"
        onClick={async () => { if (await copyText(text)) toast.success("Copied"); else toast.error("Couldn't copy. Select the text and copy it."); }}><Copy className="h-4 w-4" /></Button>
    </span>
  );
}
function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <li className="flex min-w-0 gap-3">
      <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{n}</span>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-0.5"><span className="text-sm font-medium">{title}</span><div className="flex min-w-0 flex-col gap-1.5 text-sm text-muted-foreground">{children}</div></div>
    </li>
  );
}

// Bitfocus Companion: what to fill in there. fixed: the token from docker-compose.yml, always shown;
// one generated here is shown once. The state follows by itself
export function CompanionDetail({ initial, address, fixed }: { initial: IntegrationSummary; address: string; fixed: string | null }) {
  const edit = useMay()("integrations:edit");
  const [i, setI] = useState(initial);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  useLive("devices", m => { if (m.integration.id === initial.id) setI(m.integration); });

  async function create() {
    setBusy(true);
    const res = await fetch(`/api/management/integrations/${i.id}/token`, { method: "POST" }).catch(() => null);
    const json = await res?.json().catch(() => null) as (IntegrationDevices & { token: string; error?: string }) | null;
    setBusy(false);
    setAsking(false);
    if (!res?.ok || !json) { failed(json?.error ?? "The token wasn't generated"); return; }
    setToken(json.token);
    setI(json.integration);
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Link href="/integrations" className={cn(buttonVariants({ variant: "outline" }), "max-md:hidden")}><ArrowLeft className="h-4 w-4 mr-1.5" />Back</Link>
        <h1 className={cn(pageTitle, "min-w-0 wrap-break-word")}>{i.name}</h1>
        <span className="text-sm text-muted-foreground max-xl:order-last max-xl:w-full"><span className="mr-1.5"><StatusPill status={i.status} /></span>{i.statusMessage ?? "Waiting for Companion"}</span>
        <div className="ml-auto flex shrink-0 items-center gap-2"><IntegrationActions integration={i} onSaved={g => setI(g.integration)} /></div>
      </div>

      <div className="ui-card max-w-2xl rounded-xl border border-edge bg-card p-4 shadow-xs">
        <ol className="flex flex-col gap-5">
          <Step n={1} title="In Companion, open Connections and add “Home Assistant: Server”">
            <p>Tiberius is detected as a Home Assistant installation</p>
          </Step>
          <Step n={2} title="Home Assistant Url"><ToCopy what="address" text={address} /></Step>
          <Step n={3} title="Access Token">
            {!edit ? <p>Someone who may edit integrations makes it here</p> : fixed ? <ToCopy what="access token" text={fixed} /> : token ? <><ToCopy what="access token" text={token} /><p>Copy it now: it isn&apos;t shown again.</p></> : (
              <Button className="self-start" variant={i.token ? "outline" : "default"} onClick={() => { if (i.token) setAsking(true); else void create(); }} loading={busy && !asking}><KeyRound className="mr-1.5 h-4 w-4" />Generate access token</Button>
            )}
          </Step>
          <Step n={4} title="Save, then open Buttons and add an action or a preset">
            <p>Every device, scene and flow is now available in Bitfocus Companion</p>
          </Step>
        </ol>
        <a href="https://claudeailab.github.io/Tiberius/integrations/companion/" target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline">What each button can do <ExternalLink className="h-3 w-3" /></a>
      </div>

      <ConfirmDialog open={asking} onOpenChange={setAsking} title="Generate a new access token?" description="Companion's buttons stop working until you paste the new one there." action="Generate" busy={busy} onConfirm={create} />
    </>
  );
}
