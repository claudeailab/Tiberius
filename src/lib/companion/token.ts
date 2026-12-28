import { createHash, randomBytes } from "crypto";

// Bitfocus Companion's access token: only its hash is kept, so one made here is shown once. One from docker-compose.yml is there to be
// read, and its page shows it (the user's wish)
export const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
export const newToken = () => `tiberius_${randomBytes(32).toString("base64url")}`;

// The one in docker-compose.yml, when it adds the integration
export function composeToken(): string | null {
  const read = (key: string) => (process.env[`TIBERIUS_COMPANION_${key}`] ?? "").trim(), token = read("TOKEN");
  return /^(true|yes|on|1)$/i.test(read("ENABLED")) && /^[!-~]{24,200}$/.test(token) ? token : null;
}
export const isComposeToken = (hash: string) => { const token = composeToken(); return token !== null && hashOf(token) === hash; };
