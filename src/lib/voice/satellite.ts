import { describeError } from "@/lib/errors";
import { asSpeaker } from "@/lib/as-them";
import { NO_AI, NO_EARS, earsEnded, findEars, hear, speak, speakPlain, thinker, type Ears } from "@/lib/integrations/speech";
import { isRateLimited } from "@/lib/rate-limit";
import type { sayLater } from "./assistant";
import { namesOf, readHome } from "./home";
import { EVERYTHING } from "@/lib/permissions";
import { listener } from "./listener";
import { doneSound, keepSound, wav } from "./sounds";

// Only once somebody speaks: it sets devices, and those of ESPHome bring this file along
const assistant = () => import("./assistant");

// A speaker that listens for its own wake word (an Echo with ESPHome software) and then sends what it hears: Tiberius finds
// out when the person is done, has it written down, does or answers it, and says where the answer's sound is. The steps are
// told as ESPHome's voice assistant events, so the speaker's light shows them

export const STEP = { error: 0, begin: 1, over: 2, listen: 3, heard: 4, think: 5, thought: 6, say: 7, sound: 8, speaks: 11, quiet: 12, streamBegins: 98, streamEnds: 99 } as const;
export interface Speaker {
  id: string;                                                             // for the limit, and what it remembers (memory.ts)
  name: string;                                                           // who it was, in the history
  step: (event: number, data?: Record<string, string>) => void;
  stream: ((pcm: Buffer) => void) | null;                                 // it takes the sound itself (16 kHz); null: it fetches it
  announce: ((url: string, text: string, listen: boolean) => void) | null;   // says something nobody asked for just now; listen: and waits for an answer
  address: () => string;                                                  // Tiberius, as the speaker reaches it: "http://192.0.2.10:8028"
  limit: () => number;                                                    // ms after which it stops listening by itself; Infinity: it doesn't
  patience: () => number;                                                 // ms a conversation waits for somebody to go on
  talks: () => boolean;                                                   // it listens on after every answer, without its wake word
  told: (problem: string | null, by?: { who: string; seconds: number }) => void;   // how the last one went, and the AI that answered it
}

const RATE = 16_000, WINDOW = RATE / 20 * 2;                              // 50 ms, in bytes
const FAINT = 0.002;                                                      // quieter than any voice
const LONGEST = 20_000;                                                   // ms of one question
const SLOWEST = 80_000;                                                   // ms to an answer: a speaker stops waiting after 90 s
const FOLLOWS = 60_000;                                                   // ms in which it was told to listen on
const MARGIN = 3000;                                                      // ms before a speaker's own limit: it must not end first
const NOTHING = "stt-no-text-recognized";                                 // what a speaker knows as "nobody said anything"

const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
// The wake word comes along when it is said in one breath with the rest
export function withoutWakeWord(text: string, wake: string): string {
  const said = text.trim(), word = plain(wake);
  if (!word) return said;
  for (let n = 1; n <= said.length; n++) {
    if (!/[\p{L}\p{N}]/u.test(said[n] ?? "") && plain(said.slice(0, n)) === word) return said.slice(n).replace(/^[\s,.!?;:…-]+/, "");
  }
  return said;
}
export const isQuestion = (text: string) => /[?？;؟]["»”']?\s*$/.test(text);      // ";" is the Greek one

export function level(pcm: Buffer): number {
  let sum = 0;
  for (let n = 0; n + 1 < pcm.length; n += 2) { const v = pcm.readInt16LE(n) / 32768; sum += v * v; }
  return Math.sqrt(sum / Math.max(1, pcm.length / 2));
}

export function satellite(s: Speaker) {
  let turn: { stop: AbortController; parts: Buffer[]; rest: Buffer; ms: number; spoke: number; loudest: number; hears: ReturnType<typeof listener>; follows: boolean; speaks: boolean; listening: boolean; wake: string; late: NodeJS.Timeout; home: Promise<Awaited<ReturnType<typeof readHome>>> } | null = null;
  let asked = 0;                                                          // when it was last told to listen on
  let waited = 0;                                                         // ms nobody has said anything in a conversation

  // The answer's sound, and where it is
  async function sounded(ears: Ears, say: string, pieces: boolean, signal: AbortSignal) {
    const rate = pieces ? RATE : 24_000, fine = say && !pieces ? await speak(ears, say, signal) : null;
    const sound = fine?.file ?? (say ? await speakPlain(ears, say, signal) : doneSound(rate)), { type, file } = fine ?? { type: "audio/wav", file: wav(sound, rate) };
    return { sound, url: () => `${s.address()}/api/voice/sound/${keepSound(type, file)}` };
  }

  // Something is ready that nobody waited for: said once nobody is speaking
  async function later(ears: Parameters<typeof sounded>[0], who: Parameters<typeof sayLater>[1], said: string, text: string) {
    const words = await (await assistant()).sayLater(s.id, who, said, text), listen = isQuestion(words);
    if (!s.announce) { console.log(`[voice] ${s.name} can't speak by itself: ${words}`); return; }
    const { url } = await sounded(ears, words, false, AbortSignal.timeout(60_000)), its = s.stream ? (await sounded(ears, words, true, AbortSignal.timeout(60_000))).sound : Buffer.alloc(0);
    for (let n = 0; turn && n < 120; n++) {
      if (turn.listening && turn.follows && !turn.speaks) { waited = 0; again(words, its, url()); return; }   // in a conversation, while nobody speaks
      await new Promise(r => setTimeout(r, 500));
    }
    s.announce(url(), words, listen);
    if (listen) asked = Date.now();
  }

  const quit = () => { if (!turn) return; clearTimeout(turn.late); turn.stop.abort(); turn = null; };
  const fail = (code: string, message: string) => { s.step(STEP.error, { code, message }); s.step(STEP.over); };

  function start(wake: string) {
    quit();
    // Its wake word ends when the speaker hears silence; an answer to a question has no such end, so it is found here. What the
    // speaker hears after the wake word may be a pause to think: waited for longer
    const follows = Date.now() - asked < FOLLOWS, home = readHome();
    home.catch(() => {});                                                 // told when it is needed
    asked = 0;
    if (!follows) waited = 0;
    // Its own limit is no trouble in the last round: both end it there
    const left = s.patience() - waited, nothing = !follows ? 9000 : !s.talks() ? 8000 : left <= s.limit() ? Math.max(1000, left) : Math.max(5000, s.limit() - MARGIN);
    turn = { stop: new AbortController(), parts: [], rest: Buffer.alloc(0), ms: 0, spoke: 0, loudest: 0, hears: listener({ quiet: follows ? 1000 : 2200, nothing }), follows, speaks: false, listening: true, wake, late: setTimeout(() => heard(), nothing + LONGEST + 5000), home };
    s.step(STEP.begin);
    s.step(STEP.listen);
  }

  function audio(pcm: Buffer, end: boolean) {
    if (!turn?.listening) return;
    turn.parts.push(Buffer.from(pcm));
    turn.rest = Buffer.concat([turn.rest, pcm]);
    for (; turn.rest.length >= WINDOW; turn.rest = turn.rest.subarray(WINDOW)) {
      turn.ms += 50;
      const loud = level(turn.rest.subarray(0, WINDOW)), now = turn.hears(loud, turn.ms);
      turn.loudest = Math.max(turn.loudest, loud);
      if (now === "nothing" && turn.follows && s.talks() && (waited += turn.ms) < s.patience()) return again();
      if (now === "nothing") { quit(); return fail(NOTHING, "Nobody said anything"); }
      if (now === "waiting") {                                            // only the last second before somebody speaks is kept
        for (let had = turn.parts.reduce((n, p) => n + p.length, 0); had - turn.parts[0].length > WINDOW * 20; had -= turn.parts.shift()!.length);
        turn.loudest = loud;
      } else {
        turn.spoke += 50;
        if (!turn.speaks) { turn.speaks = true; waited = 0; s.step(STEP.speaks); }
      }
      if (now === "done" || turn.spoke >= LONGEST) return heard();
    }
    if (end) heard();
  }

  // Nobody has said anything yet, and the speaker would soon stop listening by itself: answered with silence, it listens again.
  // Or with something that is ready now
  function again(text = "", sound: Buffer = Buffer.alloc(RATE / 5 * 2), url = `${s.address()}/api/voice/sound/${keepSound("audio/wav", wav(sound, RATE))}`) {
    const t = turn!;
    t.listening = false;
    clearTimeout(t.late);
    s.step(STEP.quiet);
    s.step(STEP.thought, { continue_conversation: "1" });
    s.step(STEP.say, { text });
    s.step(STEP.sound, { url });
    (s.stream ? pour(s.stream, sound, () => { if (turn !== t) throw new Error("stopped"); }) : Promise.resolve()).then(() => {
      asked = Date.now();
      if (turn === t) turn = null;
      s.step(STEP.over);
    }, () => {});
  }

  function heard() {
    const t = turn;
    if (!t?.listening) return;
    t.listening = false;
    clearTimeout(t.late);
    s.step(STEP.quiet);
    const slow = setTimeout(() => t.stop.abort(new Error("The answer took too long")), SLOWEST);
    answer(t).catch(err => {
      if (turn !== t) return;                                             // stopped at the speaker, or asked again
      const reason: unknown = t.stop.signal.reason, message = describeError(t.stop.signal.aborted && reason instanceof Error ? reason : err);
      console.error(`[voice] ${s.name}: ${message}`);
      s.told(message);
      fail("tiberius", message);
    }).finally(() => { clearTimeout(slow); if (turn === t) turn = null; });
  }

  async function answer(t: NonNullable<typeof turn>) {
    const { signal } = t.stop, here = () => { if (turn !== t) throw new Error("stopped"); signal.throwIfAborted(); };
    const pcm = Buffer.concat(t.parts), since = Date.now();
    // Silence isn't sent to be written down: speech recognition may make something of it
    if (t.loudest < FAINT) return fail(NOTHING, "Nobody said anything");
    if (isRateLimited(`voice:${s.id}`, 20, 60_000)) throw new Error("Too much at once. Wait a minute");
    const ears = await findEars(), who = ears && await thinker(ears);
    if (!ears) throw new Error(NO_EARS);
    if (!who) throw new Error(NO_AI);
    const home = await t.home;
    let text: string;
    try { text = withoutWakeWord(await hear(ears, new Blob([new Uint8Array(wav(pcm, RATE))], { type: "audio/wav" }), namesOf(home), signal), t.wake); }
    catch (err) {
      await earsEnded(ears, err);
      throw err;
    }
    here();
    if (!text) return fail(NOTHING, "Nobody said anything");
    s.step(STEP.heard, { text });
    s.step(STEP.think);

    const goesOn = s.talks();
    let done = "", wrong = "", ended = false;
    const { words, asks } = await (await assistant()).answerVoice({
      said: text, home, who, access: EVERYTHING, system: { headers: asSpeaker(s.name), admin: true }, email: s.name, asker: s.id, aloud: { later: t => { later(ears, who, text, t).catch(err => console.error(`[voice] ${s.name}: ${describeError(err)}`)); } }, goodbye: goesOn ? () => { ended = true; } : undefined, signal,
      send: e => { if (e.type === "did") done = [done, ...e.done, ...e.failed].filter(Boolean).join(", "); else if (e.type === "error") wrong = e.error; },
    });
    here();
    if (ended) { s.told(null); s.step(STEP.thought); return s.step(STEP.over); }
    const say = words || wrong, back = !wrong && (goesOn || asks || isQuestion(words));
    if (!say && !done) throw new Error("The AI didn't answer");
    s.step(STEP.thought, back ? { continue_conversation: "1" } : {});
    s.step(STEP.say, { text: say });
    // Fetched: as good as it gets; streamed: as the speaker takes it
    const { sound, url } = await sounded(ears, say, !!s.stream, signal);
    here();
    const seconds = (Date.now() - since) / 1000;
    s.step(STEP.sound, { url: url() });
    if (s.stream) await pour(s.stream, sound, here);
    if (back) asked = Date.now();
    s.told(wrong || null, wrong ? undefined : { who: who.label, seconds });
    s.step(STEP.over);
  }

  // A little faster than it is played, so that it never runs dry and never runs over
  async function pour(stream: (pcm: Buffer) => void, pcm: Buffer, here: () => void) {
    s.step(STEP.streamBegins);
    for (let n = 0; n < pcm.length; n += 4096) {
      here();
      for (let k = n; k < Math.min(n + 4096, pcm.length); k += 1024) stream(pcm.subarray(k, Math.min(k + 1024, n + 4096)));
      await new Promise(r => setTimeout(r, 110));
    }
    s.step(STEP.streamEnds);
  }

  return { start, audio, stop: quit, busy: () => !!turn };
}
