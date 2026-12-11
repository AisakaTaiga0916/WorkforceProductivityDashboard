/** Format procedural status as "TO BE <STEP LABEL>" (keeps role "BY"). */
export function formatNeedsToBeProceduralLabel(stepLabel: string): string {
  const cleaned = stepLabel.replace(/\s+/g, " ").trim();
  return `TO BE ${cleaned}`;
}
