import type { DeviceKind, FirmwareUpdate } from "@/lib/integrations/types";
import type { Area, FactKind } from "./facts";

// Shared by the server and the page: what a notification is, and how the page lists them

export const HISTORY_DAYS = 30;
const DAY = 86_400_000;

export interface Notice {
  id: number; kind: FactKind; area: Area; title: string; body: string; href: string; since: string; ended: string | null; read: boolean;
  later: string | null;                         // put off until then
  of: number;                                   // the integration's or the flow's id
  device?: { id: string; name: string; kind: DeviceKind };
  update?: string;                              // the key of the device's button that installs its firmware
  note?: string;                                // its firmware can't be installed from here: why, and who can
  updating?: FirmwareUpdate;                    // it is being installed, or just was
  about: { label: string; value: string }[];
  days?: (boolean | null)[]; times?: number;    // on which of the last 30 days it was so, today last; null: nothing was kept then. How many times
}

// A day counts when it was so at any moment of it
export function daysOf(was: { since: Date; ended: Date | null }[], keptFrom: Date, now: number): (boolean | null)[] {
  return Array.from({ length: HISTORY_DAYS }, (_, n) => {
    const from = now - (HISTORY_DAYS - n) * DAY, to = from + DAY;
    return was.some(w => w.since.getTime() <= to && (w.ended?.getTime() ?? now) > from) || (keptFrom.getTime() >= to ? null : false);
  });
}

// The rows of the list, the most serious first: devices with new firmware are one row
const FIRST: Area[] = ["alert", "problem", "update"];
export function rowsOf(list: Notice[]): Notice[][] {
  const firmware = list.filter(n => n.kind === "firmware"), rows = list.filter(n => n.kind !== "firmware").map(n => [n]);
  if (firmware.length) rows.push(firmware);
  return rows.sort((a, b) => FIRST.indexOf(a[0].area) - FIRST.indexOf(b[0].area));
}
