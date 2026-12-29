"use client";

import { createContext, useContext } from "react";
import { may, type Access, type Need } from "@/lib/permissions";

const AccessContext = createContext<Access>({});

export function AccessProvider({ access, children }: { access: Access; children: React.ReactNode }) {
  return <AccessContext.Provider value={access}>{children}</AccessContext.Provider>;
}

// Whether the person signed in may do one of these: what they may not isn't offered. The server checks it again (auth.ts)
export function useMay() {
  const access = useContext(AccessContext);
  return (...any: Need[]) => may(access, ...any);
}
export const useAccess = () => useContext(AccessContext);
