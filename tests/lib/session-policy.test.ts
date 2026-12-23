import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JWT } from "next-auth/jwt";

vi.mock("@/lib/portal-account", () => ({
  findPortalByEmailOnly: async () => null,
  findPortalByLogin: async () => null,
}));
vi.mock("next-auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-auth")>();
  return { ...actual, getServerSession: vi.fn() };
});

const policy = await import("@/modules/platform/auth/session-policy");
const { authOptions } = await import("@/modules/platform/auth");
const { getServerSession } = await import("next-auth");
const { requireRole } = await import("@/lib/access");

const {
  SESSION_MAX_AGE_SECONDS,
  SESSION_SLIDING_SECONDS,
  nextSlidingExpiresAt,
  sessionEndReason,
  sessionExpiresAt,
  sessionPolicyForRole,
  SESSION_ROLE_POLICIES,
} = policy;

const T0 = Math.floor(new Date("2026-10-27T01:00:00.000Z").getTime() / 1000);
const PERSONNEL_IDLE = sessionPolicyForRole("Personnel").idleSeconds ?? 0;

describe("role-based session policy", () => {
  it("signs employees out after 30 idle minutes", () => {
    expect(PERSONNEL_IDLE).toBe(30 * 60);
  });

  it("never idles out admin roles; only the 12-hour cap ends their session", () => {
    for (const role of ["SuperAdmin", "HighAdmin", "Admin"]) {
      expect(sessionPolicyForRole(role).idleSeconds).toBeNull();
      expect(nextSlidingExpiresAt(T0 + 60, T0, role)).toBe(T0 + SESSION_MAX_AGE_SECONDS);
      expect(sessionEndReason({ loginAt: T0, idleExpiresAt: T0 + SESSION_MAX_AGE_SECONDS, role }, T0 + 6 * 60 * 60)).toBeNull();
    }
  });

  it("keeps the gate-pass kiosk signed in longer between gate events", () => {
    expect(sessionPolicyForRole("Personnel-Guard").idleSeconds).toBeGreaterThan(PERSONNEL_IDLE);
  });

  it("falls back to the default window for unknown roles", () => {
    expect(sessionPolicyForRole("Nope")).toEqual({
      idleSeconds: SESSION_SLIDING_SECONDS,
      maxAgeSeconds: SESSION_MAX_AGE_SECONDS,
    });
    expect(sessionPolicyForRole(undefined).idleSeconds).toBe(SESSION_SLIDING_SECONDS);
  });

  it("never lets a role outlive the cookie ceiling", () => {
    for (const p of Object.values(SESSION_ROLE_POLICIES)) {
      expect(p.maxAgeSeconds).toBeLessThanOrEqual(SESSION_MAX_AGE_SECONDS);
      if (p.idleSeconds != null) expect(p.idleSeconds).toBeLessThanOrEqual(p.maxAgeSeconds);
    }
  });

  it("still ends an admin session at the max age", () => {
    const cap = sessionPolicyForRole("Admin").maxAgeSeconds;
    const clock = { loginAt: T0, idleExpiresAt: T0 + cap, role: "Admin" };
    expect(sessionEndReason(clock, T0 + cap)).toBe("max_age");
  });
});

describe("session policy", () => {
  it("slides the idle deadline 15 minutes past activity", () => {
    expect(nextSlidingExpiresAt(T0 + 600, T0)).toBe(T0 + 600 + SESSION_SLIDING_SECONDS);
  });

  it("never slides past the 12-hour cap", () => {
    const nearEnd = T0 + SESSION_MAX_AGE_SECONDS - 60;
    expect(nextSlidingExpiresAt(nearEnd, T0)).toBe(T0 + SESSION_MAX_AGE_SECONDS);
  });

  it("reports idle after the idle deadline and max_age after 12 hours (max age wins)", () => {
    const clock = { loginAt: T0, idleExpiresAt: T0 + 900 };
    expect(sessionEndReason(clock, T0 + 899)).toBeNull();
    expect(sessionEndReason(clock, T0 + 900)).toBe("idle");
    expect(
      sessionEndReason({ loginAt: T0, idleExpiresAt: T0 + SESSION_MAX_AGE_SECONDS }, T0 + SESSION_MAX_AGE_SECONDS),
    ).toBe("max_age");
  });

  it("expires at the earlier of idle and max age", () => {
    expect(sessionExpiresAt({ loginAt: T0, idleExpiresAt: T0 + 900 })).toBe(T0 + 900);
    expect(sessionExpiresAt({ loginAt: T0 })).toBe(T0 + SESSION_MAX_AGE_SECONDS);
  });
});

describe("JWT callback", () => {
  const jwt = authOptions.callbacks!.jwt!;

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function at(seconds: number, args: Parameters<typeof jwt>[0]) {
    vi.setSystemTime(seconds * 1000);
    return (await jwt(args)) as JWT;
  }

  async function signIn(): Promise<JWT> {
    return at(T0, {
      token: { email: "staff@example.com", name: "Staff" } as JWT,
      user: { id: "u1", email: "staff@example.com", role: "Personnel" } as never,
      account: { provider: "credentials", type: "credentials", providerAccountId: "u1" } as never,
      trigger: "signIn",
    } as never);
  }

  it("stamps loginAt once and starts a role idle window at sign-in", async () => {
    const token = await signIn();
    expect(token.loginAt).toBe(T0);
    expect(token.idleExpiresAt).toBe(T0 + PERSONNEL_IDLE);
    expect(token.sessionExpiresAt).toBe(T0 + PERSONNEL_IDLE);
    expect(token.error).toBeUndefined();
  });

  it("clears a stale expired marker when a fresh sign-in arrives", async () => {
    const token = await at(T0, {
      token: {
        email: "staff@example.com",
        error: "SessionExpired",
        sessionEndReason: "idle",
        exp: T0 - 1,
      } as JWT,
      user: { id: "u1", email: "staff@example.com", role: "Personnel" } as never,
      account: { provider: "credentials", type: "credentials", providerAccountId: "u1" } as never,
      trigger: "signIn",
    } as never);
    expect(token.error).toBeUndefined();
    expect(token.sessionEndReason).toBeUndefined();
    expect(token.loginAt).toBe(T0);
    expect(token.idleExpiresAt).toBe(T0 + PERSONNEL_IDLE);
    expect(token.exp).toBe(T0 + PERSONNEL_IDLE);
  });

  it("does not extend on a plain session read (background polling)", async () => {
    const token = await signIn();
    const read = await at(T0 + 600, { token } as never);
    expect(read.idleExpiresAt).toBe(T0 + PERSONNEL_IDLE);
    expect(read.loginAt).toBe(T0);
  });

  it("extends on an activity update and never moves loginAt", async () => {
    const token = await signIn();
    const pinged = await at(T0 + 600, {
      token,
      trigger: "update",
      session: { activity: true },
    } as never);
    expect(pinged.idleExpiresAt).toBe(T0 + 600 + PERSONNEL_IDLE);
    expect(pinged.loginAt).toBe(T0);
  });

  it("ignores updates that are not activity pings", async () => {
    const token = await signIn();
    const updated = await at(T0 + 600, { token, trigger: "update", session: {} } as never);
    expect(updated.idleExpiresAt).toBe(T0 + PERSONNEL_IDLE);
  });

  it("ends the session after the idle window", async () => {
    const token = await signIn();
    const later = await at(T0 + PERSONNEL_IDLE + 1, { token } as never);
    expect(later.error).toBe("SessionExpired");
    expect(later.sessionEndReason).toBe("idle");
  });

  it("ends the session at 12 hours even when the user keeps being active", async () => {
    let token = await signIn();
    for (let t = T0 + 600; t < T0 + SESSION_MAX_AGE_SECONDS; t += 600) {
      token = await at(t, { token, trigger: "update", session: { activity: true } } as never);
      expect(token.error).toBeUndefined();
    }
    const capped = await at(T0 + SESSION_MAX_AGE_SECONDS, { token } as never);
    expect(capped.error).toBe("SessionExpired");
    expect(capped.sessionEndReason).toBe("max_age");
  });

  it("gives a pre-policy cookie (no loginAt) one fresh idle window", async () => {
    const legacy = await at(T0, {
      token: { email: "staff@example.com", role: "Personnel" } as JWT,
    } as never);
    expect(legacy.error).toBeUndefined();
    expect(legacy.loginAt).toBe(T0);
    expect(legacy.idleExpiresAt).toBe(T0 + PERSONNEL_IDLE);
  });

  it("keeps an idle admin signed in until the 12-hour cap", async () => {
    const token = await at(T0, {
      token: { email: "root@example.com", name: "Root" } as JWT,
      user: { id: "u2", email: "root@example.com", role: "SuperAdmin" } as never,
      account: { provider: "credentials", type: "credentials", providerAccountId: "u2" } as never,
      trigger: "signIn",
    } as never);
    expect(token.idleExpiresAt).toBe(T0 + SESSION_MAX_AGE_SECONDS);
    const hoursLater = await at(T0 + 6 * 60 * 60, { token } as never);
    expect(hoursLater.error).toBeUndefined();
    const capped = await at(T0 + SESSION_MAX_AGE_SECONDS, { token: hoursLater } as never);
    expect(capped.sessionEndReason).toBe("max_age");
  });
});

describe("API contract for ended sessions", () => {
  it("requireRole answers 401 session_expired with the reason", async () => {
    vi.mocked(getServerSession).mockResolvedValueOnce({
      error: "SessionExpired",
      sessionEndReason: "max_age",
      user: { role: "Personnel" },
      expires: new Date().toISOString(),
    } as never);
    const { session, unauthorized } = await requireRole(["Personnel"]);
    expect(session).toBeNull();
    expect(unauthorized?.status).toBe(401);
    expect(await unauthorized!.json()).toEqual({ error: "session_expired", reason: "max_age" });
  });

  it("requireRole keeps the plain Unauthorized body when signed out", async () => {
    vi.mocked(getServerSession).mockResolvedValueOnce(null);
    const { unauthorized } = await requireRole(["Personnel"]);
    expect(await unauthorized!.json()).toEqual({ error: "Unauthorized" });
  });
});
