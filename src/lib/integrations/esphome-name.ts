// A new network name for a device with TECHO5 (an Echo Dot): its name on the network is made of its own name, which only its
// setup page changes. An encrypted connection may open that page and let a browser in, which is Tiberius itself for once.
// A device with ESPHome's own software has its name in its configuration: nothing changes it from outside

export const HOSTNAME = /^[a-z0-9](?:[a-z0-9-]{0,29}[a-z0-9])?$/;   // 31 characters at most, as the device takes it
export const PARTS = { page: ["setup_page", "Setup page"], letIn: ["setup_let_in", "Let in from Home Assistant"], reboot: ["check_filesystem", "Check filesystem and reboot"] } as const;

const OPENS = 8000, LETS = 10_000;   // ms
const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
const ask = (url: string, init: RequestInit = {}) => fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(OPENS) });

// base: "http://192.0.2.70:8181". Done when the device took the name: its software then starts again with it by itself
export async function giveName(base: string, to: string, page: (open: boolean) => void, letIn: () => void): Promise<void> {
  page(true);
  let taken = false;
  try {
    for (const until = Date.now() + OPENS; ; await pause(300)) {
      const res = await ask(`${base}/setup`).catch(() => null);
      if (res?.ok) break;
      if (Date.now() > until) throw new Error("The device's setup page doesn't open. Tiberius has to reach it on port 8181");
    }
    const waits = await ask(`${base}/setup/wait`, { method: "POST" });
    const cookie = waits.headers.getSetCookie()[0]?.split(";")[0];
    if (waits.status === 429) throw new Error("The device was asked too often. Try again in 10 minutes");
    if (waits.status === 409) throw new Error("Someone else is opening the device's setup page. Try again in 3 minutes");
    if (!cookie) throw new Error("The device's setup page didn't take the question");
    letIn();
    for (const until = Date.now() + LETS; ; await pause(300)) {
      const state = await ask(`${base}/setup/state`, { headers: { Cookie: cookie } }).then(r => r.json() as Promise<{ in?: boolean }>).catch(() => null);
      if (state?.in) break;
      if (Date.now() > until) throw new Error("The device didn't let Tiberius in");
    }
    const saved = await ask(`${base}/setup/save`, { method: "POST", headers: { Cookie: cookie }, body: new URLSearchParams({ token: cookie.slice(cookie.indexOf("=") + 1), what: "name", name: to, understood: "yes" }) });
    const went = new URL(saved.headers.get("location") ?? "/", base), problem = went.searchParams.get("problem");
    if (saved.status !== 303 || problem) throw new Error(problem ? `The device says: ${problem}` : "The device didn't take the name");
    taken = true;
  } finally { if (!taken) page(false); }
}

// An address that is the old name follows it: "kitchen", "kitchen.local", "kitchen.lan:6053"
export function follow(host: string, from: string, to: string): string {
  const [first, ...rest] = host.split(/(?=[.:])/);
  return first.toLowerCase() === from ? [to, ...rest].join("") : host;
}
