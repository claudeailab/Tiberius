"use client";

import { useEffect, useState } from "react";
import type { PageData } from "@/lib/pages";
import { readPage } from "@/lib/page-memory";
import { paged } from "@/components/paged";
import { ThemeSettings } from "./ThemeSettings";

const SAVED = 1000;   // ms after leaving: the last change is sent as the page closes

// The settings start again from what is read, until something is pressed here: from then on they lead
function Visual({ initial, admin }: PageData<"visual">) {
  const [from, setFrom] = useState(initial), [pressed, setPressed] = useState(false);
  if (from !== initial && !pressed) setFrom(initial);
  useEffect(() => () => { setTimeout(() => readPage("visual"), SAVED); }, []);
  const press = () => setPressed(true);
  return <div className="contents" onPointerDownCapture={press} onKeyDownCapture={press}><ThemeSettings key={JSON.stringify(from)} admin={admin} initial={from} /></div>;
}

export const VisualScreen = paged("visual", Visual);
