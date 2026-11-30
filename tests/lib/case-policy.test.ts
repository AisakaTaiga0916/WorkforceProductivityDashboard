import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  assertCanAcknowledge,
  assertCanClose,
  assertCanRespond,
  assertCanReview,
  CasePolicyError,
} from "../../src/modules/workforce/cases/case-policy";

const recipient = "agent-recipient";
const issuer = "agent-issuer";
const other = "agent-other";

function nte(status: string) {
  return {
    type: "NTE" as const,
    status,
    issuerAgentId: issuer,
    recipientAgentId: recipient,
  };
}

function ir(status: string) {
  return {
    type: "IR" as const,
    status,
    issuerAgentId: issuer,
    recipientAgentId: recipient,
  };
}

function expectPolicy(status: 403 | 409, fn: () => void) {
  try {
    fn();
    assert.fail("expected CasePolicyError");
  } catch (err) {
    assert.ok(err instanceof CasePolicyError);
    assert.equal(err.status, status);
  }
}

describe("case policy — acknowledge", () => {
  it("recipient ack from ISSUED OK", () => {
    assert.doesNotThrow(() => assertCanAcknowledge(nte("ISSUED"), recipient));
  });

  it("issuer ack → 403", () => {
    expectPolicy(403, () => assertCanAcknowledge(nte("ISSUED"), issuer));
  });

  it("recipient ack from ACKNOWLEDGED → 409", () => {
    expectPolicy(409, () => assertCanAcknowledge(nte("ACKNOWLEDGED"), recipient));
  });
});

describe("case policy — respond", () => {
  it("recipient respond before ack → 409", () => {
    expectPolicy(409, () => assertCanRespond(nte("ISSUED"), recipient));
  });

  it("recipient respond after ack OK", () => {
    assert.doesNotThrow(() => assertCanRespond(nte("ACKNOWLEDGED"), recipient));
  });

  it("issuer respond → 403", () => {
    expectPolicy(403, () => assertCanRespond(nte("ACKNOWLEDGED"), issuer));
  });

  it("IR respond after ack OK (optional body validated separately)", () => {
    assert.doesNotThrow(() => assertCanRespond(ir("ACKNOWLEDGED"), recipient));
  });
});

describe("case policy — review", () => {
  it("NTE review before respond → 409", () => {
    expectPolicy(409, () => assertCanReview(nte("ACKNOWLEDGED"), issuer));
  });

  it("issuer review after NTE response OK", () => {
    assert.doesNotThrow(() => assertCanReview(nte("RESPONSE_SUBMITTED"), issuer));
  });

  it("issuer review IR after ack OK", () => {
    assert.doesNotThrow(() => assertCanReview(ir("ACKNOWLEDGED"), issuer));
  });

  it("issuer review IR after response OK", () => {
    assert.doesNotThrow(() => assertCanReview(ir("RESPONSE_SUBMITTED"), issuer));
  });

  it("recipient review → 403", () => {
    expectPolicy(403, () => assertCanReview(nte("RESPONSE_SUBMITTED"), recipient));
  });
});

describe("case policy — close", () => {
  it("NTE close before respond → 409", () => {
    expectPolicy(409, () => assertCanClose(nte("ACKNOWLEDGED"), issuer));
  });

  it("NTE close from ISSUED → 409", () => {
    expectPolicy(409, () => assertCanClose(nte("ISSUED"), issuer));
  });

  it("issuer close after NTE response OK", () => {
    assert.doesNotThrow(() => assertCanClose(nte("RESPONSE_SUBMITTED"), issuer));
  });

  it("issuer close from UNDER_REVIEW OK", () => {
    assert.doesNotThrow(() => assertCanClose(nte("UNDER_REVIEW"), issuer));
  });

  it("issuer close IR after ack OK", () => {
    assert.doesNotThrow(() => assertCanClose(ir("ACKNOWLEDGED"), issuer));
  });

  it("recipient close → 403", () => {
    expectPolicy(403, () => assertCanClose(nte("UNDER_REVIEW"), recipient));
  });

  it("unrelated actor close → 403", () => {
    expectPolicy(403, () => assertCanClose(ir("UNDER_REVIEW"), other));
  });
});
