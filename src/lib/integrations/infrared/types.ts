// Air conditioners by infrared: a remote sends its whole state with every press, in a protocol. (No Node imports: the pages use these)

export interface Signal { timings: number[]; freq: number }        // microseconds: marks above zero, spaces below; as Shelly's IR.EmitRaw takes them

export interface AirState {
  on: boolean; mode: string; temp: number; wind: string; swing?: string; side?: string;
  quiet?: boolean; turbo?: boolean; eco?: boolean; light?: boolean; ion?: boolean; clean?: boolean; beep?: boolean; sleep?: boolean;
}
export const EXTRAS = { turbo: "Turbo", quiet: "Quiet", eco: "Eco", sleep: "Sleep", light: "Display light", ion: "Air filter", clean: "Self-clean", beep: "Beep" } as const;
export type Extra = keyof typeof EXTRAS;

// What a protocol can be told, in one of its versions. A mode without temperatures has its own
export interface Variant {
  key: string;                  // the library's model number, or the entry's own word
  name?: string;                // what tells it from the others
  modes: Record<string, { temps: number[]; winds: string[] }>;
  swing: string[]; side: string[]; extras: Extra[];
}

export interface Protocol {
  key: string;
  name: string;
  brands: string[];
  recorded: boolean;            // checked against signals recorded from real remotes; else only against the library itself
  // set: a signal says on or off. toggle: one button for both, so what it is now can only be remembered
  power: "set" | "toggle";
  // toggle, with a signal after which it surely runs: that one, the wait (what comes sooner is missed), then on or off for sure
  sure?: { wait: number; start(v: Variant): Signal; state(v: Variant): AirState };
  // Its versions send the same signal for different settings: which one it is can't be read from a signal alone
  alike?: boolean;
  variants: Variant[];
  // What a signal says, for each version it can be; far: how many bits it differs from what this protocol would send
  read(timings: number[], heard: { protocol: string; bits: number; data: string; model: number }[]): { variant: string; state: AirState; far: number }[];
  write(v: Variant, next: AirState, before: AirState): Signal;
}

// ── One air conditioner ──

// What is kept of it, also over a restart: the version chosen for it (STORED: the codes on its controller instead; unset:
// whatever its codes say), what it was last told, and a sequence that wasn't over
export const STORED = "stored";
export interface AirKept { use?: string; state?: AirState; going?: { to: AirState; at: number } }

// For its page. use: the version it is told in now; ids: those it can be, the likeliest first; sure: one of them for sure.
// stored: its own codes are enough to work with. power: a toggle is "sure" where a signal is known after which it surely runs
export interface AirSetup {
  use: string | null; chosen: boolean; stored: boolean; sure: boolean; power?: "set" | "sure" | "toggle";
  versions: { id: string; name: string }[];
  codes: { type: "button"; key: string; label: string }[];   // its stored codes that are part of the remote now: a dashboard may have one as a button
}
