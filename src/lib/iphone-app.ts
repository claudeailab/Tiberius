"use client";

// Tiberius inside its own iPhone app (ios/): a web view that adds TiberiusApp/<number> to the browser's name. The number
// goes up when the app understands more. What the pages can ask of it: its settings, a small tap in the hand, and
// notifications (from 2)
import { useSyncExternalStore } from "react";

type Ask = "settings" | "touch" | "notifications";
// What the app says about notifications here. off: iOS hasn't asked yet; unavailable: this copy of the app can't have them
export interface AppNotifications { state: "on" | "off" | "denied" | "unavailable"; id?: string }
type Bridge = Window & { webkit?: { messageHandlers?: { tiberius?: { postMessage(message: { type: Ask }): void } } }; __tiberiusNotifications?: AppNotifications };

export const inApp = () => navigator.userAgent.includes("TiberiusApp/");
export const tellApp = (type: Ask) => (window as Bridge).webkit?.messageHandlers?.tiberius?.postMessage({ type });
// From 2 on the app knows notifications
export const appNotifies = () => Number(navigator.userAgent.match(/TiberiusApp\/(\d+)/)?.[1] ?? 0) >= 2;
export const appNotifications = (): AppNotifications | undefined => (window as Bridge).__tiberiusNotifications;

// For rendering: false on the server
const noSubscribe = () => () => {};
export const useInApp = () => useSyncExternalStore(noSubscribe, inApp, () => false);

export const useAppNotifies = () => useSyncExternalStore(noSubscribe, appNotifies, () => false);

// The app says it again after each change
const TOLD = "tiberius-notifications";
const onTold = (then: () => void) => { addEventListener(TOLD, then); return () => removeEventListener(TOLD, then); };
export const useAppNotifications = () => useSyncExternalStore(onTold, appNotifications, () => undefined);
