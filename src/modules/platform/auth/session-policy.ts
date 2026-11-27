/**
 * Session policy — the single source for session lifetime rules (server, proxy, client).
 * Pure and runtime-agnostic: safe to import from proxy.ts and client components.
 *
 * Rules
 * - `loginAt` is stamped once at sign-in and never moves.
 * - Sliding idle window: the session ends 15 minutes after the last activity.
 * - Absolute max age: the session ends 12 hours after sign-in, even while active.
 *   Activity never extends the idle deadline past that point.
 * - On expiry the user is signed out and sent to `/signin?reason=idle|max_age`.
 *
 * What counts as activity (extends the idle window)
 * - Navigating between pages, clicking, or typing in the app — the client sends a
 *   throttled activity ping (`useSession().update({ activity: true })`).
 * - Pressing "Stay signed in" on the idle warning.
 *
 * What does not count
 * - Background polling (sidebar counts, notifications) and plain session reads such as
 *   window-focus refetches. Otherwise an open, unattended tab would never go idle.
 * - Mouse movement alone.
 */

/** Sliding idle window. */
export const SESSION_SLIDING_SECONDS = 15 * 60;
/** Absolute session length from sign-in. */
export const SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;
/** Show the "you will be signed out" warning this long before an idle logout. */
export const SESSION_WARNING_SECONDS = 2 * 60;
/** Client sends at most one activity ping per this interval. */
export const SESSION_ACTIVITY_PING_SECONDS = 60;

export type SessionEndReason = "idle" | "max_age";

/** Session clock fields carried on the JWT (Unix seconds). */
export type SessionClock = {
  loginAt?: number | null;
  idleExpiresAt?: number | null;
};

export function maxAgeExpiresAt(loginAt: number): number {
  return loginAt + SESSION_MAX_AGE_SECONDS;
}

/** Next idle deadline after activity at `now`, never past the max-age cap. */
export function nextSlidingExpiresAt(nowUnixSeconds: number, loginAt: number): number {
  return Math.min(nowUnixSeconds + SESSION_SLIDING_SECONDS, maxAgeExpiresAt(loginAt));
}

/** Why the session has ended, or null while it is still valid. Max age wins over idle. */
export function sessionEndReason(
  clock: SessionClock,
  nowUnixSeconds: number,
): SessionEndReason | null {
  const loginAt = clock.loginAt;
  if (typeof loginAt !== "number" || !Number.isFinite(loginAt)) return null;
  if (nowUnixSeconds >= maxAgeExpiresAt(loginAt)) return "max_age";
  const idle = clock.idleExpiresAt;
  if (typeof idle === "number" && Number.isFinite(idle) && nowUnixSeconds >= idle) return "idle";
  return null;
}

/** The moment the session ends if nothing else happens (earlier of idle and max age). */
export function sessionExpiresAt(clock: Required<{ loginAt: number }> & SessionClock): number {
  const cap = maxAgeExpiresAt(clock.loginAt);
  const idle = clock.idleExpiresAt;
  return typeof idle === "number" && Number.isFinite(idle) ? Math.min(idle, cap) : cap;
}

/** Which rule will end the session next (for the client warning). */
export function upcomingEndReason(clock: Required<{ loginAt: number }> & SessionClock): SessionEndReason {
  const idle = clock.idleExpiresAt;
  return typeof idle === "number" && idle < maxAgeExpiresAt(clock.loginAt) ? "idle" : "max_age";
}

export function isSessionEndReason(value: unknown): value is SessionEndReason {
  return value === "idle" || value === "max_age";
}

/** Body of a 401 for an expired session. */
export function sessionExpiredBody(reason: SessionEndReason | null) {
  return { error: "session_expired" as const, reason: reason ?? "idle" };
}

/** Sign-in page URL shown after a session ends. */
export function sessionEndedSignInUrl(reason: SessionEndReason | null, callbackPath?: string | null) {
  const params = new URLSearchParams({ reason: reason ?? "idle" });
  if (callbackPath && callbackPath !== "/") params.set("callbackUrl", callbackPath);
  return `/signin?${params.toString()}`;
}
