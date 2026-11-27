import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Workforce → Activities. */
export default function WorkforceActivitiesPage() {
  redirect("/admin/workforce?view=activity");
}
