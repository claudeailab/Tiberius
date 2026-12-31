// Shared by the server and the pages: the talk with the AI about one flow, scene, dashboard or floorplan

// The longest message: room for a pasted export of another system
export const MAX_MESSAGE = 60_000;

// What the AI remembers from one chat to the next (memory.ts), and where it holds
export const MEMORY_PLACES = ["flow", "scene", "dashboard"] as const;
export type MemoryPlace = (typeof MEMORY_PLACES)[number];
export const MEMORY_LENGTH = 300;
export interface MemoryEntry { id: number; place: MemoryPlace | "all"; everywhere: boolean; text: string; from: { kind: MemoryPlace; name: string | null } | null }   // from: the chat it was said in (name null: that was removed); null: added by hand
// Remembered in an answer. was: what it took the place of; gone: forgotten
export interface Noted { id: number; text: string; everywhere: boolean; was?: { text: string; everywhere: boolean }; gone?: boolean }

export interface Said { role: "user" | "assistant"; text: string; error?: string; noted?: Noted[] }

// What an answer brings, one JSON line each: what the AI is doing, its words as they come, what it built
export type ChatEvent<T> =
  | { type: "status"; text: string }
  | { type: "text"; text: string }
  | { type: "result"; result: T }
  | { type: "noted"; note: Noted }
  | { type: "bye" }                      // a spoken conversation is over: the person said so
  | { type: "error"; error: string };

// Words as they are kept and shown: no blank start, no gaps between what was said before and after a step
export const joined = (text: string, more: string) => (text + more).replace(/^\s+/, "").replace(/\n{3,}/g, "\n\n");
