// Shared by the server and the pages: the microphone button. What is said goes up as a recording, what comes of it comes back
// as it happens, a JSON line each
import { z } from "zod";
import { sceneActions } from "@/lib/automations/scene-types";

// What is to be done in the home
export const voicePlan = z.object({ actions: sceneActions.max(100), scenes: z.array(z.number().int().positive()).max(10), flows: z.array(z.number().int().positive()).max(10) });
export type VoicePlan = z.infer<typeof voicePlan>;

export interface Did { done: string[]; failed: string[]; number?: number }   // number: of what was made, for the AI

export type VoiceEvent =
  | { type: "heard"; text: string }
  | { type: "status"; text: string }
  | { type: "confirm"; id: string; what: string[] }          // a door, an alarm, a removal: done once a person says or presses Yes
  | ({ type: "did" } & Did)
  | { type: "answer"; text: string }
  | { type: "sound"; file: string }                          // the answer, base64
  | { type: "note"; text: string }                           // why there is no sound
  | { type: "bye" }                                          // the person ended the conversation
  | { type: "error"; error: string };

// One message of the chat on a speaker's page. who: the AI that answered, or who typed it; null: said aloud
export interface TalkLine { id: number; role: "user" | "assistant"; text: string; who: string | null; at: string }
// thinks: the AIs to choose from, how long a conversation listens, and where both are kept (the voice integration); null: something is missing
export interface Talk { said: TalkLine[]; more: boolean; notes: string[]; thinks: { id: number; patience: number; value: string; now: string; ais: { value: string; label: string }[] } | null }
export const MAX_TYPED = 2000;                               // characters of one typed question

// Said in a conversation: true, or what was said just before by both, when the voice talks by itself (live.ts)
export const spoken = z.union([z.boolean(), z.string().max(4000)]);

export const MAX_SECONDS = 30;                               // of one recording
export const MAX_SOUND = 4_000_000;                          // bytes: more than half a minute in any browser's format
