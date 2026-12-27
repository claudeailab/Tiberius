"use client";

import { Button } from "@/components/ui/button";
import { tellApp, useAppHomes, useInApp } from "@/lib/iphone-app";
import { cn } from "@/lib/utils";
import { APP_NAME } from "@/lib/webapp-shared";

// The sign-in in the iPhone app: one of its first pages, so it looks like them (ios/Tiberius/WelcomeView.swift, colours in
// globals.css). With several Tiberius it says which one this is. At the bottom the way back from a wrong address, once the page can answer
export function AppSignIn({ title, text, children }: { title: string; text?: string; children: React.ReactNode }) {
  const ready = useInApp(), here = useAppHomes().find(h => h.here);
  return (
    <div className="app-sign-in flex min-h-dvh flex-col items-center px-7">
      <p className="text-[1.65rem] font-bold tracking-tight">{APP_NAME}</p>
      <div className="flex w-full max-w-md flex-1 flex-col justify-center gap-6 py-6">
        <div className="space-y-2 text-center">
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          {text && <p className="text-muted-foreground">{text}</p>}
        </div>
        {here && <p className="-mt-2 text-center font-semibold">{here.name}</p>}
        {children}
      </div>
      <Button variant="link" className={cn("text-base font-normal!", !ready && "invisible")} onClick={() => tellApp("settings")}>Change the address</Button>
    </div>
  );
}
