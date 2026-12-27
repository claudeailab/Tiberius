import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { push_subscriptions } from "@/lib/db/schema";
import { iphoneEndpoint } from "@/lib/notifications/iphone";
import { isPhoneKey } from "@/lib/notifications/seal";
import { endpointIdOf } from "@/lib/push-devices";

const phone = z.object({ token: z.string().regex(/^[0-9a-f]{64,200}$/), sandbox: z.boolean() });
// known: the app said the same before, so it isn't added again when it was removed here
const schema = phone.extend({ key: z.string().max(100).refine(isPhoneKey), name: z.string().trim().min(1).max(100), known: z.boolean() });

// The iPhone app gives where its notifications go, each time it is opened. The answer is how the pages know this device
export async function POST(req: NextRequest) {
  const user = await requireUser();
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  const { token, sandbox, key, name, known } = parsed.data, endpoint = iphoneEndpoint(token, sandbox), here = eq(push_subscriptions.endpoint, endpoint);
  const [row] = await db.select().from(push_subscriptions).where(here).limit(1);
  // Another person signed in on this iPhone: from now on it is theirs
  if (row) await db.update(push_subscriptions).set({ userId: user.id, p256dh: key, label: name, ...(row.userId === user.id && known ? {} : { enabled: true }) }).where(here);
  else if (!known) await db.insert(push_subscriptions).values({ userId: user.id, endpoint, p256dh: key, auth: "", label: name });
  return NextResponse.json({ id: endpointIdOf(endpoint) });
}

// The app forgets this Tiberius
export async function DELETE(req: NextRequest) {
  const user = await requireUser();
  const parsed = phone.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  await db.delete(push_subscriptions).where(and(eq(push_subscriptions.userId, user.id), eq(push_subscriptions.endpoint, iphoneEndpoint(parsed.data.token, parsed.data.sandbox))));
  return NextResponse.json({ ok: true });
}
