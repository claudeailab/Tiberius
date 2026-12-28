import net from "net";
import { shared } from "@/lib/shared";
import { RATE } from "./output";

// What a HomePod plays, on other speakers at the same moment (an Echo Dot with TECHO5): they are clients of a Snapcast
// server, which is this file (snapcast, doc/binary_protocol.md; whole numbers little-endian). Such a speaker keeps asking the
// time, and gets the sound well before it is heard, with the moment each piece is due

const FIRST_PORT = 1704;                                  // Snapcast's own; another one when something else has it
const OUT = 48_000, BUFFER = 1000;                        // the rate these speakers take; ms between a piece's time and hearing it
const PIECE = 1152;                                       // frames sent at once (24 ms)
const BEHIND = 2_000_000;                                 // bytes waiting for a speaker that doesn't take them: it connects again
const HEADER = 1, CHUNK = 2, SETTINGS = 3, TIME = 4, HELLO = 5, BASE = 26;

// ---- 44.1 kHz to 48 kHz ----

const UP = 160, DOWN = 147, HALF = 16;                    // 48000 / 44100; input samples looked at on each side
let table: Float32Array | null = null;
function kernel(): Float32Array {
  if (table) return table;
  const t = new Float32Array(UP * HALF * 2);
  for (let phase = 0; phase < UP; phase++) {
    let sum = 0;
    for (let j = 0; j < HALF * 2; j++) {
      const x = j - (HALF - 1) - phase / UP, y = Math.PI * x * 0.96;
      const v = (x === 0 ? 1 : Math.sin(y) / y) * (Math.abs(x) >= HALF ? 0 : 0.42 + 0.5 * Math.cos(Math.PI * x / HALF) + 0.08 * Math.cos(2 * Math.PI * x / HALF));
      sum += t[phase * HALF * 2 + j] = v;
    }
    for (let j = 0; j < HALF * 2; j++) t[phase * HALF * 2 + j] /= sum;
  }
  return table = t;
}

// 16-bit stereo in, a part at a time; what comes out belongs to the same moments
export function resampler() {
  const k = kernel();
  let left = new Float32Array(HALF - 1), right = new Float32Array(HALF - 1), at = 0;   // at: the next sample's place, in 1/160 of an input sample
  return (pcm: Buffer): Buffer => {
    const n = pcm.length >> 2, had = left.length, l = new Float32Array(had + n), r = new Float32Array(had + n);
    l.set(left); r.set(right);
    for (let i = 0; i < n; i++) { l[had + i] = pcm.readInt16LE(i * 4); r[had + i] = pcm.readInt16LE(i * 4 + 2); }
    const most = Math.max(0, Math.ceil(((l.length - HALF * 2 + 1) * UP - at) / DOWN)), out = Buffer.allocUnsafe(most * 4);
    for (let i = 0; i < most; i++, at += DOWN) {
      const from = Math.floor(at / UP), row = (at % UP) * HALF * 2;
      let a = 0, b = 0;
      for (let j = 0; j < HALF * 2; j++) { const v = k[row + j]; a += l[from + j] * v; b += r[from + j] * v; }
      out.writeInt16LE(Math.max(-32_768, Math.min(32_767, Math.round(a))), i * 4);
      out.writeInt16LE(Math.max(-32_768, Math.min(32_767, Math.round(b))), i * 4 + 2);
    }
    const used = Math.min(l.length, Math.floor(at / UP));
    left = l.slice(used); right = r.slice(used); at -= used * UP;
    return out;
  };
}

// ---- The messages ----

const now = () => Math.round((performance.timeOrigin + performance.now()) * 1000);   // microseconds; never jumps
function message(type: number, body: Buffer, answers = 0): Buffer {
  const b = Buffer.alloc(BASE), at = now();
  b.writeUInt16LE(type, 0); b.writeUInt16LE(answers, 4);
  b.writeInt32LE(Math.floor(at / 1e6), 6); b.writeInt32LE(at % 1e6, 10);
  b.writeUInt32LE(body.length, 22);
  return Buffer.concat([b, body]);
}
const sized = (b: Buffer) => { const n = Buffer.alloc(4); n.writeUInt32LE(b.length); return Buffer.concat([n, b]); };
const settings = (later: number) => message(SETTINGS, sized(Buffer.from(JSON.stringify({ bufferMs: BUFFER, latency: -later, muted: false, volume: 100 }))));
function streamHeader(): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36, 4); h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(OUT, 24); h.writeUInt32LE(OUT * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36);
  return message(HEADER, Buffer.concat([sized(Buffer.from("pcm")), sized(h)]));
}
function piece(at: number, pcm: Buffer): Buffer {
  const t = Buffer.alloc(8);
  t.writeInt32LE(Math.floor(at / 1e6), 0); t.writeInt32LE(Math.round(at % 1e6), 4);
  return message(CHUNK, Buffer.concat([t, sized(pcm)]));
}

// ---- One HomePod's sound ----

export class Room {
  readonly speakers = new Map<string, number>();          // address → how much later it is heard there (ms)
  private began = 0;                                      // when the timeline's first packet is heard (µs)
  private expected = -1;                                  // the packet that comes next
  private convert = resampler();
  private from = 0;                                       // when the first frame of `made` is heard (µs)
  private frames = 0;                                     // made since `from`
  private made: Buffer[] = [];

  private to(b: Buffer) { for (const c of state.clients) if (this.speakers.has(c.ip) && c.greeted) write(c, b); }

  // The timeline (again): its first packet is heard at `heard` (performance.now()). What is still waiting is dropped
  start(heard: number) {
    this.began = (performance.timeOrigin + heard) * 1000;
    this.expected = -1;
    this.to(streamHeader());
  }
  send(n: number, pcm: Buffer) {
    if (n !== this.expected) {
      this.convert = resampler();
      this.made = [];
      this.frames = 0;
      this.from = this.began + n * (pcm.length / 4) / RATE * 1e6;
    }
    this.expected = n + 1;
    this.made.push(this.convert(pcm));
    const all = this.made.reduce((sum, b) => sum + b.length, 0) / 4;
    if (all < PIECE) return;
    this.to(piece(this.from + this.frames / OUT * 1e6 - BUFFER * 1000, Buffer.concat(this.made)));
    this.frames += all;
    this.made = [];
  }
  // Paused, skipped, over: silent at once
  cut() { this.expected = -1; this.to(streamHeader()); }

  // How much later it is heard on one of them, at once
  later(ip: string, ms: number) {
    if (this.speakers.get(ip) === ms) return;
    this.speakers.set(ip, ms);
    for (const c of state.clients) if (c.ip === ip && c.greeted) write(c, settings(ms));
  }
  remove(ip: string) { this.speakers.delete(ip); for (const c of state.clients) if (c.ip === ip) c.socket.destroy(); }
  has(ip: string) { return [...state.clients].some(c => c.ip === ip && c.greeted); }
}

// ---- The server: only speakers that belong to a room are let in ----

interface Client { ip: string; socket: net.Socket; greeted: boolean; rest: Buffer }
const state = shared("in step", () => ({ server: null as net.Server | null, port: 0, opening: null as Promise<number> | null, clients: new Set<Client>(), rooms: new Set<Room>() }));

function write(c: Client, b: Buffer) {
  if (c.socket.writableLength > BEHIND) { c.socket.destroy(); return; }
  c.socket.write(b);
}

function take(c: Client) {
  while (c.rest.length >= BASE) {
    const size = c.rest.readUInt32LE(22), type = c.rest.readUInt16LE(0);
    if (size > 65_536) { c.socket.destroy(); return; }
    if (c.rest.length < BASE + size) return;
    if (type === TIME) {
      const sent = c.rest.readInt32LE(6) * 1e6 + c.rest.readInt32LE(10), took = now() - sent, b = Buffer.alloc(8);
      b.writeInt32LE(Math.floor(took / 1e6), 0); b.writeInt32LE(took - Math.floor(took / 1e6) * 1e6, 4);
      write(c, message(TIME, b, c.rest.readUInt16LE(2)));
    }
    if (type === HELLO) {
      c.greeted = true;
      write(c, settings([...state.rooms].find(r => r.speakers.has(c.ip))?.speakers.get(c.ip) ?? 0));
      write(c, streamHeader());
    }
    c.rest = c.rest.subarray(BASE + size);
  }
}

function serve(): Promise<number> {
  if (state.server) return Promise.resolve(state.port);
  return state.opening ??= (async () => {
    const server = net.createServer(socket => {
      const ip = (socket.remoteAddress ?? "").replace(/^::ffff:/, "");
      socket.on("error", () => {});
      if (![...state.rooms].some(r => r.speakers.has(ip))) { socket.destroy(); return; }
      const c: Client = { ip, socket, greeted: false, rest: Buffer.alloc(0) };
      state.clients.add(c);
      socket.setNoDelay(true);
      socket.setTimeout(30_000, () => socket.destroy());  // it asks the time every second
      socket.on("data", d => { c.rest = Buffer.concat([c.rest, d]); take(c); });
      socket.on("close", () => state.clients.delete(c));
    });
    const listen = (port: number) => new Promise<void>((done, fail) => { server.once("error", fail); server.listen(port, () => { server.off("error", fail); done(); }); });
    await listen(FIRST_PORT).catch(() => listen(0));
    server.on("error", err => console.error(`[speakers together] ${err.message}`));
    server.unref();
    state.server = server;
    return state.port = (server.address() as net.AddressInfo).port;
  })().finally(() => { state.opening = null; });
}

// The port those speakers connect to
export async function openRoom(r: Room): Promise<number> { state.rooms.add(r); return serve(); }
export function closeRoom(r: Room) {
  state.rooms.delete(r);
  for (const ip of [...r.speakers.keys()]) r.remove(ip);
  if (state.rooms.size) return;
  state.server?.close();
  state.server = null;
}
