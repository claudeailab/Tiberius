// Shared by the server and the pages (no Node imports): text messages through SMS.to
import { z } from "zod";
import type { IntegrationSummary } from "./types";

export const PHONE = /^\+[1-9]\d{6,14}$/;
export const cleanPhone = (text: string) => text.replace(/[\s().-]/g, "").replace(/^00/, "+");
const phone = z.string().transform(cleanPhone).refine(n => PHONE.test(n), "Write the number with + and its country code, such as +44 7700 900123");
export const smsPerson = z.object({ id: z.string().regex(/^[a-z0-9]{6,12}$/), name: z.string().trim().min(1, "Give the number a name").max(100), number: phone });
export type SmsPerson = z.infer<typeof smsPerson>;
export const smsPeople = z.object({ people: z.array(smsPerson).max(500).refine(p => new Set(p.map(x => x.id)).size === p.length, "Two people have the same id") });

export const SMS_LONGEST = 1000;
// Who gets one: somebody of the list ("p:" and their id), or a number
export const smsTo = z.array(z.string().regex(/^(p:[a-z0-9]{6,12}|\+[1-9]\d{6,14})$/)).min(1, "Choose who gets it").max(100);
export const smsInput = z.object({ to: smsTo, message: z.string().trim().min(1, "Write the message").max(SMS_LONGEST) });

export interface SmsSent { id: string; to: string; name?: string; message: string; status: string; at: string }
export interface SmsInfo { people: SmsPerson[]; balance: string | null; sent: SmsSent[]; error?: string; integration: IntegrationSummary }

// How many messages it is paid as: 160 characters, or 70 with letters outside the GSM alphabet; long ones are cut into smaller parts
const GSM = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/, DOUBLE = /[\^{}\\[~\]|€]/g;
export function smsParts(text: string): number {
  const gsm = GSM.test(text), n = text.length + (gsm ? text.match(DOUBLE)?.length ?? 0 : 0), [one, many] = gsm ? [160, 153] : [70, 67];
  return n <= one ? 1 : Math.ceil(n / many);
}

// SMS.to's words for how far a message is (its article "How to check SMS logs and status")
export const SMS_STATES: Record<string, { label: string; tone: "good" | "wait" | "bad" }> = {
  DELIVERED: { label: "Delivered", tone: "good" }, SENT: { label: "Sent", tone: "wait" }, SCHEDULED: { label: "Scheduled", tone: "wait" }, EXPIRED: { label: "Not confirmed", tone: "wait" },
  FAILED: { label: "Failed", tone: "bad" }, REJECTED: { label: "Refused: check the number", tone: "bad" }, NO_FUNDS: { label: "No credit", tone: "bad" }, UNSUBSCRIBED: { label: "They opted out", tone: "bad" },
};
// SMS.to may still say something else about it
export const stillOnItsWay = (s: string) => !["DELIVERED", "FAILED", "REJECTED", "NO_FUNDS", "UNSUBSCRIBED", "EXPIRED"].includes(s.toUpperCase());
export const smsState = (s: string) => SMS_STATES[s.toUpperCase()] ?? { label: "On its way", tone: "wait" as const };
