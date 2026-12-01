/** Leader-chain link on the Workforce chart (display only, one company). */
export type OrgChartPersonParentRow = {
  companyId: string;
  mergedSourceUserId: string;
  /** Null = on the chart as a root (top of chain). */
  parentMergedSourceUserId: string | null;
};
