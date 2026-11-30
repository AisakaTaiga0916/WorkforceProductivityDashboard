import { NextResponse } from "next/server";
import {
  CasePolicyError,
  CaseValidationError,
} from "@/modules/workforce/cases/case-policy";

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
