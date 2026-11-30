import { NextResponse } from "next/server";
import {
  CasePolicyError,
  CaseValidationError,
} from "@/modules/workforce/cases/case-policy";

/** Prefer the first non-null unauthorized response; never return null from a route handler. */
export function unauthorizedResponse(
  ...candidates: Array<NextResponse | null | undefined>
): NextResponse {
  for (const candidate of candidates) {
    if (candidate) return candidate;
  }
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

/** Map domain transition errors to HTTP responses. Failed transitions must not be audited. */
export function caseTransitionErrorResponse(err: unknown): NextResponse {
  if (err instanceof CasePolicyError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof CaseValidationError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  const message = err instanceof Error ? err.message : "Could not update case.";
  return NextResponse.json({ error: message }, { status: 400 });
}
