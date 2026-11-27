"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { ChevronDown, Plus } from "lucide-react";
import { cn } from "@/lib/cn";
import { isElevatedPlatformRole } from "@/lib/staff-role";
import { NEW_WORK_PLAN_HREF, workCreateHref } from "@/lib/work-deep-link-params";
import { permissionAllows, usePermissions } from "@/modules/platform/rbac/permissions-client";
import { useSystemModules } from "@/modules/platform/settings/system-modules-client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type CreateAction = { id: string; href: string; label: string };

const NEW_REQUEST: CreateAction = { id: "request", href: "/tickets/new", label: "New Request" };

function onRoute(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Create follows the current module: Add Task on Work → Tasks, Add Project on Projects,
 * New Work Plan on Work Plans, New Request on the Request Board. Elsewhere it offers a chooser.
 */
function useCreateActions() {
  const pathname = usePathname() ?? "";
  const { data } = useSession();
  const role = data?.user?.role;
  const modules = useSystemModules(Boolean(role) && role !== "Customer");
  const permissions = usePermissions();
  const canAddTask = (isElevatedPlatformRole(role) || role === "Admin") && modules.tasks;
  const canAddProject =
    modules.projects && permissions.loaded && permissionAllows(permissions, "projects.create");

  const all: CreateAction[] = [
    ...(modules.requests ? [NEW_REQUEST] : []),
    ...(canAddTask
      ? [{ id: "task", href: workCreateHref("/work/tasks"), label: "Add Task" }]
      : []),
    ...(canAddProject
      ? [{ id: "project", href: workCreateHref("/work/projects"), label: "Add Project" }]
      : []),
    ...(modules.work_plans
      ? [{ id: "work-plan", href: NEW_WORK_PLAN_HREF, label: "New Work Plan" }]
      : []),
  ];
  const byId = new Map(all.map((action) => [action.id, action]));

  let contextual: CreateAction | null = null;
  if (onRoute(pathname, "/work/tasks")) contextual = byId.get("task") ?? null;
  else if (onRoute(pathname, "/work/projects")) contextual = byId.get("project") ?? null;
  else if (onRoute(pathname, "/work/work-plans")) contextual = byId.get("work-plan") ?? null;
  else if (onRoute(pathname, "/agent") || onRoute(pathname, "/tickets")) {
    contextual = byId.get("request") ?? null;
  }
  return { contextual, all };
}

const BUTTON_CLASS =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-orange-600 text-sm font-semibold text-white shadow-sm transition hover:bg-orange-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-950";

export function SidebarCreate({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const router = useRouter();
  const { contextual, all } = useCreateActions();
  if (all.length === 0) return null;

  const sizeClass = collapsed ? "size-10" : "h-10 w-full px-3";

  if (contextual || all.length === 1) {
    const action = contextual ?? all[0]!;
    return (
      <Link
        href={action.href}
        onClick={onNavigate}
        className={cn(BUTTON_CLASS, sizeClass)}
        title={action.label}
        aria-label={action.label}
      >
        <Plus className="size-4 shrink-0" aria-hidden />
        {collapsed ? null : <span className="truncate">{action.label}</span>}
      </Link>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(BUTTON_CLASS, sizeClass)}
        title="Create"
        aria-label="Create"
      >
        <Plus className="size-4 shrink-0" aria-hidden />
        {collapsed ? null : (
          <>
            <span className="flex-1 truncate text-left">Create</span>
            <ChevronDown className="size-4 shrink-0 opacity-80" aria-hidden />
          </>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={collapsed ? "right" : "bottom"}
        align="start"
        className="z-[95] w-52"
      >
        <DropdownMenuLabel className="text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-500">
          Create
        </DropdownMenuLabel>
        {all.map((action) => (
          <DropdownMenuItem
            key={action.id}
            onSelect={() => {
              onNavigate?.();
              router.push(action.href);
            }}
          >
            <Plus className="size-3.5 text-orange-600 dark:text-orange-400" aria-hidden />
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
