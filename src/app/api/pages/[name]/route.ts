import { NextResponse } from "next/server";
import { requireAccess, requireUser } from "@/lib/api-auth";
import { isPageName, loadPage, needsOf } from "@/lib/pages";

export const dynamic = "force-dynamic";

// What a page of the menu shows, read behind it (lib/pages.ts)
export async function GET(_: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  if (!isPageName(name)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const needs = needsOf(name), user = await (needs.length ? requireAccess(...needs) : requireUser());
  return NextResponse.json(await loadPage(name, user));
}
