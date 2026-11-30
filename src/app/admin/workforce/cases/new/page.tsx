import { redirect } from "next/navigation";
import { requireSession } from "@/lib/access";
import { hasPermission, permissionSubjectFromSession } from "@/modules/platform/rbac/permissions";
import { isSystemModuleEnabled } from "@/modules/platform/settings/system-modules-db";
import { ModuleDisabledNotice } from "@/components/ModuleDisabledNotice";
import { NewCaseClient } from "./new-case-client";

export const dynamic = "force-dynamic";

export default async function NewWorkforceCasePage() {
  const session = await requireSession();
  if (!session?.user) redirect("/signin");
  if (!(await isSystemModuleEnabled("cases"))) {
    return <ModuleDisabledNotice module="cases" />;
  }
  const canCreate = await hasPermission(permissionSubjectFromSession(session), "cases.create");
  if (!canCreate) redirect("/admin/workforce/cases");

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 sm:p-6">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-orange-600">
          Workforce · Cases
        </p>
        <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
          Issue a case
        </h1>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
          Creates a draft, then you can fill details and issue.
        </p>
      </div>
      <NewCaseClient />
    </div>
  );
}
