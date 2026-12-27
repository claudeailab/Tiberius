import type { Said } from "@/lib/ai-chat/types";
import { SignInEnded, describeError } from "@/lib/errors";
import { findElevenLabs, hear, speak, thinker } from "@/lib/integrations/elevenlabs";
import { setIntegrationStatus } from "@/lib/integrations/store";
import { isRateLimited } from "@/lib/rate-limit";
import { shared } from "@/lib/shared";
import type { sayLater } from "./assistant";
import { namesOf, readHome } from "./home";
import { listener } from "./listener";
import { doneSound, keepSound, wav } from "./sounds";

// Only once somebody speaks: it sets devices, and those of ESPHome bring this file along
const assistant = () => import("./assistant");

// A speaker that listens for its own wake word (an Echo with ESPHome software) and then sends what it hears: Tiberius finds
// out when the person is done, has it written down, does or answers it, and says where the answer's sound is. The steps are
// told as ESPHome's voice assistant events, so the speaker's light shows them

export const STEP = { error: 0, begin: 1, over: 2, listen: 3, heard: 4, think: 5, thought: 6, say: 7, sound: 8, quiet: 12, streamBegins: 98, streamEnds: 99 } as const;
export interface Speaker {
  id: string;                                                             // for the limit, and what was said
  name: string;                                                           // who it was, in the history
  step: (event: number, data?: Record<string, string>) => void;
  stream: ((pcm: Buffer) => void) | null;                                 // it takes the sound itself (16 kHz); null: it fetches it
  announce: ((url: string, text: string, listen: boolean) => void) | null;   // says something nobody asked for just now; listen: and waits for an answer
  address: () => string;                                                  // Tiberius, as the speaker reaches it: "http://192.0.2.10:8028"
  talks: () => boolean;                                                   // it listens on after every answer, without its wake word
  told: (problem: string | null, by?: { who: string; seconds: number }) => void;   // how the last one went, and the AI that answered it
}

const RATE = 16_000, WINDOW = RATE / 20 * 2;                              // 50 ms, in bytes
const FAINT = 0.002;                                                      // quieter than any voice
const LONGEST = 20_000;                                                   // ms of one question
const SLOWEST = 80_000;                                                   // ms to an answer: a speaker stops waiting after 90 s
const REMEMBERED = 10 * 60_000, MOST = 20, FOLLOWS = 60_000;             // what was said: for how long, and how many messages
const talks = shared("speaker talks", () => new Map<string, { said: Said[]; at: number }>());   // not with the connection: a speaker that was away goes on where it was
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
  let turn: { stop: AbortController; parts: Buffer[]; rest: Buffer; ms: number; loudest: number; hears: ReturnType<typeof listener>; listening: boolean; wake: string; late: NodeJS.Timeout; home: Promise<Awaited<ReturnType<typeof readHome>>> } | null = null;
  let asked = 0;                                                          // when it was last told to listen on

  // The answer's sound, and where it is
  async function sounded(ears: NonNullable<Awaited<ReturnType<typeof findElevenLabs>>>, say: string, pieces: boolean, signal: AbortSignal) {
    const rate = pieces ? RATE : 24_000, sound = !say ? doneSound(rate) : await speak(ears, say, signal, pieces ? "pcm_16000" : undefined);
    const [type, file] = say && !pieces ? ["audio/mpeg", sound] : ["audio/wav", wav(sound, rate)];
    return { sound, url: () => `${s.address()}/api/voice/sound/${keepSound(type, file)}` };
  }
  const remember = (more: Said[]) => talks.set(s.id, { at: Date.now(), said: [...(talks.get(s.id)?.said ?? []), ...more].slice(-MOST) });

  // Something is ready that nobody waited for: said once nobody is speaking
  async function later(ears: Parameters<typeof sounded>[0], who: Parameters<typeof sayLater>[0], said: string, text: string) {
    const words = await (await assistant()).sayLater(who, said, text), listen = isQuestion(words);
    remember([{ role: "assistant", text: words }]);
    if (!s.announce) { console.log(`[voice] ${s.name} can't speak by itself: ${words}`); return; }
    const { url } = await sounded(ears, words, false, AbortSignal.timeout(60_000));
    for (let n = 0; turn && n < 120; n++) await new Promise(r => setTimeout(r, 500));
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
    turn = { stop: new AbortController(), parts: [], rest: Buffer.alloc(0), ms: 0, loudest: 0, hears: listener(follows ? { quiet: 1000, nothing: 8000 } : { quiet: 2200, nothing: 9000 }), listening: true, wake, late: setTimeout(() => heard(), LONGEST + 5000), home };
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
      if (now === "nothing") { quit(); return fail(NOTHING, "Nobody said anything"); }
      if (now === "done" || turn.ms >= LONGEST) return heard();
    }
    if (end) heard();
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
    const ears = await findElevenLabs(), who = ears && await thinker(ears);
    if (!ears) throw new Error("Add ElevenLabs in Integrations first");
    if (!who) throw new Error("Connect Anthropic or OpenAI in Integrations first");
    const home = await t.home;
    let text: string;
    try { text = withoutWakeWord(await hear(ears, new Blob([new Uint8Array(wav(pcm, RATE))], { type: "audio/wav" }), namesOf(home), signal), t.wake); }
    catch (err) {
      if (err instanceof SignInEnded) await setIntegrationStatus(ears.id, "error", err.message).catch(() => {});
      throw err;
    }
    here();
    if (!text) return fail(NOTHING, "Nobody said anything");
    s.step(STEP.heard, { text });
    s.step(STEP.think);

    for (const [id, t] of talks) if (Date.now() - t.at > REMEMBERED) talks.delete(id);
    const before = talks.get(s.id)?.said ?? [], goesOn = s.talks();
    let done = "", wrong = "", ended = false;
    const { words, asks } = await (await assistant()).answerVoice({
      said: text, before, home, who, email: s.name, asker: s.id, aloud: { later: t => { later(ears, who, text, t).catch(err => console.error(`[voice] ${s.name}: ${describeError(err)}`)); } }, goodbye: goesOn ? () => { ended = true; } : undefined, signal,
      send: e => { if (e.type === "did") done = [done, ...e.done, ...e.failed].filter(Boolean).join(", "); else if (e.type === "error") wrong = e.error; },
    });
    here();
    if (ended) { s.told(null); s.step(STEP.thought); return s.step(STEP.over); }
    const say = words || wrong, back = !wrong && (goesOn || asks || isQuestion(words));
    if (!say && !done) throw new Error("The AI didn't answer");
    if (!wrong) remember([{ role: "user", text }, { role: "assistant", text: [done && `Done: ${done}`, words].filter(Boolean).join(". ").slice(0, 2000) }]);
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
