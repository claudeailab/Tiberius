import { NextRequest } from "next/server";
import { requireAccess } from "@/lib/api-auth";
import { DEVICES_SHOWN } from "@/lib/permissions";
import { findSongs } from "@/lib/integrations/spotify";
import { getIntegration } from "@/lib/integrations/store";

// Spotify's search (?q=): songs, artists, albums and playlists to play
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  await requireAccess(...DEVICES_SHOWN);
  return findSongs(await getIntegration(Number((await ctx.params).id) || 0), req.nextUrl.searchParams.get("q"));
}
