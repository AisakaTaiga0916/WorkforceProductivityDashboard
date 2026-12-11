import { describe, expect, it } from "vitest";
import {
  BOARD_LANE_OVERDUE_MS,
  getTicketSlaState,
  isBoardLaneOverdue,
  overdueClockStartedAtMs,
} from "@/modules/requests/sla-shared";

const dayAgo = Date.now() - BOARD_LANE_OVERDUE_MS - 60_000;
const hourAgo = Date.now() - 60 * 60 * 1000;

describe("overdueClockStartedAtMs / isBoardLaneOverdue", () => {
  it("ISSUE/CONCERN: uses board lane stamp; overdue after 24h without board updates", () => {
    const ticket = {
      status: "IN_PROGRESS" as const,
      requestType: "ISSUE_CONCERN_TICKET",
      boardLaneEnteredAt: new Date(dayAgo).toISOString(),
      updatedAt: new Date(hourAgo).toISOString(),
    };
    expect(overdueClockStartedAtMs(ticket)).toBe(dayAgo);
    expect(isBoardLaneOverdue(ticket)).toBe(true);
    expect(
      isBoardLaneOverdue({
        ...ticket,
        boardLaneEnteredAt: new Date(hourAgo).toISOString(),
      }),
    ).toBe(false);
  });

  it("JOB_ORDER: uses the full intake target day in Manila, regardless of activity", () => {
    const ticket = {
      status: "IN_PROGRESS" as const,
      requestType: "JOB_ORDER",
      description: "Target date: 2026-12-11",
      boardLaneEnteredAt: new Date(dayAgo).toISOString(),
      lastActivityAt: new Date(hourAgo).toISOString(),
      updatedAt: new Date(hourAgo).toISOString(),
    };
    const endOfTargetDay = Date.parse("2026-12-11T23:59:59.999+08:00");
    expect(overdueClockStartedAtMs(ticket)).toBeNull();
    expect(isBoardLaneOverdue(ticket, endOfTargetDay)).toBe(false);
    expect(isBoardLaneOverdue(ticket, endOfTargetDay + 1)).toBe(true);
    expect(getTicketSlaState(ticket, endOfTargetDay + 1)).toBe("BREACHED");
    expect(
      isBoardLaneOverdue({
        ...ticket,
        lastActivityAt: new Date(endOfTargetDay + 1).toISOString(),
      }, endOfTargetDay + 1),
    ).toBe(true);
  });

  it("JOB_ORDER: no date or invalid date never falls back to the 24h clock", () => {
    for (const description of ["", "Target date: invalid", "Target date: 2026-02-30"]) {
      const ticket = { status: "OPEN" as const, requestType: "JOB_ORDER", description, updatedAt: new Date(dayAgo) };
      expect(isBoardLaneOverdue(ticket)).toBe(false);
      expect(getTicketSlaState(ticket)).toBe("ON_TRACK");
    }
  });

  it("JOB_ORDER: completed work awaiting requestor confirmation is no longer overdue", () => {
    for (const status of ["FOR_CONFIRMATION", "RESOLVED", "CLOSED"] as const) {
      const ticket = { status, requestType: "JOB_ORDER", description: "Target date: 2026-01-01" };
      expect(isBoardLaneOverdue(ticket, Date.parse("2026-12-12T00:00:00+08:00"))).toBe(false);
      expect(getTicketSlaState(ticket)).toBe("ON_TRACK");
    }
  });

  it("IRS: no overdue flag in any status", () => {
    for (const status of ["OPEN", "IN_PROGRESS", "FOR_CONFIRMATION", "RESOLVED", "CLOSED"] as const) {
      const ticket = { status, requestType: "ITEM_REQUISITION_SLIP", forConfirmationAt: new Date(dayAgo), updatedAt: new Date(dayAgo) };
      expect(overdueClockStartedAtMs(ticket)).toBeNull();
      expect(isBoardLaneOverdue(ticket)).toBe(false);
      expect(getTicketSlaState(ticket)).toBe("ON_TRACK");
    }
  });

  it("RFP/FTR: only after FOR_CONFIRMATION", () => {
    for (const requestType of [
      "REQUEST_FOR_PAYMENT",
      "FUND_TRANSFER_REQUEST",
    ] as const) {
      expect(
        overdueClockStartedAtMs({
          status: "IN_PROGRESS",
          requestType,
          boardLaneEnteredAt: new Date(dayAgo).toISOString(),
          forConfirmationAt: new Date(dayAgo).toISOString(),
        }),
      ).toBeNull();
      expect(
        isBoardLaneOverdue({
          status: "IN_PROGRESS",
          requestType,
          forConfirmationAt: new Date(dayAgo).toISOString(),
        }),
      ).toBe(false);

      const confirming = {
        status: "FOR_CONFIRMATION" as const,
        requestType,
        forConfirmationAt: new Date(dayAgo).toISOString(),
        boardLaneEnteredAt: new Date(hourAgo).toISOString(),
      };
      expect(overdueClockStartedAtMs(confirming)).toBe(dayAgo);
      expect(isBoardLaneOverdue(confirming)).toBe(true);
    }
  });

  it("CLOSED tickets never overdue", () => {
    expect(
      isBoardLaneOverdue({
        status: "CLOSED",
        requestType: "ISSUE_CONCERN_TICKET",
        boardLaneEnteredAt: new Date(dayAgo).toISOString(),
      }),
    ).toBe(false);
  });
});
