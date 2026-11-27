import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

function firstQuery(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/** Workforce → Org Chart. Manage without permission is sent back to View Chart by the shell. */
export default async function WorkforceOrgChartPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; team?: string | string[] }>;
}) {
  const params = await searchParams;
  const next = new URLSearchParams({ view: "org-chart" });
  next.set("tab", firstQuery(params.tab) === "manage" ? "manage" : "view");
  const team = firstQuery(params.team)?.trim();
  if (team && next.get("tab") === "view") next.set("team", team);
  redirect(`/admin/workforce?${next.toString()}`);
}
