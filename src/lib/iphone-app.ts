"use client";

// Tiberius inside its own iPhone app (ios/): a web view that adds TiberiusApp/<number> to the browser's name. The number
// goes up when the app understands more. What the pages can ask of it: its settings, a small tap in the hand,
// notifications (from 2), and another Tiberius of the same person (from 3)
import { useSyncExternalStore } from "react";

type Ask = "settings" | "touch" | "notifications" | "home";
// What the app says about notifications here. off: iOS hasn't asked yet; unavailable: this copy of the app can't have them
export interface AppNotifications { state: "on" | "off" | "denied" | "unavailable"; id?: string }
// Each Tiberius the app has, when there are several. here: this one
export interface AppHome { id: string; name: string; here: boolean }
type Bridge = Window & { webkit?: { messageHandlers?: { tiberius?: { postMessage(message: { type: Ask; id?: string }): void } } }; __tiberiusNotifications?: AppNotifications; __tiberiusHomes?: AppHome[] };

export const inApp = () => navigator.userAgent.includes("TiberiusApp/");
export const tellApp = (type: Ask, id?: string) => (window as Bridge).webkit?.messageHandlers?.tiberius?.postMessage(id ? { type, id } : { type });
// From 2 on the app knows notifications
export const appNotifies = () => Number(navigator.userAgent.match(/TiberiusApp\/(\d+)/)?.[1] ?? 0) >= 2;
export const appNotifications = (): AppNotifications | undefined => (window as Bridge).__tiberiusNotifications;

// For rendering: false on the server
const noSubscribe = () => () => {};
export const useInApp = () => useSyncExternalStore(noSubscribe, inApp, () => false);

export const useAppNotifies = () => useSyncExternalStore(noSubscribe, appNotifies, () => false);

// The app says it again after each change
const told = (event: string) => (then: () => void) => { addEventListener(event, then); return () => removeEventListener(event, then); };
export const onNotifications = told("tiberius-notifications"), onHomes = told("tiberius-homes"), NONE: AppHome[] = [];
export const useAppNotifications = () => useSyncExternalStore(onNotifications, appNotifications, () => undefined);
export const useAppHomes = () => useSyncExternalStore(onHomes, () => (window as Bridge).__tiberiusHomes ?? NONE, () => NONE);
