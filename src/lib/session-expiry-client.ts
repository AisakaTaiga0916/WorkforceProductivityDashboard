"use client";

import type { Session } from "next-auth";
import { signOut } from "next-auth/react";
import { isJwtSessionExpired, sanitizeCallbackUrl } from "@/lib/session-expiry";
import {
  isSessionEndReason,
  sessionEndedSignInUrl,
  type SessionEndReason,
} from "@/modules/platform/auth/session-policy";

export { isAuthRequiredPath } from "@/lib/session-expiry";

export function isSessionExpired(session: Session | null | undefined): boolean {
  if (!session) return false;
  return isJwtSessionExpired({
    error: session.error,
    sessionExpiresAt: session.sessionExpiresAt,
    exp: session.expires ? Math.floor(new Date(session.expires).getTime() / 1000) : undefined,
  });
}

/** Reason a session ended, from the session itself (defaults to idle). */
export function sessionEndReasonOf(session: Session | null | undefined): SessionEndReason {
  if (isSessionEndReason(session?.sessionEndReason)) return session.sessionEndReason;
  if (
    typeof session?.maxAgeExpiresAt === "number" &&
    Date.now() / 1000 >= session.maxAgeExpiresAt
  ) {
    return "max_age";
  }
  return "idle";
}

export function sessionExpiresAtMs(session: Session | null | undefined): number | null {
  if (!session) return null;
  if (typeof session.sessionExpiresAt === "number") return session.sessionExpiresAt * 1000;
  if (session.expires) {
    const ms = new Date(session.expires).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

let loggingOut = false;

/**
 * Clear the session and send the user to sign-in with the reason banner. Runs once per page
 * (several triggers can fire together: expiry timer, 401 from an API, the logout splash).
 */
export function logoutExpiredSession(reason: SessionEndReason = "idle") {
  if (loggingOut) return;
  loggingOut = true;
  try {
    // Tab-scoped client state (e.g. remembered report filters) belongs to the ended session.
    window.sessionStorage.clear();
  } catch {
    // Storage can be unavailable (private mode); signing out still proceeds.
  }
  void signOut({ callbackUrl: sessionEndedSignInUrl(reason) });
}

/** Unauthenticated visit to a protected route — sign-in with a safe return path. */
export function redirectToSignIn(pathname?: string, search = "") {
  const returnPath =
    pathname && pathname.length > 0
      ? sanitizeCallbackUrl(`${pathname}${search}`)
      : "/";
  if (returnPath === "/") {
    window.location.replace("/signin");
    return;
  }
  window.location.replace(`/signin?callbackUrl=${encodeURIComponent(returnPath)}`);
}
