"use client";

import { useMemo } from "react";
import { PickMenu } from "@/components/automations/PickMenu";
import type { CatalogDevice } from "@/lib/automations/flow-types";
import { NETWORK_CLIENTS } from "@/lib/integrations/state";

const stateOf = (d: CatalogDevice) => d.client === undefined ? d.online ? undefined : "offline" : d.client === "Connected" ? undefined : d.client.toLowerCase();

// The device of a flow's card: by integration, the network's clients last
export function DevicePick({ devices, value, onChange, filter }: { devices: CatalogDevice[]; value: unknown; onChange: (ref: string) => void; filter?: (d: CatalogDevice) => boolean }) {
  // The chosen one is named also where it can't be chosen
  const items = useMemo(() => devices.filter(d => !filter || filter(d) || d.ref === value).map(d => ({
    value: d.ref, label: d.name, group: d.client === undefined ? d.integration : NETWORK_CLIENTS, note: stateOf(d), bad: d.client === undefined, words: `${d.integration} ${d.area ?? ""}`,
  })), [devices, filter, value]);
  return <PickMenu label="Device" items={items} value={value as string | undefined} onChange={onChange} placeholder="Choose a device" lastGroup={NETWORK_CLIENTS} empty="No devices" />;
}
