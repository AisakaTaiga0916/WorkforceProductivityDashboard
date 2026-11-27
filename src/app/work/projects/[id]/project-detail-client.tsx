"use client";

import { useCallback, useState } from "react";
import type { ProjectDto } from "@/modules/projects/project-service";
import { ProjectDetailView } from "../project-status-board";

export function ProjectDetailClient({
  initialProject,
  canMultiAssign = false,
}: {
  initialProject: ProjectDto;
  canMultiAssign?: boolean;
}) {
  const [project, setProject] = useState(initialProject);
  const [error, setError] = useState<string | null>(null);

  const patchProject = useCallback(async (body: Record<string, unknown>) => {
    setError(null);
    const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as
      | { project?: ProjectDto; error?: string }
      | null;
    if (!res.ok || !json?.project) {
      setError(json?.error ?? "Update failed");
      return false;
    }
    setProject(json.project);
    return true;
  }, [project.id]);

  return (
    <ProjectDetailView
      project={project}
      patchProject={patchProject}
      replaceProject={setProject}
      error={error}
      canMultiAssign={canMultiAssign}
    />
  );
}
