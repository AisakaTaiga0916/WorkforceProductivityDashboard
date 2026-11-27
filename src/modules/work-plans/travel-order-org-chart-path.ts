/** Suggested "To be Confirmed by" person for a Work Plan (copied onto the plan at create). */
export type TravelOrderRecommendedConfirmer = {
  agentId: string | null;
  agentName: string | null;
  sectionId: string | null;
  sectionName: string | null;
  hint: string | null;
};
