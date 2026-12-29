import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest, NextResponse } from "next/server";
import { db } from "./db";
import { sessions, user_themes, users } from "./db/schema";
import { ownTheme } from "./design-themes";
import { ADMINISTRATOR, accessOf, may, type Need } from "./permissions";
import { getUserPermissions } from "./user-groups";
import { and, eq, lt, notInArray } from "drizzle-orm";
import crypto from "crypto";
import { SECURITY_CONVENTIONS } from "./security-conventions";

const SESSION_MAX_AGE = 7 * 24 * 60 * 60;

const { sessionCookie, formerAdminCookie } = SECURITY_CONVENTIONS;
const COOKIES = [sessionCookie, formerAdminCookie];

// Kept for the page being rendered (React's cache): the layout, the page and its parts each check the session, which
// costs one lookup per page instead of one per check. API routes look up afresh.
const getSession = cache(async () => {
  const cookieStore = await cookies();
  for (const name of COOKIES) {
    const token = cookieStore.get(name)?.value;
    if (!token) continue;
    const [session] = await db.select({ userId: sessions.userId, expiresAt: sessions.expiresAt }).from(sessions).where(eq(sessions.id, token)).limit(1);
    if (session && session.expiresAt >= new Date()) return session;
  }
  return null;
});

// Who is signed in on this browser, and may be here; null when nobody is. What they may do is looked up each time, so a
// change of it counts at once
export const currentUser = cache(async () => {
  const session = await getSession();
  if (!session) return null;

  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      username: users.username,
      displayName: users.displayName,
      disabled: users.disabled,
      // Not as one nested object: Drizzle drops a joined one whole when its first column is NULL
      theme: user_themes.theme,
      design: user_themes.design,
      glass: user_themes.glass,
    })
    .from(users)
    .leftJoin(user_themes, eq(user_themes.userId, users.id))
    .where(eq(users.id, session.userId))
    .limit(1);

  if (!row || row.disabled) return null;
  const permissions = await getUserPermissions(row.id);
  if (!permissions.length) return null;
  return { id: row.id, email: row.username ?? row.email, displayName: row.displayName, theme: ownTheme(row), isAdmin: permissions.includes(ADMINISTRATOR), access: accessOf(permissions) };
});

// Where someone who isn't signed in goes: the login page (API routes use api-auth.ts, which answers 401)
export async function requireUser(signedOut = "/login") {
  return await currentUser() ?? redirect(signedOut);
}

// Who may do one of these (permissions.ts). Every page and API of a section asks this itself: leaving it out of the menu
// protects nothing. Who may not is sent to Home
export async function requireAccess(...any: Need[]) {
  const user = await requireUser();
  return may(user.access, ...any) ? user : redirect("/");
}

// Only an administrator: What's New, and the colours everyone sees
export async function requireAdmin() {
  const user = await requireUser();
  return user.isAdmin ? user : redirect("/");
}

// One session per browser: a login ends the one before
export async function startSession(req: NextRequest, res: NextResponse, userId: number) {
  await endSessions(req, res);
  const id = crypto.randomBytes(32).toString("hex");
  await db.insert(sessions).values({ id, userId, expiresAt: new Date(Date.now() + SESSION_MAX_AGE * 1000) });
  res.cookies.set(sessionCookie, id, {
    httpOnly: true,
    secure: req.headers.get("x-forwarded-proto") === "https",
    sameSite: "lax",
    maxAge: SESSION_MAX_AGE,
    path: "/",
  });
}

const tokensOf = (req: NextRequest) => COOKIES.map(name => req.cookies.get(name)?.value).filter(t => t !== undefined);

// A new password: whoever is signed in with the old one is signed out, except the browser it was changed in
export async function endOtherSessions(req: NextRequest, userId: number) {
  const here = tokensOf(req);
  await db.delete(sessions).where(and(eq(sessions.userId, userId), here.length ? notInArray(sessions.id, here) : undefined));
}

// Once a day: those that are over
export const deleteEndedSessions = () => db.delete(sessions).where(lt(sessions.expiresAt, new Date()));

// Ends what this browser is signed in with and clears its cookies
export async function endSessions(req: NextRequest, res: NextResponse) {
  for (const token of tokensOf(req)) await db.delete(sessions).where(eq(sessions.id, token));
  for (const name of COOKIES) res.cookies.delete(name);
}
