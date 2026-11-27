import { getServerSession } from "next-auth";
import type { Session } from "next-auth";
import { authOptions } from "@/modules/platform/auth";
import type { SessionEndReason } from "@/modules/platform/auth/session-policy";

export type ServerSessionState =
  | { session: Session; ended: null }
  | { session: null; ended: SessionEndReason | null };

/** Session plus, when it has ended (idle / max age), the reason — for 401 bodies. */
export async function getServerSessionState(): Promise<ServerSessionState> {
  let session: Session | null = null;
  try {
    session = await getServerSession(authOptions);
  } catch {
    return { session: null, ended: null };
  }
  if (!session) return { session: null, ended: null };
  if (session.error === "SessionExpired") {
    return { session: null, ended: session.sessionEndReason ?? "idle" };
  }
  return { session, ended: null };
}

/** The signed-in session, or null when signed out or the session has ended. */
export async function safeGetServerSession(): Promise<Session | null> {
  return (await getServerSessionState()).session;
}
