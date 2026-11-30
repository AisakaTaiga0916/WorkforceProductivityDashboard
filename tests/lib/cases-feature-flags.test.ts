import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  DEFAULT_CASES_FEATURE_FLAGS,
  parseCasesFeatureFlags,
} from "../../src/modules/platform/settings/cases-feature-flags";
import {
  emptyIrBody,
  emptyNteBody,
  freezeCaseBody,
  validateCaseBodyForIssue,
} from "../../src/modules/workforce/cases/case-body";
import { isCaseOverdue } from "../../src/modules/workforce/cases/case-serialize";
import { canViewWorkforceCase } from "../../src/modules/workforce/cases/case-access";

describe("cases feature flags", () => {
  it("defaults IR/NTE off", () => {
    assert.equal(DEFAULT_CASES_FEATURE_FLAGS.irEnabled, false);
    assert.equal(DEFAULT_CASES_FEATURE_FLAGS.nteEnabled, false);
    assert.deepEqual(parseCasesFeatureFlags(null), DEFAULT_CASES_FEATURE_FLAGS);
  });

  it("parses toggles and clamps respond days", () => {
    const parsed = parseCasesFeatureFlags({
      irEnabled: true,
      nteEnabled: true,
      nteDefaultRespondDays: 99,
    });
    assert.equal(parsed.irEnabled, true);
    assert.equal(parsed.nteEnabled, true);
    assert.equal(parsed.nteDefaultRespondDays, 60);
  });
});

describe("case body validation", () => {
  it("requires IR essentials before issue", () => {
    assert.match(
      validateCaseBodyForIssue("IR", "Incident", emptyIrBody()) ?? "",
      /date\/time/i,
    );
    assert.equal(
      validateCaseBodyForIssue(
        "IR",
        "Incident",
        emptyIrBody({
          whenAt: "2026-11-30T10:00",
          where: "HQ",
          whoInvolved: "Jane Doe",
          whatHappened: "Spill of chemical near the loading bay area.",
        }),
      ),
      null,
    );
  });

  it("requires NTE subject, facts, questions, and respond-by", () => {
    assert.match(
      validateCaseBodyForIssue("NTE", "Explain", emptyNteBody()) ?? "",
      /subject/i,
    );
    assert.equal(
      validateCaseBodyForIssue(
        "NTE",
        "Explain",
        emptyNteBody({
          subject: "Attendance",
          statementOfFacts: "Employee arrived late without prior notice.",
          questions: "Why were you late?",
        }),
        { respondBy: "2099-12-31" },
      ),
      null,
    );
  });

  it("freezes issued body snapshot", () => {
    const body = emptyIrBody({ where: "Plant" });
    const frozen = freezeCaseBody(body);
    body.where = "changed";
    assert.equal(frozen.where, "Plant");
  });
});

describe("case overdue + access", () => {
  it("marks NTE overdue after respondBy without response", () => {
    assert.equal(
      isCaseOverdue({
        type: "NTE",
        status: "ACKNOWLEDGED",
        respondBy: "2020-01-01T00:00:00.000Z",
        responseSubmittedAt: null,
      }),
      true,
    );
    assert.equal(
      isCaseOverdue({
        type: "IR",
        status: "ISSUED",
        respondBy: "2020-01-01T00:00:00.000Z",
      }),
      false,
    );
  });

  it("allows issuer and recipient view; scoped by company", () => {
    const row = {
      issuerAgentId: "a1",
      recipientAgentId: "a2",
      companyTeamId: "c1",
      status: "ISSUED" as const,
    };
    assert.equal(
      canViewWorkforceCase(
        { agentId: "a1", companyTeamIds: [], canViewScoped: false },
        row,
      ),
      true,
    );
    assert.equal(
      canViewWorkforceCase(
        { agentId: "a2", companyTeamIds: [], canViewScoped: false },
        row,
      ),
      true,
    );
    assert.equal(
      canViewWorkforceCase(
        { agentId: "a3", companyTeamIds: ["c1"], canViewScoped: true },
        row,
      ),
      true,
    );
    assert.equal(
      canViewWorkforceCase(
        { agentId: "a3", companyTeamIds: ["c2"], canViewScoped: true },
        row,
      ),
      false,
    );
  });
});
