import { NextRequest, NextResponse } from "next/server";
import { getBaseUrl } from "@/lib/base-url";

// Where an API route leads who may not use it (src/lib/api-auth.ts), as signed-out does without a session
function answer(req: NextRequest) {
  if (req.method === "GET" && req.headers.get("accept")?.includes("text/html")) return NextResponse.redirect(`${getBaseUrl(req)}/`);
  return NextResponse.json({ error: "You don't have access to this. An administrator can give it to you" }, { status: 403 });
}
export { answer as GET, answer as POST, answer as PUT, answer as PATCH, answer as DELETE };
