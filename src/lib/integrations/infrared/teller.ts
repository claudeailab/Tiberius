import { shared } from "@/lib/shared";
import type { AirKept, AirState, Protocol, Signal, Variant } from "./types";

// Tells an air conditioner what to be. One sequence at a time each: what is asked meanwhile changes where the running one
// ends, and the last request wins. Where one button is both on and off, and a signal is known after which it surely runs,
// that comes first, then the wait, then what was asked: the state wanted, or the button, which now surely turns it off

export interface Line {
  p: Protocol; v: Variant; now: AirState;
  send(s: Signal): Promise<unknown>;
  save(t: Pick<AirKept, "state" | "going">): Promise<unknown>;
  wait?(ms: number): Promise<unknown>;
}
const APART = 40;                                         // ms
interface Running { v: Variant; after: number; to: AirState; press: boolean; done: Promise<void>; keep?: () => Promise<unknown> }
const running = shared("infrared sequences", () => new Map<string, Running>());
const rest = (ms: number) => new Promise(r => setTimeout(r, ms));

// press: on or off was asked for itself, so it is done for sure even when it is thought to be so already
export async function tell(key: string, line: Line, to: AirState, press: boolean): Promise<void> {
  let now = running.get(key);
  // Told in another version meanwhile (one that was tried): that is over first
  while (now && now.v !== line.v) { await now.done.catch(() => {}); now = running.get(key); }
  if (now) {
    now.to = to;
    now.press ||= press;
    // Those that asked hear of it in the order they asked: Activity then ends with what it is
    const turn = ++now.after;
    await now.keep?.();
    await now.done;
    return void await rest(turn * APART);
  }
  const mine: Running = { v: line.v, after: 0, to, press, done: Promise.resolve() };
  running.set(key, mine);
  mine.done = go(line, mine, () => running.delete(key));
  return mine.done;
}
export const wantedNow = (key: string) => running.get(key)?.to;

// over: said in the same breath as the last look at what is wanted, so nothing asked in between is missed
async function go({ p, v, now, send, save, wait = rest }: Line, mine: Running, over: () => void) {
  let at = now;
  try { for (;;) {
    let to = mine.to;
    if (p.sure && (mine.press || to.on !== at.on)) {
      mine.press = false;
      const began = Date.now(), keep = mine.keep = () => save({ state: at, going: { to: mine.to, at: began } });
      try {
        await keep();
        await send(p.sure.start(v));
        at = { ...at, ...p.sure.state(v), on: true };
        await wait(p.sure.wait);
        to = mine.to;             // what was asked last, while waiting
        mine.press = false;
        await send(p.write(v, to, { ...to, on: true }));
      } catch (err) {
        await save({ state: at });   // as far as it came
        throw err;
      } finally { mine.keep = undefined; }
    } else {
      mine.press = false;
      await send(p.write(v, to, at));
    }
    at = to;
    await save({ state: at });
    if (mine.to === to && !mine.press) return;
  } } finally { over(); }
}

// How long a signal is in the air, in milliseconds: the next one of the same sender waits for it
export const lengthOf = (s: Signal) => Math.ceil(s.timings.reduce((n, t) => n + Math.abs(t), 0) / 1000);
