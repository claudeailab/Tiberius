// A live conversation, in the browser: the microphone goes straight to OpenAI and its voice comes back, both at the same time
// (WebRTC). What is asked for goes to the page's chat (ask), and the voice says what came of it
import { pieces } from "@/lib/voice/live";
import { soundFor, soundOver } from "./record";

// What came of what was said. say: its words; none: it was done, or not. bye: the person ended the conversation
export interface Spoken { say: string; failed?: boolean; bye?: boolean }
export interface Line { role: "user" | "assistant"; text: string }
export const SILENCE = 5 * 60_000;                          // ms: then it ends by itself
const SETTLES = 350, WAITS = 1500;                          // ms until what was said is all written down, once it is passed on
const STILL = 20_000, AGAIN = 45_000;                       // ms of work before the voice says that it goes on

// tell: something the person did on the page meanwhile, for the voice to go on from
export interface Live { end: () => void; mute: (on: boolean) => void; tell: (what: string) => void }
interface On {
  phase: (p: "listening" | "thinking" | "speaking") => void;
  lines: (l: Line[]) => void;                               // what was said last, by both
  level: (n: number) => void;                               // how loud the person is, 0 to 1
  over: (why: "silence" | "bye" | "lost" | "limit") => void;
}
type FromIt = { type: string; delta?: string; delegation?: { id: string }; reason?: string; error?: { message?: string } };

export async function openLive(sound: AudioContext, ask: (text: string, before: string) => Promise<Spoken>, before: Line[], on: On, signal: AbortSignal): Promise<Live> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("The microphone works only at Tiberius's HTTPS address");
  soundFor("play-and-record");
  const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const peer = new RTCPeerConnection(), voice = new Audio(), meters: (() => void)[] = [], wave = new Float32Array(1024);
  let open = true, look: ReturnType<typeof setInterval> | undefined, lock: { release: () => Promise<void> } | null = null;
  const shut = () => {
    open = false;
    clearInterval(look);
    mic.getTracks().forEach(t => t.stop());                 // the microphone's light goes off
    voice.pause();
    voice.srcObject = null;
    meters.forEach(m => m());
    void lock?.release().catch(() => {});
    on.level(0);
    soundOver();
  };
  const loudness = (stream: MediaStream) => {
    const from = sound.createMediaStreamSource(stream), meter = sound.createAnalyser();
    meter.fftSize = 1024;
    from.connect(meter);
    meters.push(() => from.disconnect());
    return () => { meter.getFloatTimeDomainData(wave); return Math.sqrt(wave.reduce((n, v) => n + v * v, 0) / wave.length); };
  };

  try {
    const heard = loudness(mic);
    let spoken: (() => number) | null = null;
    voice.autoplay = true;
    peer.addEventListener("track", e => { const s = new MediaStream([e.track]); voice.srcObject = s; voice.play().catch(() => {}); spoken = loudness(s); });
    for (const t of mic.getAudioTracks()) peer.addTrack(t, mic);
    const events = peer.createDataChannel("oai-events");
    const send = (e: object) => { if (events.readyState === "open") events.send(JSON.stringify({ event_id: crypto.randomUUID(), ...e })); };

    // ---- What is said ----
    const lines: (Line & { at: number; sent: number })[] = [];   // sent: how many of its characters were passed on
    let wrote = 0, last = performance.now(), sounded = 0, jobs = 0, muted = false, bye = false;
    const few = (text: string) => text.trim().split(/\s+/).length <= 3;   // a murmur in between, no answer
    const write = (role: Line["role"], delta: string) => {
      const now = performance.now(), own = lines.findLast(l => l.role === role);
      last = now;
      // Both may talk at once: words go on where the same person's last ones were, unless they are an answer to the other or come after a pause
      if (own && (own === lines.at(-1) ? now - own.at < 3000 : now - own.at < 1200 && few(lines.at(-1)!.text))) { own.text += delta; own.at = now; } else lines.push({ role, text: delta.trimStart(), at: now, sent: 0 });
      if (role === "user") wrote = now;
      on.lines(lines.slice(-4).map(({ role, text }) => ({ role, text })));
    };
    // What is passed on: what the user said last, also when the voice murmured something in between. All before it goes along
    const unsent = () => {
      let first = lines.length;
      for (let n = lines.length - 1; n >= 0; n--) {
        const l = lines[n];
        if (l.role === "user") { if (l.sent >= l.text.trimEnd().length) break; first = n; if (l.sent) break; }
        else if (first < lines.length && !few(l.text)) break;
      }
      const own = lines.slice(first).filter(l => l.role === "user"), text = own.map(l => l.text.slice(l.sent).trim()).join(" ").trim();
      const before = lines.flatMap((l, n) => { const t = (n < first || l.role !== "user" ? l.text : l.text.slice(0, l.sent)).trim(); return t && n <= first ? [`${l.role === "user" ? "User" : "You"}: ${t}`] : []; }).join("\n").slice(-3500);
      for (const l of own) l.sent = l.text.length;
      return { text, before };
    };

    // ---- What it passes on, one after the other ----
    let turn: Promise<unknown> = Promise.resolve();
    async function pass(id: string) {
      const from = performance.now();
      while (open && performance.now() - from < WAITS && performance.now() - Math.max(wrote, from) < SETTLES) await new Promise(r => setTimeout(r, 50));
      if (!open) return;
      const { text, before } = unsent();
      if (!text) { send({ type: "session.thinking.append", delegation_id: id, content: jobs ? "The backend already has this and works on it." : "The backend got no words. Ask the user briefly to say it again." }); return; }
      jobs++;
      const goesOn = (after: number): ReturnType<typeof setTimeout> => setTimeout(() => { say(id, "Still working on it, it takes a little longer."); still = goesOn(AGAIN); }, after);
      let still = goesOn(STILL);
      const run = turn.then(() => open ? ask(text.slice(0, 2000), before) : null);
      turn = run.catch(() => {});
      const did = await run.catch((): Spoken => ({ say: "That didn't work: the connection was lost.", failed: true }));
      clearTimeout(still);
      jobs--;
      last = performance.now();
      if (!open || !did) return;
      const words = pieces(did.say);
      for (const p of words.length ? words : did.bye ? [] : [did.failed ? "That didn't work." : "It is done."]) say(id, p);
      if (did.bye) { bye = true; last = performance.now(); }
    }
    const say = (id: string, content: string) => send({ type: "session.commentary.append", delegation_id: id, content });

    const end = (why?: Parameters<On["over"]>[0]) => {
      if (!open) return;
      shut();
      send({ type: "session.close" });
      setTimeout(() => peer.close(), 3000);                 // it says first that it is over
      if (why) on.over(why);
    };

    let started: () => void = () => {}, refused: (e: Error) => void = () => {};
    const ready = new Promise<void>((yes, no) => { started = yes; refused = no; });
    ready.catch(() => {});
    events.addEventListener("message", m => {
      const e = JSON.parse(String(m.data)) as FromIt;
      if (e.type === "session.started") started();
      else if (e.type === "session.input_transcript.delta" && e.delta) write("user", e.delta);
      else if (e.type === "session.output_transcript.delta" && e.delta) { write("assistant", e.delta); sounded = performance.now(); }
      else if (e.type === "session.delegation.created" && e.delegation) void pass(e.delegation.id);
      else if (e.type === "session.closed") { peer.close(); end(e.reason === "expired" ? "limit" : "lost"); }
      else if (e.type === "error") { console.warn(`[voice] ${e.error?.message}`); refused(new Error(e.error?.message ?? "The conversation didn't start")); }
    });
    events.addEventListener("close", () => { refused(new Error("The connection was lost")); end("lost"); });
    peer.addEventListener("connectionstatechange", () => { if (peer.connectionState === "failed") { refused(new Error("OpenAI can't be reached from this device: its network may block calls")); end("lost"); } });

    await peer.setLocalDescription(await peer.createOffer());
    if (peer.iceGatheringState !== "complete") await new Promise<void>(done => {
      const enough = setTimeout(done, 2000);
      peer.addEventListener("icegatheringstatechange", () => { if (peer.iceGatheringState === "complete") { clearTimeout(enough); done(); } });
    });
    const res = await fetch("/api/voice/live", { method: "POST", headers: { "Content-Type": "application/json" }, signal, body: JSON.stringify({
      sdp: peer.localDescription!.sdp, before: before.map(l => ({ role: l.role, text: l.text.trim().slice(0, 1500) })).filter(l => l.text).slice(-8),
    }) });
    const answer = await res.json().catch(() => null) as { sdp?: string; error?: string } | null;
    if (!res.ok || !answer?.sdp) throw new Error(answer?.error ?? "The conversation didn't start");
    await peer.setRemoteDescription({ type: "answer", sdp: answer.sdp });
    const late = setTimeout(() => refused(new Error("OpenAI can't be reached from this device: its network may block calls")), 15_000);
    await ready.finally(() => clearTimeout(late));
    signal.throwIfAborted();

    // A phone that locks its screen would end it
    lock = await (navigator as { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen").catch(() => null) ?? null;
    last = performance.now();
    let phase = "";
    look = setInterval(() => {
      const now = performance.now(), speaks = (spoken?.() ?? 0) > 0.008;
      if (speaks) sounded = last = now;
      on.level(muted ? 0 : Math.min(1, heard() * 8));
      const is = now - sounded < 700 ? "speaking" : jobs ? "thinking" : "listening";
      if (is !== phase) on.phase(phase = is);
      if (bye && now - last > 2500) end("bye");
      else if (!jobs && now - last > SILENCE) end("silence");
    }, 100);
    return { end: () => end(), tell: content => send({ type: "session.commentary.append", delegation_id: null, content }), mute: is => { muted = is; for (const t of mic.getAudioTracks()) t.enabled = !is; } };
  } catch (err) { shut(); peer.close(); throw err; }
}
