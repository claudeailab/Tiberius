// Reads an answer aloud while it is still being written: sentence by sentence, the next one fetched while one is heard
const FIRST = 12, PIECE = 500, MOST = 1500;   // characters: of the shortest first piece; of the longest; read aloud of one answer, the rest is on the screen

// Where a piece may end: a sentence, or a line. A dot in a number or an abbreviation has no space or no capital after it
export function nextPiece(text: string, from: number, whole: boolean): number {
  const rest = text.slice(from, Math.min(from + PIECE, MOST)), cut = from + rest.length < text.length;
  let end = 0;
  for (const m of rest.matchAll(/[.!?…;؟。！？]["'”’»)]*(?=\s)|\n+/g)) end = m.index + m[0].length;
  if (whole && !cut) return from + rest.length;
  if (cut && !end && rest.length === PIECE) end = rest.lastIndexOf(" ") + 1 || PIECE;
  if (cut && !end) return whole || text.length > MOST ? from + rest.length : from;
  return end >= FIRST || (end && from) ? from + end : from;
}

export interface Reader {
  more: (text: string, whole?: boolean) => void;   // the answer so far; whole: there is no more
  pause: () => void; go: () => void; stop: () => void;
  said: () => string;                              // what was read, or is
  over: Promise<void>;
}

// fetchIt: the sound of some words; null: there is none. begins: when the first is heard
export function reader(context: AudioContext, fetchIt: (text: string) => Promise<ArrayBuffer | null>, begins: () => void): Reader {
  let text = "", at = 0, whole = false, ended = false, paused = false, read = "";
  let playing: { source: AudioBufferSourceNode; sound: AudioBuffer; from: number; since: number } | null = null, fetching = false;
  const waiting: { sound: AudioBuffer; words: string }[] = [];
  let done: () => void = () => {};
  const over = new Promise<void>(d => { done = d; });
  const finish = () => { if (ended) return; ended = true; done(); };

  const play = (sound: AudioBuffer, from: number) => {
    const source = context.createBufferSource();
    source.buffer = sound;
    source.connect(context.destination);
    const now = playing = { source, sound, from, since: context.currentTime };
    source.onended = () => { if (playing !== now) return; playing = null; look(); };
    source.start(0, from);
  };
  function look() {
    if (ended) return;
    if (!playing && !paused && waiting.length) { const n = waiting.shift()!; if (!read) begins(); read += ` ${n.words}`; play(n.sound, 0); }
    if (!fetching && waiting.length < 1) {
      const to = nextPiece(text, at, whole), words = text.slice(at, to).trim();
      if (to > at) at = to;
      if (words) {
        fetching = true;
        fetchIt(words).then(f => f && context.decodeAudioData(f)).catch(() => null).then(sound => { fetching = false; if (sound) waiting.push({ sound, words }); else { whole = true; at = text.length; } look(); });
      }
    }
    if (whole && !fetching && !playing && !waiting.length && !paused && !text.slice(at, MOST).trim()) finish();
  }
  const halt = () => { const p = playing; playing = null; try { p?.source.stop(); } catch { /* over */ } return p; };
  let held: ReturnType<typeof halt> = null;
  return {
    more: (t, w = false) => { if (ended) return; text = t; whole = whole || w; look(); },
    pause: () => { if (paused || ended) return; paused = true; held = halt(); if (held) held.from += context.currentTime - held.since; },
    // A little of what was heard before, so that no word is lost
    go: () => { if (!paused || ended) return; paused = false; const h = held; held = null; if (h && h.from < h.sound.duration) play(h.sound, Math.max(0, h.from - 0.4)); look(); },
    stop: () => { halt(); finish(); },
    said: () => read.trim(), over,
  };
}

const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// The microphone heard the answer itself, not somebody. part: they may still be speaking, so too few words count as it as well
export const isEcho = (words: string, read: string, part = false) => { const w = plain(words), few = w.split(" ").length < 3; return few ? part && !!read : ` ${plain(read)} `.includes(` ${w}${part ? "" : " "}`); };
