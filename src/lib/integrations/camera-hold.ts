import type { Device, ProviderKey } from "./types";

// Whether a camera's video can be kept open day and night: on the home's own network, and not from a battery. Tuya's
// comes from its cloud, which counts it; Frigate keeps its cameras open itself
export const canHold = (provider: ProviderKey, d: Device) =>
  (provider === "rtsp" || provider === "reolink") && !!d.live && !d.readings.some(r => r.key === "battery" || r.key === "sleep");
