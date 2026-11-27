import { isElevatedUserRole } from "@/modules/platform/auth";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getToken, type JWT } from "next-auth/jwt";
import { sanitizeCallbackUrl, signInUrlWithCallback } from "@/lib/session-expiry";
import {
  sessionEndReason,
  sessionEndedSignInUrl,
  sessionExpiredBody,
  type SessionEndReason,
} from "@/modules/platform/auth/session-policy";

const PUBLIC_AUTH_PAGES = new Set(["/signin", "/signup", "/customer/signin", "/customer/signup"]);

type ProxyToken = JWT | null;

function isAllowed(role: string | undefined, allowed: string[]) {
  if (!role) return false;
  if (isElevatedUserRole(role) && allowed.includes("Admin")) return true;
  return allowed.includes(role);
}

/** Why the cookie's session has ended (idle / max age), or null while valid or signed out. */
function endedReason(token: ProxyToken): SessionEndReason | null {
  if (!token) return null;
  if (token.error === "SessionExpired") return token.sessionEndReason ?? "idle";
  return sessionEndReason(token, Math.floor(Date.now() / 1000));
}

/** Expire every NextAuth session cookie (incl. chunked `.0` / `.1` parts). */
function clearSessionCookies(req: NextRequest, res: NextResponse) {
  for (const cookie of req.cookies.getAll()) {
    if (!cookie.name.includes("next-auth.session-token")) continue;
    res.cookies.set({
      name: cookie.name,
      value: "",
      maxAge: 0,
      path: "/",
      secure: cookie.name.startsWith("__Secure-"),
    });
  }
  return res;
}

function redirectToSignIn(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  return NextResponse.redirect(new URL(signInUrlWithCallback(pathname, search), req.url));
}

function sessionEndedResponse(req: NextRequest, reason: SessionEndReason) {
  const { pathname, search } = req.nextUrl;
  if (pathname.startsWith("/api/")) {
    return clearSessionCookies(
      req,
      NextResponse.json(sessionExpiredBody(reason), { status: 401 }),
    );
  }
  if (PUBLIC_AUTH_PAGES.has(pathname)) {
    return clearSessionCookies(req, NextResponse.next());
  }
  const target = sessionEndedSignInUrl(reason, sanitizeCallbackUrl(`${pathname}${search}`));
  return clearSessionCookies(req, NextResponse.redirect(new URL(target, req.url)));
}

export async function proxy(req: NextRequest) {
  // Without `raw`, getToken returns the decoded JWT (or null).
  const token: ProxyToken = await getToken({ req, secret: process.env.NEXTAUTH_SECRET }).catch(
    () => null,
  );
  const { pathname } = req.nextUrl;

  const ended = endedReason(token);
  if (ended) return sessionEndedResponse(req, ended);

  // APIs authorize themselves (requireRole / requireSession); proxy only rejects ended sessions.
  if (pathname.startsWith("/api/")) return NextResponse.next();

  const role = token?.role as string | undefined;

  if (pathname.startsWith("/agent")) {
    if (!token) return redirectToSignIn(req);
    if (!isAllowed(role, ["Admin", "Personnel"])) {
      return NextResponse.redirect(new URL("/", req.url));
    }
  }

  if (pathname.startsWith("/work")) {
    if (!token) return redirectToSignIn(req);
  }

  if (pathname.startsWith("/admin") || pathname.startsWith("/reports")) {
    if (!token) return redirectToSignIn(req);
    if (pathname.startsWith("/admin/manual-assignment")) {
      if (!isAllowed(role, ["Admin"])) return NextResponse.redirect(new URL("/", req.url));
      return NextResponse.next();
    }
    if (pathname.startsWith("/admin/account")) {
      if (!isAllowed(role, ["Admin", "Personnel", "Customer"])) {
        return NextResponse.redirect(new URL("/", req.url));
      }
      return NextResponse.next();
    }
    if (!isAllowed(role, ["Admin"])) {
      return NextResponse.redirect(new URL("/", req.url));
    }
  }

  /** `/customer/signin` is a compatibility redirect to `/signin` (no session required). */
  if (pathname.startsWith("/customer/") && !PUBLIC_AUTH_PAGES.has(pathname)) {
    if (!token) return redirectToSignIn(req);
    if (!isAllowed(role, ["Customer"])) {
      return NextResponse.redirect(new URL("/", req.url));
    }
  }

  if (pathname.startsWith("/my-requests")) {
    if (!token) return redirectToSignIn(req);
    if (!isAllowed(role, ["Admin", "Personnel", "SuperAdmin"])) {
      return NextResponse.redirect(new URL("/", req.url));
    }
  }

  if (pathname.startsWith("/travel-orders")) {
    if (!token) return redirectToSignIn(req);
    if (!isAllowed(role, ["Admin", "Personnel", "Personnel-Guard"])) {
      return NextResponse.redirect(new URL("/", req.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Every route except NextAuth's own endpoints, build assets, and files with an
     * extension (public/ assets, manifest, service worker) — so an ended session is
     * caught on any page or API call.
     */
    "/((?!api/auth|_next/static|_next/image|.*\\..*).*)",
  ],
};
