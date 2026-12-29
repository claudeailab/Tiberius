import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { iphones, iphones_removed } from "@/lib/db/schema";
import { idOf } from "@/lib/notifications/iphones";
import { isPhoneKey } from "@/lib/notifications/seal";

const phone = z.object({ token: z.string().regex(/^[0-9a-f]{64,200}$/), sandbox: z.boolean() });
// known: the app said the same before and nobody asked for it now, so it isn't added again if it was removed here
const schema = phone.extend({ key: z.string().max(100).refine(isPhoneKey), name: z.string().trim().min(1).max(100), known: z.boolean() });

// The iPhone app gives where its notifications go, each time it is opened. The answer is how the pages know this device
export async function POST(req: NextRequest) {
  const user = await requireUser();
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { token, sandbox, key: publicKey, name: label, known } = parsed.data, here = eq(iphones.token, token), hash = idOf(token);
  const [row] = await db.select().from(iphones).where(here).limit(1);
  // Another person signed in on this iPhone: from now on it is theirs
  if (row) await db.update(iphones).set({ userId: user.id, sandbox, publicKey, label, ...(row.userId === user.id && known ? {} : { enabled: true }) }).where(here);
  else {
    // Known to the app but not here: removed by this person, or this is a new database, which has to get it again
    const removed = known && (await db.select().from(iphones_removed).where(and(eq(iphones_removed.hash, hash), eq(iphones_removed.userId, user.id))).limit(1)).length;
    if (!removed) await db.insert(iphones).values({ userId: user.id, token, sandbox, publicKey, label });
  }
  if (!known) await db.delete(iphones_removed).where(eq(iphones_removed.hash, hash));
  return NextResponse.json({ id: hash });
}

// The app forgets this Tiberius, maybe long after its sign-in there ended: knowing the token, which only the iPhone, the
// relay and this server do, is enough to stop its notifications, and does nothing else
export async function DELETE(req: NextRequest) {
  const parsed = phone.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  await db.delete(iphones).where(eq(iphones.token, parsed.data.token));
  return NextResponse.json({ ok: true });
}
