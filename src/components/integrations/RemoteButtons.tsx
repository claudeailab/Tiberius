"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RemoveLearned } from "@/components/integrations/RemoveLearned";
import { buttonRows } from "@/lib/integrations/button-rows";
import type { DeviceControl } from "@/lib/integrations/types";

// A device's buttons, such as those learned on a remote: a row for each family of names (button-rows.ts), then the others.
// All in one grid have the same width, wide enough for the longest name
export function RemoteButtons({ list, disabled, busyKey, press, remove }: {
  list: DeviceControl[]; disabled: boolean; busyKey: string | null; press: (c: DeviceControl) => void;
  remove?: (c: DeviceControl) => Promise<boolean>;   // learned here: each has a bin while buttons are being removed
}) {
  const { rows, others } = buttonRows(list);
  const [removing, setRemoving] = useState(false);
  const bins = removing && !!remove;
  const grid = (items: { item: DeviceControl; text: string }[], least: number) => {
    const longest = Math.min(16, Math.max(...items.map(i => i.text.length))), room = Math.max(least, longest * 0.5 + 1.25) + (bins ? 2.25 : 0);
    // Ten digits are five and five; four with longer names two and two, not three and one
    const columns = items.length === 10 && longest === 1 && !bins ? "repeat(5, minmax(0, 1fr))" : items.length === 4 && room > 4 ? "repeat(2, minmax(0, 1fr))" : `repeat(auto-fit, minmax(min(100%, ${room}rem), 1fr))`;
    return (
      <div className="grid min-w-0 gap-2" style={{ gridTemplateColumns: columns }}>
        {items.map(({ item: c, text }) => (
          <span key={c.key} className="flex min-w-0 items-center gap-1">
            <Button size="sm" variant="outline" aria-label={c.label} className="h-auto min-h-9 min-w-0 flex-1 whitespace-normal px-2 wrap-break-word"
              disabled={disabled || (!!busyKey && busyKey !== c.key)} loading={busyKey === c.key} onClick={() => press(c)}>{text}</Button>
            {bins && <RemoveLearned name={c.label} remove={() => remove(c)} />}
          </span>
        ))}
      </div>
    );
  };
  return (
    <div className="flex flex-col gap-3">
      {rows.length > 0 && (
        <div className="grid grid-cols-[fit-content(35%)_minmax(0,1fr)] items-center gap-x-4 gap-y-3">
          {rows.map(r => (
            <div key={r.label} role="group" aria-label={r.label} className="contents">
              <span className="text-sm text-muted-foreground wrap-break-word">{r.label}</span>
              {grid(r.items, 3)}
            </div>
          ))}
        </div>
      )}
      {others.length > 0 && grid(others.map(item => ({ item, text: item.label })), 4.5)}
      {remove && list.length > 0 && <Button size="sm" variant="ghost" className="-mb-2 -ml-2 self-start text-muted-foreground" onClick={() => setRemoving(!removing)}>{removing ? "Done" : "Remove a button"}</Button>}
    </div>
  );
}
