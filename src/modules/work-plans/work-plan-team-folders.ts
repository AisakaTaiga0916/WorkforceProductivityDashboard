import type { TravelOrderDto } from "@/modules/work-plans/travel-order";

export const WORK_PLAN_TEAM_FOLDER_NONE_ID = "__no_requesting_party__";

export type WorkPlanTeamFolderGroup<T extends TravelOrderDto = TravelOrderDto> =
  {
    id: string;
    name: string;
    orders: T[];
  };

function requestingPartyFromOrder(order: TravelOrderDto): {
  sectionId: string;
  label: string;
} {
  const meta = order.workPlanMeta;
  if (!meta || typeof meta !== "object") {
    return { sectionId: "", label: "" };
  }
  return {
    sectionId:
      typeof meta.requestingPartySectionId === "string"
        ? meta.requestingPartySectionId.trim()
        : "",
    label:
      typeof meta.requestingParty === "string"
        ? meta.requestingParty.trim()
        : "",
  };
}

/**
 * Group Work Plans by Requesting Party team for the Work Plans tab folder view.
 * Stable key prefers section id; falls back to normalized display name.
 */
export function groupWorkPlansByRequestingTeam<T extends TravelOrderDto>(
  orders: T[],
): WorkPlanTeamFolderGroup<T>[] {
  const byId = new Map<string, WorkPlanTeamFolderGroup<T>>();

  for (const order of orders) {
    const { sectionId, label } = requestingPartyFromOrder(order);
    const id = sectionId
      ? `section:${sectionId}`
      : label
        ? `name:${label.toLowerCase()}`
        : WORK_PLAN_TEAM_FOLDER_NONE_ID;
    const name = label || "No requesting party";
    const existing = byId.get(id);
    if (existing) {
      existing.orders.push(order);
      if (
        existing.name === "No requesting party" &&
        name !== "No requesting party"
      ) {
        existing.name = name;
      }
    } else {
      byId.set(id, { id, name, orders: [order] });
    }
  }

  return [...byId.values()].sort((a, b) => {
    if (a.id === WORK_PLAN_TEAM_FOLDER_NONE_ID) return 1;
    if (b.id === WORK_PLAN_TEAM_FOLDER_NONE_ID) return -1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
}
