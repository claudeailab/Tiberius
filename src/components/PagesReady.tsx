"use client";

import { useEffect } from "react";
import { useAccess } from "@/components/AccessProvider";
import { MENU_PAGES, seesNotices } from "@/lib/nav";
import { may } from "@/lib/permissions";
import { isKnown, readPage } from "@/lib/page-memory";

const START = 500;   // ms: the page that was opened comes first

// Once Tiberius is open, what each page of the menu shows is read, one after the other, so that the first press on one
// finds it too
export function PagesReady() {
  const access = useAccess();
  useEffect(() => {
    let closed = false;
    const timer = setTimeout(async () => {
      for (const { page, section } of MENU_PAGES) {
        if (closed) return;
        if (page && !isKnown(page) && (!section || may(access, section)) && (page !== "notifications" || seesNotices(access))) await readPage(page);
      }
    }, START);
    return () => { closed = true; clearTimeout(timer); };
  }, [access]);
  return null;
}
