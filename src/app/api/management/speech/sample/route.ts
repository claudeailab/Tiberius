import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { isEars, sampleOf } from "@/lib/integrations/speech";
import { getIntegration } from "@/lib/integrations/store";

// How a voice sounds: ElevenLabs's own sample costs nothing, OpenAI's is spoken when it is asked for
export async function GET(req: NextRequest) {
  await requireAccess("integrations");
  const { searchParams: q } = req.nextUrl, i = await getIntegration(Number(q.get("id")) || 0);
  const sound = i && isEars(i) ? await sampleOf(i, q.get("voice") ?? "").catch(() => null) : null;
  if (!sound) return NextResponse.json({ error: "This voice has no sample" }, { status: 404 });
  return new Response(new Uint8Array(sound.file), { headers: { "Content-Type": sound.type, "Cache-Control": "private, max-age=86400" } });
}
