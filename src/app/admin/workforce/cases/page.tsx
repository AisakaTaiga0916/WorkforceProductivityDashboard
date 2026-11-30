import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/access";
import { permissionSubjectFromSession } from "@/modules/platform/rbac/permissions";
import { isSystemModuleEnabled } from "@/modules/platform/settings/system-modules-db";
import { ModuleDisabledNotice } from "@/components/ModuleDisabledNotice";
import { hasCasesPermission } from "@/modules/workforce/cases/cases-permissions";
import { CasesQueueClient } from "./cases-queue-client";

export const dynamic = "force-dynamic";

export default async function WorkforceCasesPage() {
  const session = await requireSession();
  if (!session?.user) redirect("/signin");

  if (!(await isSystemModuleEnabled("cases"))) {
    return <ModuleDisabledNotice module="cases" />;
  }

  const subject = permissionSubjectFromSession(session);
  const canRead = await hasCasesPermission(subject, "read");
  if (!canRead) redirect("/?tab=needs_action");

  const [canCreate, canManage, canReview] = await Promise.all([
    hasCasesPermission(subject, "create"),
    hasCasesPermission(subject, "manage"),
    hasCasesPermission(subject, "review"),
  ]);
  const canViewScoped = canCreate || canManage || canReview;

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-orange-600">
            Workforce
          </p>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50">
            Cases
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Incident Reports and Notices to Explain — separate from Requests.
          </p>
        </div>
        {canCreate ? (
          <Link
            href="/admin/workforce/cases/new"
            className="rounded-lg bg-orange-600 px-3 py-2 text-sm font-semibold text-white hover:bg-orange-500"
          >
            New case
          </Link>
        ) : null}
      </div>
      <CasesQueueClient canCreate={canCreate} canViewScoped={canViewScoped} />
    </div>
  );
}
