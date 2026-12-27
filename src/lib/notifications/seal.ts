import crypto from "crypto";

// Seals a message for one iPhone: only the app there can open it (ios/Shared/Sealed.swift does the reverse). The relay and
// Apple carry it without being able to read it. Each message has a key pair of its own, agreed with the phone's public key
const MOST = 2400;   // bytes of text: sealed and written as base64 it stays below what Apple takes

export function seal(message: { title: string; body: string }, phoneKey: string): string {
  const phone = Buffer.from(phoneKey, "base64"), own = crypto.createECDH("prime256v1"), mine = own.generateKeys();
  const key = Buffer.from(crypto.hkdfSync("sha256", own.computeSecret(phone), Buffer.concat([mine, phone]), "tiberius-notification", 32));
  const nonce = crypto.randomBytes(12), cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
  const title = message.title.slice(0, 200);
  let body = message.body, text = JSON.stringify({ title, body });
  while (Buffer.byteLength(text) > MOST) {
    body = [...body].slice(0, Math.floor([...body].length * 0.9)).join("");
    text = JSON.stringify({ title, body: `${body}…` });
  }
  return Buffer.concat([mine, nonce, cipher.update(text, "utf8"), cipher.final(), cipher.getAuthTag()]).toString("base64");
}

// A public key as the app gives it: a point on the curve, not compressed
export function isPhoneKey(key: string): boolean {
  const raw = Buffer.from(key, "base64");
  if (raw.length !== 65 || raw[0] !== 4) return false;
  try { const own = crypto.createECDH("prime256v1"); own.generateKeys(); own.computeSecret(raw); return true; } catch { return false; }
}
