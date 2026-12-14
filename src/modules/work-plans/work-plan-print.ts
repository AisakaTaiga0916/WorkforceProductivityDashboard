/**
 * Work Plan–specific printable layout (not ticket / RFP print).
 * Final approved print is gated by isWorkPlanFinalPrintReady.
 */

import { TICKET_PRINT_STYLES } from "@/modules/requests/ticket-details-print";
import {
  TRAVEL_ORDER_STATUS,
  type TravelOrderDto,
} from "@/modules/work-plans/travel-order";
import {
  displayWorkPlanImplementationPeriod,
  formatWorkPlanAmount,
  isWorkPlanOrder,
  isWorkPlanTripTicketLayout,
  sumWorkPlanBudgetLines,
  type WorkPlanMeta,
} from "@/modules/work-plans/work-plan";

export type WorkPlanPrintField = { label: string; value: string };

export type WorkPlanPrintApproval = {
  label: string;
  name: string;
  status: string;
  at?: string | null;
  done: boolean;
};

export type WorkPlanPrintModel = {
  title: string;
  status: string;
  createdAtLabel: string;
  /** Trip Ticket (simple) print omits full Work Plan sections. */
  tripTicketLayout: boolean;
  general: WorkPlanPrintField[];
  details: WorkPlanPrintField[];
  personnel: Array<{ name: string; position: string; role: string }>;
  budgetLines: Array<{ particulars: string; basis: string; amount: string }>;
  budgetTotal: string;
  justification: string;
  expectedResults: Array<{ deliverable: string; targetDate: string }>;
  approvals: WorkPlanPrintApproval[];
};

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function cell(value: string): string {
  const trimmed = value.trim();
  return escapeHtml(trimmed || "—");
}

function formatWhen(raw: string | Date | null | undefined): string {
  if (!raw) return "";
  const d = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(d.getTime())) return String(raw);
  return d.toLocaleString();
}

/**
 * Final printable Work Plan document once management approvals are clear.
 * Confirmation-upon-return is recorded after the trip and does not gate print.
 */
export function isWorkPlanFinalPrintReady(order: {
  status?: string | null;
  confirmationByAgentId?: string | null;
  approvalLevels?: Array<{
    approvedAt?: string | Date | null;
    optional?: boolean | null;
  }> | null;
  workPlanMeta?: unknown;
}): boolean {
  if (!isWorkPlanOrder(order)) return false;
  const status = order.status ?? "";
  if (
    status === TRAVEL_ORDER_STATUS.REJECTED ||
    status === TRAVEL_ORDER_STATUS.CANCELLED ||
    status === TRAVEL_ORDER_STATUS.SUBMITTED
  ) {
    return false;
  }

  const levels = order.approvalLevels ?? [];
  // Print gate only needs approvedAt on every seat; avoid ApprovalLevelLike cast noise.
  if (levels.length > 0 && !levels.every((l) => Boolean(l.approvedAt))) {
    return false;
  }

  return (
    status === TRAVEL_ORDER_STATUS.APPROVED || status === TRAVEL_ORDER_STATUS.CONFIRMED
  );
}

export function workPlanFinalPrintBlockedReason(order: {
  status?: string | null;
  confirmationByAgentId?: string | null;
  approvalLevels?: Array<{
    approvedAt?: string | Date | null;
    optional?: boolean | null;
  }> | null;
  workPlanMeta?: unknown;
}): string | null {
  if (!isWorkPlanOrder(order)) return "Not a Work Plan.";
  if (isWorkPlanFinalPrintReady(order)) return null;
  const status = order.status ?? "";
  if (status === TRAVEL_ORDER_STATUS.REJECTED) {
    return "Declined Work Plans cannot produce a final approved print.";
  }
  if (status === TRAVEL_ORDER_STATUS.CANCELLED) {
    return "Cancelled Work Plans cannot produce a final approved print.";
  }
  return "Final print is available only after the Work Plan is approved.";
}

export function buildWorkPlanPrintModel(order: TravelOrderDto): WorkPlanPrintModel | null {
  if (!isWorkPlanOrder(order) || !order.workPlanMeta) return null;
  const meta = order.workPlanMeta as WorkPlanMeta;
  const tripTicketLayout = isWorkPlanTripTicketLayout(meta);

  const locationLines = (meta.venues ?? [])
    .map((v) => v.label.trim())
    .filter(Boolean);

  const general: WorkPlanPrintField[] = tripTicketLayout
    ? [
        { label: "Requesting Party", value: meta.requestingParty },
        {
          label: "Person-in-Charge",
          value: meta.personInChargeName || meta.personInChargeAgentId || "",
        },
      ]
    : [
        { label: "Department / Business Unit", value: meta.departmentBusinessUnit },
        { label: "Requesting Party", value: meta.requestingParty },
        {
          label: "Person-in-Charge",
          value: meta.personInChargeName || meta.personInChargeAgentId || "",
        },
        { label: "Date Prepared", value: meta.datePrepared },
        ...(meta.budgetRequiredBy?.trim()
          ? [{ label: "Budget Required By", value: meta.budgetRequiredBy }]
          : []),
      ];

  const details: WorkPlanPrintField[] = tripTicketLayout
    ? [
        { label: "Purpose / Objective", value: meta.purposeObjective },
        {
          label: "Locations",
          value: locationLines.join("\n") || meta.venueLocation,
        },
      ]
    : [
        { label: "Activity", value: meta.activityProposedWorkPlan },
        ...(meta.activityDetail?.trim()
          ? [{ label: "Detail", value: meta.activityDetail }]
          : []),
        { label: "Purpose / Objective", value: meta.purposeObjective },
        {
          label: "Implementation",
          value: displayWorkPlanImplementationPeriod(meta),
        },
        {
          label: "Locations",
          value: locationLines.join("\n") || meta.venueLocation,
        },
        ...(meta.expectedOutcome?.trim()
          ? [
              {
                label: "Expected Outcome / Deliverable",
                value: meta.expectedOutcome,
              },
            ]
          : []),
      ];

  const personnel = meta.personnel
    .filter((p) => p.name.trim())
    .map((p) => ({
      name: p.name,
      position: p.positionDepartment,
      role: p.responsibilityRole,
    }));

  const budgetLines = tripTicketLayout
    ? []
    : meta.budgetLines.map((l) => ({
        particulars: l.particulars,
        basis: l.basisQuantity,
        amount: l.amount,
      }));
  const budgetTotal = tripTicketLayout
    ? ""
    : meta.totalEstimatedBudget ||
      formatWorkPlanAmount(sumWorkPlanBudgetLines(meta.budgetLines)) ||
      "0.00";

  const approvals: WorkPlanPrintApproval[] = (order.approvalLevels ?? []).map((lvl) => {
    const done = Boolean(lvl.approvedAt);
    return {
      label: `Level ${lvl.level}`,
      name: lvl.agent?.name || lvl.agentId || "—",
      status: done ? "Approved" : "Pending",
      at: lvl.approvedAt ? formatWhen(lvl.approvedAt) : null,
      done,
    };
  });

  if (order.confirmationByAgentId) {
    // Print shows who must confirm after the trip — not confirmation status.
    approvals.push({
      label: "TO BE CONFIRMED UPON RETURN BY:",
      name: order.confirmationByAgent?.name || order.confirmationByAgentId,
      status: "",
      at: null,
      done: false,
    });
  }

  return {
    title: order.orderRequest || (tripTicketLayout ? "Trip Ticket" : "Work Plan"),
    status: order.status,
    createdAtLabel: formatWhen(order.createdAt) || "—",
    tripTicketLayout,
    general,
    details,
    personnel,
    budgetLines,
    budgetTotal,
    justification: tripTicketLayout ? "" : meta.justification || "",
    expectedResults: tripTicketLayout
      ? []
      : (meta.expectedResults ?? [])
          .filter((r) => r.deliverable.trim() || r.targetDate.trim())
          .map((r) => ({ deliverable: r.deliverable, targetDate: r.targetDate })),
    approvals,
  };
}

function fieldValueHtml(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "—";
  // Preserve intentional line breaks (e.g. vertical Locations list).
  return escapeHtml(trimmed).replace(/\r\n|\r|\n/g, "<br />");
}

function fieldsHtml(title: string, fields: WorkPlanPrintField[]): string {
  if (fields.length === 0) return "";
  return `<section class="wp-section"><h2>${escapeHtml(title)}</h2><div class="fields">${fields
    .map(
      (f) =>
        `<div class="field${f.label === "Locations" ? " field-block" : ""}"><div class="label">${escapeHtml(
          f.label,
        )}</div><div class="value">${fieldValueHtml(f.value)}</div></div>`,
    )
    .join("")}</div></section>`;
}

export function buildWorkPlanPrintHtml(model: WorkPlanPrintModel): string {
  // Inline borders so Chromium print preview keeps a closed grid (CSS alone can drop sides).
  const th = (label: string) =>
    `<th style="border:1px solid #111;padding:4px 6px;background:#f3f4f6;text-align:left;font-size:8pt;text-transform:uppercase;letter-spacing:0.04em">${escapeHtml(
      label,
    )}</th>`;
  const td = (value: string, attrs = "") =>
    `<td${attrs ? ` ${attrs}` : ""} style="border:1px solid #111;padding:4px 6px;text-align:left;vertical-align:top">${cell(
      value,
    )}</td>`;
  const tableOpen =
    `border="1" cellspacing="0" cellpadding="4" class="items" ` +
    `style="width:100%;border-collapse:collapse;border:1px solid #111;margin:6px 0 12px"`;

  const tripTicket = model.tripTicketLayout === true;
  const personnel =
    model.personnel.length > 0
      ? `<section class="wp-section"><h2>${
          tripTicket ? "Personnel" : "III. Personnel Involved"
        }</h2><table ${tableOpen}><thead><tr>${th(
          "Name",
        )}${th("Position / Dept")}${th("Role")}</tr></thead><tbody>${model.personnel
          .map(
            (p) =>
              `<tr>${td(p.name)}${td(p.position)}${td(p.role)}</tr>`,
          )
          .join("")}</tbody></table></section>`
      : "";

  const budget = tripTicket
    ? ""
    : `<section class="wp-section"><h2>IV. Estimated Budget</h2><table ${tableOpen}><thead><tr>${th(
        "Particulars",
      )}${th("Basis / Qty")}${th("Amount")}</tr></thead><tbody>${
        model.budgetLines.length
          ? model.budgetLines
              .map(
                (l) =>
                  `<tr>${td(l.particulars)}${td(l.basis)}${td(l.amount)}</tr>`,
              )
              .join("")
          : `<tr>${td("—", 'colspan="3"')}</tr>`
      }</tbody></table><p class="wp-total"><strong>Total estimated budget:</strong> ₱${cell(
        model.budgetTotal,
      )}</p></section>`;

  const justification =
    !tripTicket && model.justification.trim()
      ? `<section class="wp-section"><h2>V. Justification</h2><div class="notes">${escapeHtml(
          model.justification.trim(),
        )}</div></section>`
      : "";

  const results =
    !tripTicket && model.expectedResults.length > 0
      ? `<section class="wp-section"><h2>VI. Expected Results</h2><table ${tableOpen}><thead><tr>${th(
          "Deliverable",
        )}${th("Target date")}</tr></thead><tbody>${model.expectedResults
          .map(
            (r) =>
              `<tr>${td(r.deliverable)}${td(r.targetDate)}</tr>`,
          )
          .join("")}</tbody></table></section>`
      : "";

  const approvals =
    model.approvals.length > 0
      ? `<section class="wp-section"><h2>Approvals</h2><div class="approvals wp-approvals">${model.approvals
          .map(
            (a) =>
              `<div class="approval"><div class="label">${escapeHtml(a.label)}</div><div class="value${
                a.done ? " done" : ""
              }">${cell(a.name)}${
                a.status ? ` · ${escapeHtml(a.status)}` : ""
              }${a.at ? ` · ${escapeHtml(a.at)}` : ""}</div></div>`,
          )
          .join("")}</div></section>`
      : "";

  const extraStyles = `
  .wp-section { margin-bottom: 14px; }
  .wp-section h2 {
    font-size: 9pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #92400e;
    margin: 0 0 8px;
    border-bottom: 1px solid #fcd34d;
    padding-bottom: 3px;
  }
  .wp-section .field.field-block {
    grid-column: 1 / -1;
  }
  .wp-section .field.field-block .value {
    white-space: normal;
    line-height: 1.45;
  }
  .wp-approvals {
    display: grid;
    grid-template-columns: 1fr;
    gap: 10px;
  }
  .wp-total { margin: 6px 0 0; font-size: 10.5pt; }
  `.trim();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(model.title)} — ${
    tripTicket ? "Trip Ticket" : "Work Plan"
  } print</title>
  <style>${TICKET_PRINT_STYLES}
${extraStyles}</style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <div class="ticket-no">${escapeHtml(model.title)}</div>
        <div class="type">${
          tripTicket
            ? "Trip Ticket"
            : "Work Plan for Management Approval"
        }</div>
      </div>
      <div class="meta-right">
        <div>${escapeHtml(model.createdAtLabel)}</div>
        <div><span class="badge">${escapeHtml(model.status)}</span></div>
      </div>
    </div>
    ${
      tripTicket
        ? `${fieldsHtml("Purpose", model.details)}${fieldsHtml(
            "Requesting Party & PIC",
            model.general,
          )}`
        : `${fieldsHtml("I. General Information", model.general)}${fieldsHtml(
            "II. Travel Order Details",
            model.details,
          )}`
    }
    ${personnel}
    ${budget}
    ${justification}
    ${results}
    ${approvals}
    <div class="footer">Printed ${escapeHtml(
      new Date().toLocaleString(),
    )} · ${
      tripTicket ? "Trip Ticket" : "Work Plan"
    } final approved copy</div>
  </div>
</body>
</html>`;
}

/** Open browser print for a Work Plan print model. */
export function openWorkPlanPrint(model: WorkPlanPrintModel): void {
  if (typeof window === "undefined") return;
  const html = buildWorkPlanPrintHtml(model);
  const popup = window.open("", "_blank", "noopener,noreferrer,width=720,height=960");
  if (!popup) {
    const iframe = document.createElement("iframe");
    iframe.setAttribute("title", "Print Work Plan");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      return;
    }
    doc.open();
    doc.write(html);
    doc.close();
    const win = iframe.contentWindow;
    if (!win) {
      document.body.removeChild(iframe);
      return;
    }
    const cleanup = () => {
      setTimeout(() => {
        if (iframe.parentNode) document.body.removeChild(iframe);
      }, 500);
    };
    win.focus();
    win.onafterprint = cleanup;
    setTimeout(() => {
      win.print();
      cleanup();
    }, 50);
    return;
  }
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  popup.onafterprint = () => {
    popup.close();
  };
  setTimeout(() => {
    popup.print();
  }, 50);
}
