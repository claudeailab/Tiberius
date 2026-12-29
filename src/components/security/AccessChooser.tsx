"use client";

import { useState } from "react";
import { ShieldCheck, SlidersHorizontal, UserRound, UsersRound, Wrench } from "lucide-react";
import { useAccess } from "@/components/AccessProvider";
import { Segmented } from "@/components/ui/segmented";
import { ACCESS_SECTIONS, USER_TYPES, covers, may, typeOf, type Access, type Level, type Section } from "@/lib/permissions";
import { cn } from "@/lib/utils";

const ICONS: Record<string, React.ElementType> = { administrator: ShieldCheck, family: UsersRound, guest: UserRound, installer: Wrench, custom: SlidersHorizontal };
const CUSTOM = { key: "custom", label: "Custom", about: "Choose each section" };
// From md two columns of about the same height, on a phone the order of the menu
const COLUMNS = [["Management", "Location"], ["Automations", "Configuration"]];
const ORDER: Record<string, string> = { Management: "order-1", Automations: "order-2", Location: "order-3", Configuration: "order-4" };

// What someone, or a group, may do: a type to start from, and every section of the menu Off, Use or Edit. Only what the
// person choosing has themselves can be given (the server checks it: `covers`)
export function AccessChooser({ value, onChange }: { value: Access; onChange: (access: Access) => void }) {
  const mine = useAccess();
  const [own, setOwn] = useState(false);   // Custom was pressed: it stays chosen until a type is
  const type = own ? CUSTOM : typeOf(value) ?? CUSTOM;
  const set = (section: Section, level: Level | "") => onChange({ ...value, [section]: level || undefined });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="mb-1.5 text-sm font-medium max-md:px-4 max-md:text-[0.8125rem] max-md:font-normal max-md:uppercase max-md:text-muted-foreground">Type</p>
        <div className="flex flex-wrap gap-2 md:grid md:grid-cols-5">
          {[...USER_TYPES.filter(t => covers(mine, t.access)), CUSTOM].map(t => {
            const Icon = ICONS[t.key], on = t.key === type.key;
            return (
              <button key={t.key} type="button" aria-pressed={on} onClick={() => { setOwn(t === CUSTOM); const start = USER_TYPES.find(x => x.key === t.key); if (start) onChange(start.access); }}
                className={cn("ui-card press flex items-start gap-2.5 border text-left transition-colors max-md:min-h-10 max-md:items-center max-md:rounded-full max-md:px-4 md:rounded-xl md:p-3",
                  on ? "border-primary! max-md:bg-primary! max-md:text-primary-foreground md:bg-primary/10! md:ring-1 md:ring-primary" : "border-edge bg-card hover:bg-accent/50")}>
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-brand max-md:hidden" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium md:font-semibold">{t.label}</span>
                  <span className="block text-xs text-muted-foreground max-md:hidden">{t.about}</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 px-4 text-[0.8125rem] text-muted-foreground md:hidden">{type.about}</p>
      </div>

      <div className="flex flex-col gap-4 md:grid md:grid-cols-2 md:items-start">
        {COLUMNS.map(titles => (
          <div key={titles[0]} className="contents md:flex md:flex-col md:gap-4">
            {titles.map(title => {
              const items = ACCESS_SECTIONS.find(s => s.title === title)!.items.filter(i => may(mine, i.key) || value[i.key]);
              return items.length > 0 && (
                <section key={title} className={cn(ORDER[title], "md:order-none")}>
                  <h3 className="px-4 pb-1.5 text-[0.8125rem] uppercase text-muted-foreground md:px-1 md:pb-1 md:text-xs md:font-medium">{title}</h3>
                  <div className="ui-card divide-y overflow-hidden rounded-xl border border-edge bg-card shadow-xs">
                    {items.map(i => {
                      const now = value[i.key] ?? "", levels: Level[] = i.whole ? ["edit"] : ["use", "edit"];
                      return (
                        <div key={i.key} role="group" aria-label={i.label} className="flex min-h-11 items-center gap-3 py-1 pr-2 pl-4 md:min-h-9 md:py-0.5 md:pr-1.5 md:pl-3">
                          <span className="min-w-0 flex-1 wrap-break-word md:text-sm">{i.label}</span>
                          {/* On a phone a Segmented is as wide as what it is in: half, or the names had no room */}
                          <div className="shrink-0 max-md:w-1/2"><Segmented value={now} onChange={v => set(i.key, v)} options={[
                            { value: "" as Level | "", label: "Off" },
                            ...levels.filter(l => l === now || covers(mine, { [i.key]: l })).map(l => ({
                              value: l, label: l === "use" ? "Use" : i.whole ? "On" : "Edit", chosen: l === "use" ? "text-brand" : "bg-primary! text-primary-foreground!",
                            })),
                          ]} /></div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
