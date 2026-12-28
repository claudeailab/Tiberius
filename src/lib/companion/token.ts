import { createHash, randomBytes } from "crypto";

// Bitfocus Companion's access token: shown once, when it is made; only its hash is kept
export const hashOf = (token: string) => createHash("sha256").update(token).digest("hex");
export const newToken = () => `tiberius_${randomBytes(32).toString("base64url")}`;
