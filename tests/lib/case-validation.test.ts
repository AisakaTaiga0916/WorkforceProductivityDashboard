import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { emptyIrBody, emptyNteBody } from "../../src/modules/workforce/cases/case-body";
import {
  CASE_FIELD_LIMITS,
  validateCaseBodyForIssue,
  validateResponseForSubmit,
} from "../../src/modules/workforce/cases/case-validation";

describe("case validation constants", () => {
  it("rejects short IR narrative", () => {
    assert.match(
      validateCaseBodyForIssue(
        "IR",
        "Incident",
        emptyIrBody({
          whenAt: "2026-11-30T09:00",
          where: "HQ",
          whoInvolved: "A",
          whatHappened: "Too short",
        }),
      ) ?? "",
      /20/,
    );
  });

  it("rejects NTE without respond-by when checked", () => {
    assert.match(
      validateCaseBodyForIssue(
        "NTE",
        "NTE",
        emptyNteBody({
          subject: "Subject",
          statementOfFacts: "A".repeat(CASE_FIELD_LIMITS.narrativeMin),
          questions: "Why?",
        }),
        { respondBy: null },
      ) ?? "",
      /respond-by/i,
    );
  });

  it("requires NTE response text; IR submit needs non-empty text", () => {
    assert.match(validateResponseForSubmit("NTE", {}) ?? "", /required/i);
    assert.match(validateResponseForSubmit("IR", {}) ?? "", /empty/i);
    assert.match(
      validateResponseForSubmit("NTE", { narrative: "short" }) ?? "",
      /20/,
    );
    assert.equal(
      validateResponseForSubmit("NTE", {
        narrative: "This is a sufficiently long written explanation.",
      }),
      null,
    );
    assert.equal(
      validateResponseForSubmit("IR", { narrative: "Optional clarification from recipient." }),
      null,
    );
  });
});
