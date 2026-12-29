"use client";

import { useEffect, type ComponentType } from "react";
import type { PageData, PageName } from "@/lib/pages";
import { isKnown, keepPage, readPage, useKnownPage } from "@/lib/page-memory";
import { pageTitle } from "@/lib/ui-conventions";
import { Spinner } from "@/components/ui/spinner";

const RETRY = 2000;
const taken = new Set<number>();   // what came with a page counts once: Back brings the same page again, with what is old by then

// A page of the menu: opens at once with what it showed last, and reads what is new behind it. title: over the spinner of
// a page that was never read, which is only one pressed the moment Tiberius opened
export function paged<N extends PageName, Own extends object = object>(name: N, Shown: ComponentType<PageData<N> & NoInfer<Own>>, title?: string, className?: string) {
  return function Paged({ first, read, ...own }: { first: PageData<N> | null; read: number } & Own) {
    const data = useKnownPage(name) ?? first;

    useEffect(() => {
      if (first && !taken.has(read)) { taken.add(read); keepPage(name, first); return; }
      let timer: ReturnType<typeof setTimeout>, closed = false;
      const ask = async () => {
        const status = await readPage(name);
        if (closed || status === 200) return;
        if (status === 401 || status === 403) location.assign(status === 401 ? "/login" : "/");
        else if (!isKnown(name)) timer = setTimeout(ask, RETRY);
      };
      ask();
      return () => { closed = true; clearTimeout(timer); };
    }, [first, read]);

    if (!data) return (
      <div className={className}>
        {title && <h1 className={pageTitle}>{title}</h1>}
        <Spinner className="mx-auto mt-24 h-6 w-6 text-muted-foreground" />
      </div>
    );
    return <Shown {...data} {...own as unknown as NoInfer<Own>} />;
  };
}
