import { AsyncLocalStorage } from "async_hooks";
import { shared } from "@/lib/shared";
import type { Device } from "./types";

// An integration's devices answer one by one, and one that is off can take half a minute to say so. While they are read,
// each platform hands over every device that has answered; a page shows it at once instead of waiting for the last one
const listening = shared("devices being read", () => new AsyncLocalStorage<(d: Device) => void>());

export const whileReading = <T>(tell: (d: Device) => void, read: () => Promise<T>) => listening.run(tell, read);
export const answered = (d: Device) => listening.getStore()?.(d);
