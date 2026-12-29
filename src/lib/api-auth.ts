import { redirect } from "next/navigation";
import * as auth from "./auth";
import { may, type Need } from "./permissions";

// The checks of the pages (auth.ts), for API routes: without a session they answer 401, without the right 403, never a page
const SIGNED_OUT = "/api/auth/signed-out", NO_ACCESS = "/api/auth/no-access";
export const requireUser = () => auth.requireUser(SIGNED_OUT);
export async function requireAccess(...any: Need[]) {
  const user = await requireUser();
  return may(user.access, ...any) ? user : redirect(NO_ACCESS);
}
export async function requireAdmin() {
  const user = await requireUser();
  return user.isAdmin ? user : redirect(NO_ACCESS);
}
