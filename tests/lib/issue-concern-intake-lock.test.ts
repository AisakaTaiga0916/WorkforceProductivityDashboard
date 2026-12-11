import { describe, expect, it } from "vitest";
import { issueConcernIntakeLockMessage } from "@/modules/requests/issue-concern-intake-lock";

describe("issueConcernIntakeLockMessage", () => {
  it("mentions General Ticket and allows other types", () => {
    const msg = issueConcernIntakeLockMessage("REQ-2026-001");
    expect(msg).toContain("General Ticket");
    expect(msg).toContain("REQ-2026-001");
    expect(msg).toMatch(/payment|requisition|fund transfer|job order/i);
  });
});
