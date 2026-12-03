import type { WorkPlanDraft, WorkPlanSavedDraftDto } from "@/modules/work-plans/work-plan";

const DRAFTS_URL = "/api/travel-orders/work-plan-drafts";

export async function listWorkPlanDrafts(): Promise<WorkPlanSavedDraftDto[]> {
  const res = await fetch(DRAFTS_URL, {
    cache: "no-store",
    credentials: "same-origin",
  });
  if (!res.ok) throw new Error("Could not load saved Work Plan drafts.");
  const body = (await res.json().catch(() => ({}))) as {
    drafts?: WorkPlanSavedDraftDto[];
  };
  return Array.isArray(body.drafts) ? body.drafts : [];
}

export async function getWorkPlanDraft(
  id: string,
): Promise<WorkPlanSavedDraftDto | null> {
  const res = await fetch(`${DRAFTS_URL}/${encodeURIComponent(id)}`, {
    cache: "no-store",
    credentials: "same-origin",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Could not load the saved Work Plan draft.");
  const body = (await res.json().catch(() => ({}))) as {
    draft?: WorkPlanSavedDraftDto;
  };
  return body.draft ?? null;
}

export async function saveWorkPlanDraft(input: {
  id?: string | null;
  draft: WorkPlanDraft;
}): Promise<WorkPlanSavedDraftDto> {
  const res = await fetch(DRAFTS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({
      id: input.id ?? null,
      workPlan: input.draft.workPlan,
      approvalLevels: input.draft.approvalLevels,
      confirmationByAgentId: input.draft.confirmationByAgentId,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as {
    draft?: WorkPlanSavedDraftDto;
    error?: string;
  };
  if (!res.ok || !body.draft) {
    throw new Error(body.error ?? "Could not save the Work Plan draft.");
  }
  return body.draft;
}

export async function deleteWorkPlanDraft(id: string): Promise<void> {
  const res = await fetch(`${DRAFTS_URL}/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (!res.ok) throw new Error("Could not delete the saved Work Plan draft.");
}
