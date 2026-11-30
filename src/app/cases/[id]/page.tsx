import { redirect } from "next/navigation";
import { requireSession } from "@/lib/access";
import { hasPermission, permissionSubjectFromSession } from "@/modules/platform/rbac/permissions";
import { isSystemModuleEnabled } from "@/modules/platform/settings/system-modules-db";
import { ModuleDisabledNotice } from "@/components/ModuleDisabledNotice";
import { CaseDetailClient } from "@/app/admin/workforce/cases/[id]/case-detail-client";

export const dynamic = "force-dynamic";

/**
 * Staff case detail (issuer + recipient). Linked from Needs action / notifications
 * so Employees are not bounced through Administration → Workforce gates.
 */
export default async function StaffCaseDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireSession();
  if (!session?.user) redirect("/signin");
  if (!(await isSystemModuleEnabled("cases"))) {
    return <ModuleDisabledNotice module="cases" />;
  }

  const subject = permissionSubjectFromSession(session);
  const [canRead, canRespond, canSubmit] = await Promise.all([
    hasPermission(subject, "cases.read"),
    hasPermission(subject, "cases.respond"),
    hasPermission(subject, "cases.submit"),
  ]);
  if (!canRead && !canRespond && !canSubmit) {
    redirect("/?tab=needs_action");
  }

  const { id } = await params;
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
      <CaseDetailClient caseId={id} backHref="/?tab=needs_action" backLabel="Back to Needs action" />
    </div>
  );
}
