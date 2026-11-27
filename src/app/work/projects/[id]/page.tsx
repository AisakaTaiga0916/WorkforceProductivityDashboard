import { requireSession } from "@/lib/access";
import { redirect, notFound } from "next/navigation";
import { isSystemModuleEnabled } from "@/modules/platform/settings/system-modules-db";
import { ModuleDisabledNotice } from "@/components/ModuleDisabledNotice";
import {
  getProjectDtoForViewer,
  resolveProjectViewer,
} from "@/modules/projects/project-service";
import { ProjectDetailClient } from "./project-detail-client";

export const dynamic = "force-dynamic";

export default async function WorkProjectDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireSession();
  if (!session?.user) redirect("/signin");
  if (!["SuperAdmin", "HighAdmin", "Personnel", "Admin"].includes(session.user.role)) {
    redirect("/");
  }
  if (!(await isSystemModuleEnabled("projects"))) {
    return <ModuleDisabledNotice module="projects" />;
  }

  const { id } = await params;
  const viewer = await resolveProjectViewer(session);
  const project = await getProjectDtoForViewer(viewer, id);
  if (!project) notFound();

  const canMultiAssign =
    session.user.role === "SuperAdmin" ||
    session.user.role === "HighAdmin" ||
    session.user.role === "Admin";

  return <ProjectDetailClient initialProject={project} canMultiAssign={canMultiAssign} />;
}
