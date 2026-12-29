import crypto from "crypto";
import { shared } from "./shared";

// Tiberius asking itself, for a speaker (as-them.ts): its requests carry a secret that is made anew at every start, never
// leaves this process and is never written down
const secret = shared("inside", () => crypto.randomBytes(32));
const KEY = "x-tiberius-inside", NAME = "x-tiberius-name";

export const insideHeaders = (name: string): Record<string, string> => ({ [KEY]: secret.toString("hex"), [NAME]: encodeURIComponent(name) });

// The speaker's name; null: the request came from outside
export function insideName(headers: Headers): string | null {
  const given = headers.get(KEY);
  if (!given || !/^[0-9a-f]{64}$/.test(given) || !crypto.timingSafeEqual(Buffer.from(given, "hex"), secret)) return null;
  return decodeURIComponent(headers.get(NAME) ?? "") || "Speaker";
}
