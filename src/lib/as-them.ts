import type { NextRequest } from "next/server";
import { getClientIp } from "./client-ip";

// What says who sent a request and where from: with it an AI calls Tiberius's own addresses for them (voice/system.ts)
const THEIRS = ["cookie", "user-agent", "accept-language", "host", "x-forwarded-host", "x-forwarded-proto"];
export const asThem = (req: NextRequest): Record<string, string> => ({
  ...Object.fromEntries(THEIRS.flatMap(h => { const v = req.headers.get(h); return v ? [[h === "host" ? "x-forwarded-host" : h, v]] : []; })),
  "x-forwarded-for": getClientIp(req),
});
