// Is someone speaking? Told from the loudness (0 to 1) every 50 ms, against how loud the room is by itself. The browser's
// microphone and a speaker's (satellite.ts) both ask it.
// quiet, nothing: ms of silence that end what is said (a function: as it is just then), and that mean nothing was said. floor, least: how loud a voice is at
// least, and for how many looks, before somebody speaks
export function listener({ quiet = 1100, nothing = 7000, floor = 0.012, least = 3 }: { quiet?: number | (() => number); nothing?: number; floor?: number; least?: number } = {}) {
  let room = 0.01, loud = 0, spoke = false, last = 0;
  return (level: number, at: number): "waiting" | "speaking" | "done" | "nothing" => {
    const speaking = level > Math.max(floor, room * 2.5);
    if (speaking) { loud++; last = at; if (loud >= least) spoke = true; room *= 1.004; }   // a noise that stays is the room, not somebody
    else { loud = 0; room = room * 0.95 + level * 0.05; }
    if (spoke) return at - last > (typeof quiet === "number" ? quiet : quiet()) ? "done" : "speaking";
    return at > nothing ? "nothing" : "waiting";
  };
}
