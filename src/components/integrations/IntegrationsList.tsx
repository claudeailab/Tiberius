"use client";

import { useEffect, useEffectEvent, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Plus, PlugZap, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useMay } from "@/components/AccessProvider";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { EmptyState } from "@/components/ui/empty-state";
import { ListTile } from "@/components/ui/inset-list";
import { useDateTime } from "@/components/DateTimeProvider";
import { pageTitle, smallCardGrid } from "@/lib/ui-conventions";
import { useServerState } from "@/lib/use-server-state";
import { cn } from "@/lib/utils";
import { AddAnother } from "@/components/integrations/IntegrationActions";
import { IntegrationForm } from "@/components/integrations/IntegrationForm";
import { countOf } from "@/components/integrations/device-ui";
import { deviceHref } from "@/lib/integrations/href";
import { LinkChips, StatusPill } from "@/components/integrations/StatusPill";
import { PROVIDER_ICONS } from "@/lib/integrations/icons";
import { countOfThem, isAi, isDeviceless, providerInfo, type IntegrationDevices, type IntegrationSummary, type ProviderKey } from "@/lib/integrations/types";
import { paged } from "@/components/paged";

const failed = (msg: string) => toast.error(msg, { duration: 15000, closeButton: true });

// Where it is, whose account it is (Claude, ChatGPT), or how it signs in
const addressOf = (i: IntegrationSummary) => i.address ?? (isAi(i.provider) ? i.account : undefined) ?? providerInfo(i.provider)?.methods.find(m => m.key === i.method)?.label;

// Reading an integration's devices is its connection check (the server records the outcome as its status)
async function checkOne(id: number): Promise<IntegrationDevices | null> {
  const res = await fetch(`/api/management/integrations/${id}/devices?search=1`, { cache: "no-store" }).catch(() => null);
  return res?.ok ? res.json() : null;
}

const RECENT = 5 * 60_000;   // checked in the last minutes: good enough

// The state of several together: what is wrong shows first
const together = (list: IntegrationSummary[]) => (["error", "pending"] as const).find(s => list.some(i => i.status === s)) ?? "connected";

// Management → Integrations: one compact card per platform (state, what it found, last check, its own Check button), as many
// per row as fit. With one account the card is that account and opens it; with several it opens this same page with only
// them (platform). Check All and Add sit on the header line.
export function IntegrationsList({ integrations: initial, platform }: { integrations: IntegrationSummary[]; platform?: ProviderKey }) {
  const [integrations, setIntegrations] = useServerState(initial);
  const [adding, setAdding] = useState(false);
  const edit = useMay()("integrations:edit");
  const [checking, setChecking] = useState<Set<number>>(new Set());
  const [checkingAll, setCheckingAll] = useState(false);
  const { formatRecent } = useDateTime();

  async function checkAll() {
    setCheckingAll(true);
    await check(integrations.map(i => i.id));
    setCheckingAll(false);
  }

  // Opened: what isn't followed all the time (AI, voice, text messages) is checked, unless it just was. One after the other, without a word
  const opened = useEffectEvent(async (gone: () => boolean) => {
    for (const i of integrations.filter(i => isDeviceless(i.provider) && i.provider !== "companion" && !(isAi(i.provider) && !i.signedIn) && !(i.checkedAt && Date.now() - Date.parse(i.checkedAt) < RECENT))) if (!gone()) await read(i.id);
  });
  useEffect(() => { let gone = false; void opened(() => gone); return () => { gone = true; }; }, []);

  async function read(id: number) {
    setChecking(s => new Set([...s, id]));
    const r = await checkOne(id);
    if (r) setIntegrations(list => list.map(i => i.id === id ? { ...r.integration, ...(r.devices.length === 1 ? { onlyDevice: r.devices[0].id } : {}) } : i));
    setChecking(s => { const n = new Set(s); n.delete(id); return n; });
    return { id, r };
  }

  async function check(ids: number[]) {
    const results = await Promise.all(ids.map(read));
    const name = (id: number) => integrations.find(i => i.id === id)?.name ?? "Integration";
    if (ids.length === 1) {
      const { id, r } = results[0];
      if (!r) failed(`${name(id)}: couldn't check the connection`);
      else if (r.error) failed(`${name(id)}: ${r.error}`);
      else toast.success(`${name(id)}: ${r.integration.status === "pending" ? r.integration.provider === "companion" ? "Companion isn't connected" : "not signed in yet" : isDeviceless(r.integration.provider) ? "connected" : `connected · ${countOf(r.devices)}`}`);
      return;
    }
    const bad = results.filter(x => !x.r || x.r.error || x.r.integration.status !== "connected");
    if (bad.length) failed(`${results.length - bad.length} of ${results.length} connected. Not connected: ${bad.map(x => name(x.id)).join(", ")}`);
    else toast.success(`All ${results.length} connected`);
  }

  // A card for each: all of one platform together, or, on their own page, each of them
  const cards = platform ? integrations.map(i => [i]) : [...new Set(integrations.map(i => i.provider))].map(p => integrations.filter(i => i.provider === p));
  const connected = cards.filter(c => together(c) === "connected").length;
  const errors = cards.filter(c => together(c) === "error").length;
  return (
    <>
      {/* One line: title, totals, Check All and Add Integration (phones: icons) */}
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        {platform && <Link href="/integrations" className={cn(buttonVariants({ variant: "outline" }), "max-md:hidden")}><ArrowLeft className="h-4 w-4 mr-1.5" />Back</Link>}
        <h1 className={pageTitle}>{platform ? providerInfo(platform)?.label : "Integrations"}</h1>
        {integrations.length > 0 && (
          <>
            <span className="text-sm text-muted-foreground max-sm:order-last max-sm:w-full">
              {platform ? countOfThem(platform, cards.length) : `${cards.length} integration${cards.length === 1 ? "" : "s"}`} · {connected} connected{errors ? <> · <span className="text-destructive">{errors} error{errors === 1 ? "" : "s"}</span></> : null}
            </span>
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <Button variant="outline" onClick={checkAll} loading={checkingAll} aria-label="Check All" className="max-sm:h-9 max-sm:w-9 max-sm:px-0">
                <RefreshCw className="h-4 w-4 sm:mr-1.5" /><span className="max-sm:hidden">Check All</span>
              </Button>
              {platform ? <AddAnother added={integrations} /> : edit && <Button onClick={() => setAdding(true)} aria-label="Add Integration" className="max-sm:h-9 max-sm:w-9 max-sm:px-0">
                <Plus className="h-4 w-4 sm:mr-1.5" /><span className="max-sm:hidden">Add Integration</span>
              </Button>}
            </div>
          </>
        )}
      </div>
      {integrations.length ? (
        <div className={smallCardGrid}>
          {cards.map(list => {
            const [i] = list, n = list.length, state = together(list);
            const info = providerInfo(i.provider);
            const Icon = PROVIDER_ICONS[i.provider];
            const checkedAt = list.map(x => x.checkedAt).sort()[0];   // the one longest ago
            const busy = list.some(x => checking.has(x.id)), up = list.filter(x => x.status === "connected").length;
            const found = n > 1 ? list.map(x => x.name).join(", ") : i.status === "pending" ? i.provider === "companion" ? "Waiting for Companion" : "Sign in to connect" : i.statusMessage;
            return (
              <div key={i.id} className="ui-card relative flex min-w-0 flex-col rounded-xl border border-edge bg-card p-3 shadow-xs transition-colors hover:bg-accent/40 sm:p-4">
                <div className="flex items-center justify-between gap-2">
                  <ListTile icon={Icon} />
                  <StatusPill status={state} />
                </div>
                {/* The whole card opens the integration, or its device when it has just one (that page links back to the
                    integration); the Check button sits above that link */}
                <Link href={n > 1 ? `/integrations/${i.provider}` : i.status === "connected" && i.onlyDevice ? deviceHref(i.number, i.onlyDevice) : `/integrations/${i.number}`} className="mt-2.5 min-w-0 font-semibold after:absolute after:inset-0 after:rounded-xl">
                  <span className="block wrap-break-word">{n > 1 ? info?.label : i.name}</span>
                </Link>
                <p className="wrap-break-word text-xs text-muted-foreground sm:text-sm">
                  {n > 1 ? (up < n ? `${up} of ${n} connected` : countOfThem(i.provider, n)) : <>{info?.label}<span className="max-sm:hidden">{addressOf(i) ? ` · ${addressOf(i)}` : ""}</span></>}
                </p>
                {found && (
                  <p className={cn("mt-1 wrap-break-word text-xs sm:text-sm", n === 1 && i.status === "error" ? "text-destructive" : "text-muted-foreground")}>
                    {found} <LinkChips of={list} />
                  </p>
                )}
                <div className="mt-auto flex items-center justify-between gap-2 pt-3">
                  <span className="wrap-break-word text-xs text-muted-foreground">{checkedAt ? `Checked ${formatRecent(checkedAt)}` : "Never checked"}</span>
                  <Button size="sm" variant="outline" className="relative z-10 shrink-0 max-sm:h-8 max-sm:w-8 max-sm:px-0" onClick={() => check(list.map(x => x.id))} loading={busy} aria-label={`Check connection of ${n > 1 ? info?.label : i.name}`}>
                    <RefreshCw className="h-4 w-4 sm:mr-1.5" /><span className="max-sm:hidden">Check</span>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState icon={PlugZap} title="No integrations yet" description="Connect Shelly, Tuya, Reolink, Frigate, any camera with an address, Roborock, Broadlink, Apple HomePod or Spotify to manage their devices here, Weather for the forecast, Anthropic, OpenAI or DeepSeek to build flows, scenes and dashboards by asking, OpenAI Voice or ElevenLabs to talk to Tiberius, and Bitfocus Companion for Stream Deck buttons." action={edit && <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4 mr-1.5" />Add Integration</Button>} />
      )}
      {!platform && <IntegrationForm open={adding} onOpenChange={setAdding} added={integrations} />}
    </>
  );
}

export const IntegrationsScreen = paged("integrations", IntegrationsList, "Integrations");
