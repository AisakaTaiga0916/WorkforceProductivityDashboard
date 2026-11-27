"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  isAuthRequiredPath,
  isSessionExpired,
  logoutExpiredSession,
  redirectToSignIn,
  sessionEndReasonOf,
  sessionExpiresAtMs,
} from "@/lib/session-expiry-client";
import {
  SESSION_ACTIVITY_PING_SECONDS,
  SESSION_WARNING_SECONDS,
  isSessionEndReason,
} from "@/modules/platform/auth/session-policy";

/** Same-origin app API call (not NextAuth's own endpoints). */
function isAppApiRequest(input: RequestInfo | URL): boolean {
  try {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, window.location.origin);
    return (
      url.origin === window.location.origin &&
      url.pathname.startsWith("/api/") &&
      !url.pathname.startsWith("/api/auth/")
    );
  } catch {
    return false;
  }
}

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Enforces the session policy in the browser (the server enforces it too):
 * activity pings extend the idle window, an expiry timer re-checks with the server before
 * signing out (activity in another tab counts), a warning offers "Stay signed in", and any
 * API 401 with `session_expired` sends the user to sign-in with the reason.
 */
export function SessionExpiryGuard() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { data: session, status, update } = useSession();
  const updateRef = useRef(update);
  const lastPingRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    updateRef.current = update;
  }, [update]);

  const active = status === "authenticated" && Boolean(session) && !isSessionExpired(session);
  const expiresAtMs = active ? sessionExpiresAtMs(session) : null;

  // Signed out on a protected page, or a session the server already marked as ended.
  useLayoutEffect(() => {
    if (status === "loading") return;
    if (session && isSessionExpired(session)) {
      logoutExpiredSession(sessionEndReasonOf(session));
      return;
    }
    if (status === "unauthenticated" && isAuthRequiredPath(pathname)) {
      const search = searchParams.toString() ? `?${searchParams.toString()}` : "";
      redirectToSignIn(pathname, search);
    }
  }, [pathname, searchParams, session, status]);

  // Any app API answering 401 session_expired ends the session in the UI too.
  useEffect(() => {
    const original = window.fetch;
    const patched: typeof window.fetch = async (input, init) => {
      const res = await original(input, init);
      if (res.status === 401 && isAppApiRequest(input)) {
        void res
          .clone()
          .json()
          .then((body: { error?: unknown; reason?: unknown } | null) => {
            if (body?.error !== "session_expired") return;
            logoutExpiredSession(isSessionEndReason(body.reason) ? body.reason : "idle");
          })
          .catch(() => undefined);
      }
      return res;
    };
    window.fetch = patched;
    return () => {
      if (window.fetch === patched) window.fetch = original;
    };
  }, []);

  // Activity (navigation, clicks, typing) extends the idle window — at most once a minute.
  useEffect(() => {
    if (!active) return;
    const ping = () => {
      const now = Date.now();
      if (now - lastPingRef.current < SESSION_ACTIVITY_PING_SECONDS * 1000) return;
      lastPingRef.current = now;
      void updateRef.current({ activity: true });
    };
    ping();
    window.addEventListener("pointerdown", ping, { capture: true, passive: true });
    window.addEventListener("keydown", ping, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", ping, { capture: true });
      window.removeEventListener("keydown", ping, { capture: true });
    };
  }, [active, pathname]);

  // At the deadline, re-check with the server before signing out; tick during the warning.
  useEffect(() => {
    if (!expiresAtMs) return;
    const warnAtMs = expiresAtMs - SESSION_WARNING_SECONDS * 1000;
    let ticker: number | null = null;
    const startTicking = () => {
      setNowMs(Date.now());
      ticker = window.setInterval(() => setNowMs(Date.now()), 1000);
    };
    const warnTimer = window.setTimeout(startTicking, Math.max(0, warnAtMs - Date.now()));
    const expiryTimer = window.setTimeout(
      () => {
        void updateRef.current().then((fresh) => {
          if (!fresh || isSessionExpired(fresh)) {
            logoutExpiredSession(sessionEndReasonOf(fresh ?? session));
          }
        });
      },
      Math.max(0, expiresAtMs - Date.now()),
    );
    return () => {
      window.clearTimeout(warnTimer);
      window.clearTimeout(expiryTimer);
      if (ticker != null) window.clearInterval(ticker);
    };
  }, [expiresAtMs, session]);

  // Coming back to a tab after a long time away: confirm with the server.
  useEffect(() => {
    if (!active) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const deadline = sessionExpiresAtMs(session);
      if (deadline && Date.now() >= deadline) {
        void updateRef.current().then((fresh) => {
          if (!fresh || isSessionExpired(fresh)) {
            logoutExpiredSession(sessionEndReasonOf(fresh ?? session));
          }
        });
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [active, session]);

  if (!active || !expiresAtMs) return null;
  const remainingMs = expiresAtMs - nowMs;
  if (remainingMs > SESSION_WARNING_SECONDS * 1000 || remainingMs <= 0) return null;

  const idleEnds =
    typeof session?.idleExpiresAt === "number" &&
    (typeof session.maxAgeExpiresAt !== "number" || session.idleExpiresAt < session.maxAgeExpiresAt);

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom,0px))] z-[400] mx-auto flex max-w-md flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/60 bg-white px-4 py-3 text-sm shadow-xl dark:border-amber-500/40 dark:bg-zinc-900"
    >
      <p className="min-w-0 flex-1 text-zinc-800 dark:text-zinc-100">
        {idleEnds ? (
          <>
            You&apos;ll be signed out in{" "}
            <strong className="tabular-nums">{formatCountdown(remainingMs)}</strong> because of
            inactivity.
          </>
        ) : (
          <>
            Your session reaches its time limit in{" "}
            <strong className="tabular-nums">{formatCountdown(remainingMs)}</strong>. Save your
            work — you&apos;ll need to sign in again.
          </>
        )}
      </p>
      {idleEnds ? (
        <button
          type="button"
          onClick={() => {
            lastPingRef.current = Date.now();
            void updateRef.current({ activity: true });
          }}
          className="shrink-0 rounded-lg bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-500"
        >
          Stay signed in
        </button>
      ) : null}
    </div>
  );
}
