import type { Said } from "@/lib/ai-chat/types";

// Shared by the server and the pages: the chats of a person
export const CHAT_NAME = 60;   // characters
export interface ChatCard { id: string; name: string; used: string; working: boolean }   // working: the AI is answering in it
export interface ChatTalk { said: Said[]; working: { text: string; status: string } | null }   // working: what was asked, and what is being done for it
