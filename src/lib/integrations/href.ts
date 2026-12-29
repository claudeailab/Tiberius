// One page per device: the integration's number, then the device's own id
export function deviceHref(integrationNumber: number, deviceId: string) {
  return `/devices/${integrationNumber}-${encodeURIComponent(deviceId)}`;
}
