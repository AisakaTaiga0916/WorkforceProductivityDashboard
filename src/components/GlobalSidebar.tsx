"use client";

import { isElevatedPlatformRole, portalRoleDisplayLabel } from "@/lib/staff-role";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { Suspense, useEffect, useRef, useState } from "react";
import {
  Building2,
  CheckSquare,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Shield,
  Ticket,
  UserRound,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { BRAND_TITLE } from "@/lib/brand";
import { navLinkActive } from "@/lib/nav-link-active";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { SidebarCreate } from "@/components/SidebarCreate";
import { SidebarOpsWidget } from "@/components/SidebarOpsWidget";
import { closeStaffMobileNav, subscribeStaffMobileNav } from "@/lib/staff-mobile-nav";
import { SESSION_PROFILE_IMAGE_ROUTE } from "@/lib/session-profile-image";
import { useSidebarSummary } from "@/lib/sidebar-summary-client";
import { cn } from "@/lib/cn";
import { useSystemModules } from "@/modules/platform/settings/system-modules-client";
import { isHrefVisibleForModules, type SystemModuleVisibility } from "@/modules/platform/settings/system-modules";
import { usePermissions } from "@/modules/platform/rbac/permissions-client";
import { hasAnyDashboardPermission } from "@/modules/dashboard/dashboard-tabs";

const COLLAPSED_STORAGE_KEY = "sidebar-collapsed";
const BRAND_SHORT = "WPD";

type NavEntry = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shows the viewer's pending-approval count. */
  approvalsBadge?: boolean;
};
type NavSection = { id: "operate" | "people" | "admin"; label: string; items: NavEntry[] };

function sectionsForRole(
  role: string | undefined,
  showWorkforce: boolean,
  showCases: boolean,
): NavSection[] {
  if (role === "Personnel-Guard") {
    const items: NavEntry[] = [
      { href: "/travel-orders", label: "Travel Orders", icon: Ticket },
    ];
    if (showCases) items.push({ href: "/admin/workforce/cases", label: "Cases", icon: ClipboardList });
    return [
      {
        id: "operate",
        label: "Operate",
        items,
      },
    ];
  }
  const isStaff = isElevatedPlatformRole(role) || role === "Admin" || role === "Personnel";
  if (!isStaff) {
    const items: NavEntry[] = [{ href: "/", label: "Home", icon: LayoutDashboard }];
    if (showCases) items.push({ href: "/admin/workforce/cases", label: "Cases", icon: ClipboardList });
    return [{ id: "operate", label: "Operate", items }];
  }
  const sections: NavSection[] = [
    {
      id: "operate",
      label: "Operate",
      items: [
        { href: "/", label: "Dashboard", icon: LayoutDashboard, approvalsBadge: true },
        { href: "/agent", label: "Requests", icon: Ticket },
        { href: "/work", label: "Work", icon: CheckSquare },
        ...(showCases
          ? [{ href: "/admin/workforce/cases", label: "Cases", icon: ClipboardList }]
          : []),
      ],
    },
  ];
  if (showWorkforce) {
    sections.push({
      id: "people",
      label: "People",
      items: [{ href: "/admin/workforce", label: "Workforce", icon: Users }],
    });
  }
  if (role === "SuperAdmin") {
    sections.push({
      id: "admin",
      label: "Admin",
      items: [{ href: "/admin/superadmin-settings", label: "SuperAdmin Settings", icon: Shield }],
    });
  }
  return sections;
}

/** Drop entries (and emptied sections) for modules turned off in System Settings. */
function filterSectionsByModules(
  sections: NavSection[],
  modules: SystemModuleVisibility,
): NavSection[] {
  return sections.flatMap((section) => {
    const items = section.items.filter((item) => isHrefVisibleForModules(item.href, modules));
    return items.length > 0 ? [{ ...section, items }] : [];
  });
}

function isEntryActive(pathname: string, href: string): boolean {
  if (href === "/agent") {
    // One Requests entry covers every board view, request detail, and request reports.
    return (
      pathname === "/agent" ||
      pathname.startsWith("/agent/") ||
      pathname.startsWith("/tickets") ||
      pathname === "/admin/manual-assignment"
    );
  }
  return navLinkActive(pathname, href);
}

function BadgeCount({ value, dot }: { value: number; dot?: boolean }) {
  if (value <= 0) return null;
  return (
    <span
      className={cn(
        "inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-[18px] text-white tabular-nums",
        dot && "absolute -right-1 -top-1 ring-2 ring-zinc-50 dark:ring-zinc-950",
      )}
    >
      {value > 99 ? "99+" : value}
    </span>
  );
}

function SidebarNav({
  sections,
  pathname,
  collapsed,
  pendingApprovals,
  onNavigate,
}: {
  sections: NavSection[];
  pathname: string;
  collapsed: boolean;
  pendingApprovals: number;
  onNavigate?: () => void;
}) {
  return (
    <nav aria-label="Primary" className={cn("py-3", collapsed ? "px-2" : "px-2.5")}>
      {sections.map((section, index) => (
        <div key={section.id} className={cn(index > 0 && "mt-3")}>
          {collapsed ? (
            index > 0 ? (
              <div className="mx-2 mb-3 border-t border-zinc-200 dark:border-zinc-800" aria-hidden />
            ) : null
          ) : (
            <p className="mb-1 px-2.5 text-[10px] font-bold uppercase tracking-[0.18em] text-zinc-400 dark:text-zinc-500">
              {section.label}
            </p>
          )}
          <ul className="space-y-0.5">
            {section.items.map((item) => {
              const active = isEntryActive(pathname, item.href);
              const Icon = item.icon;
              const badge = item.approvalsBadge ? pendingApprovals : 0;
              const title =
                badge > 0 ? `${item.label} · ${badge} waiting on your approval` : item.label;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    title={title}
                    aria-label={collapsed ? title : undefined}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group flex items-center rounded-xl text-sm font-semibold transition",
                      collapsed ? "justify-center p-1.5" : "gap-3 px-2.5 py-1.5",
                      active
                        ? "bg-orange-500/15 text-orange-800 ring-1 ring-inset ring-orange-500/25 dark:text-orange-200 dark:ring-orange-400/20"
                        : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100",
                    )}
                  >
                    <span
                      className={cn(
                        "relative inline-flex size-8 shrink-0 items-center justify-center rounded-lg",
                        active
                          ? "bg-orange-600 text-white"
                          : "bg-zinc-100 text-zinc-600 group-hover:text-zinc-900 dark:bg-zinc-900 dark:text-zinc-300 dark:group-hover:text-zinc-100",
                      )}
                    >
                      <Icon size={16} strokeWidth={2.1} aria-hidden />
                      {collapsed ? <BadgeCount value={badge} dot /> : null}
                    </span>
                    {collapsed ? null : (
                      <>
                        <span className="min-w-0 flex-1 truncate whitespace-nowrap">{item.label}</span>
                        <BadgeCount value={badge} />
                      </>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function BrandMark() {
  return (
    <Link href="/" title={BRAND_TITLE} className="min-w-0 flex-1 truncate">
      <span className="block truncate text-base font-extrabold leading-tight tracking-[0.08em] text-zinc-900 dark:text-zinc-50">
        {BRAND_SHORT}
      </span>
      <span className="block truncate text-[10px] font-semibold uppercase leading-tight tracking-[0.14em] text-zinc-500 dark:text-zinc-400">
        Workforce Productivity
      </span>
    </Link>
  );
}

function AccountFooter({
  collapsed,
  userName,
  userEmail,
  roleLabel,
  avatarSrc,
  active,
  onNavigate,
}: {
  collapsed: boolean;
  userName: string;
  userEmail: string;
  roleLabel: string;
  avatarSrc: string | undefined;
  active: boolean;
  onNavigate?: () => void;
}) {
  const avatar = (
    <Avatar className="size-8 shrink-0 border border-orange-500/30 bg-gradient-to-br from-orange-600 to-orange-800 text-white">
      <AvatarImage src={avatarSrc} alt={userName} />
      <AvatarFallback className="bg-transparent">
        <UserRound className="size-3.5" aria-hidden />
      </AvatarFallback>
    </Avatar>
  );
  const signOutButton = (
    <button
      type="button"
      onClick={() => {
        onNavigate?.();
        void signOut({ callbackUrl: "/" });
      }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-orange-600 text-xs font-semibold text-white transition hover:bg-orange-500",
        collapsed ? "size-8" : "h-8 px-2.5",
      )}
      title="Sign out"
      aria-label="Sign out"
    >
      <LogOut size={13} aria-hidden />
      {collapsed ? null : "Sign out"}
    </button>
  );

  return (
    <div
      className={cn(
        "flex shrink-0 border-t border-zinc-200/80 py-2.5 dark:border-zinc-800",
        collapsed ? "flex-col items-center gap-2 px-2" : "items-center gap-2 px-3",
      )}
    >
      <Link
        href="/admin/account"
        onClick={onNavigate}
        title={`${userName} · ${userEmail}`}
        aria-label={collapsed ? `My account (${userName})` : undefined}
        className={cn(
          "flex min-w-0 items-center gap-2 rounded-xl transition",
          collapsed ? "p-0.5" : "flex-1 px-1.5 py-1",
          active
            ? "bg-orange-500/15 ring-1 ring-inset ring-orange-500/25"
            : "hover:bg-zinc-100 dark:hover:bg-zinc-900",
        )}
      >
        {avatar}
        {collapsed ? null : (
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold leading-snug text-zinc-900 dark:text-zinc-50">
              {userName}
            </p>
            <p className="truncate text-[11px] font-medium leading-snug text-orange-600 dark:text-orange-400">
              {roleLabel}
            </p>
          </div>
        )}
      </Link>
      {signOutButton}
    </div>
  );
}

export function GlobalSidebar({ initialRole }: { initialRole?: string }) {
  return (
    <Suspense fallback={null}>
      <GlobalSidebarInner initialRole={initialRole} />
    </Suspense>
  );
}

function GlobalSidebarInner({ initialRole }: { initialRole?: string }) {
  const pathname = usePathname();
  const { data } = useSession();
  const role = data?.user?.role ?? initialRole;
  const modules = useSystemModules(Boolean(role) && role !== "Customer");
  const isStaff = isElevatedPlatformRole(role) || role === "Admin" || role === "Personnel";
  const { data: summary } = useSidebarSummary(isStaff);
  const permissionState = usePermissions();
  const roleLabel = portalRoleDisplayLabel(role) || "Staff";
  const userName = data?.user?.name ?? data?.user?.email ?? "Account";
  const userEmail = data?.user?.email ?? "";
  const avatarEmail = userEmail.trim().toLowerCase();
  const avatarSrc = data?.user
    ? data.user.image && /^https?:\/\//i.test(data.user.image)
      ? data.user.image
      : `${SESSION_PROFILE_IMAGE_ROUTE}?u=${encodeURIComponent(avatarEmail || data.user.id || "me")}`
    : undefined;
  const accountActive = navLinkActive(pathname, "/admin/account");
  const [collapsed, setCollapsed] = useState(false);
  const [mobilePresent, setMobilePresent] = useState(false);
  const [mobileEntered, setMobileEntered] = useState(false);
  const mobileCloseTimer = useRef<number | null>(null);
  const MOBILE_SLIDE_MS = 320;

  useEffect(() => {
    queueMicrotask(() => {
      setCollapsed(window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === "1");
    });
  }, []);

  useEffect(() => {
    return () => {
      if (mobileCloseTimer.current != null) window.clearTimeout(mobileCloseTimer.current);
    };
  }, []);

  function openMobile() {
    if (mobileCloseTimer.current != null) {
      window.clearTimeout(mobileCloseTimer.current);
      mobileCloseTimer.current = null;
    }
    setMobilePresent(true);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => setMobileEntered(true));
    });
  }

  function closeMobile() {
    setMobileEntered(false);
    if (mobileCloseTimer.current != null) window.clearTimeout(mobileCloseTimer.current);
    mobileCloseTimer.current = window.setTimeout(() => {
      setMobilePresent(false);
      mobileCloseTimer.current = null;
      closeStaffMobileNav();
    }, MOBILE_SLIDE_MS);
  }

  useEffect(() => {
    return subscribeStaffMobileNav((open) => {
      if (open) openMobile();
      else closeMobile();
    });
  }, []);

  // Close the mobile drawer after navigating.
  useEffect(() => {
    if (mobileCloseTimer.current != null) {
      window.clearTimeout(mobileCloseTimer.current);
      mobileCloseTimer.current = null;
    }
    queueMicrotask(() => {
      setMobileEntered(false);
      setMobilePresent(false);
    });
    closeStaffMobileNav();
  }, [pathname]);

  useEffect(() => {
    if (!mobilePresent) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [mobilePresent]);

  if (
    pathname === "/signin" ||
    pathname === "/signup" ||
    pathname === "/customer/signin" ||
    pathname === "/customer/signup"
  ) {
    return null;
  }

  const showDashboard =
    !isStaff || !permissionState.loaded || hasAnyDashboardPermission(permissionState.permissions);
  // Workforce is Admin / Super Admin by default (hierarchy.read|manage). Employees lack both.
  const showWorkforce =
    isElevatedPlatformRole(role) ||
    role === "Admin" ||
    (permissionState.loaded &&
      (permissionState.permissions.has("hierarchy.read") ||
        permissionState.permissions.has("hierarchy.manage")));
  const casesAccessKeys = [
    "cases.create",
    "cases.read",
    "cases.update",
    "cases.delete",
    "cases.respond",
    "cases.submit",
    "cases.review",
    "cases.approve",
    "cases.close",
    "cases.manage",
    "cases.assign",
  ];
  const showCases =
    permissionState.loaded &&
    casesAccessKeys.some((key) => permissionState.permissions.has(key));
  const sections = filterSectionsByModules(
    sectionsForRole(role, showWorkforce, showCases),
    modules,
  ).flatMap((section) => {
    const items = section.items.filter((item) => showDashboard || !item.approvalsBadge);
    return items.length > 0 ? [{ ...section, items }] : [];
  });
  const pendingApprovals = summary?.pendingApprovals ?? 0;

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev;
      window.localStorage.setItem(COLLAPSED_STORAGE_KEY, next ? "1" : "0");
      return next;
    });
  }

  function expand() {
    setCollapsed(false);
    window.localStorage.setItem(COLLAPSED_STORAGE_KEY, "0");
  }

  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";

  return (
    <>
      {mobilePresent ? (
        <>
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={closeMobile}
            className={cn(
              "fixed inset-0 z-[89] bg-zinc-950/45 transition-opacity duration-300 ease-out lg:hidden dark:bg-black/55",
              mobileEntered ? "opacity-100" : "opacity-0",
            )}
          />
          <div
            className={cn(
              "fixed inset-y-0 left-0 z-[90] flex w-[min(20rem,88vw)] flex-col bg-zinc-50 text-zinc-900 shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:hidden dark:bg-zinc-950 dark:text-zinc-100",
              mobileEntered ? "translate-x-0" : "-translate-x-full",
            )}
            role="dialog"
            aria-modal="true"
            aria-label="Main navigation"
          >
            <div className="flex h-16 shrink-0 items-center gap-2 border-b border-zinc-200 px-3 pt-[env(safe-area-inset-top,0px)] dark:border-zinc-800">
              <button
                type="button"
                onClick={closeMobile}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
                aria-label="Close navigation menu"
              >
                <X size={18} aria-hidden />
              </button>
              <BrandMark />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <SidebarNav
                sections={sections}
                pathname={pathname}
                collapsed={false}
                pendingApprovals={pendingApprovals}
                onNavigate={closeMobile}
              />
              {isStaff ? (
                <div className="px-3 pb-3">
                  <SidebarCreate onNavigate={closeMobile} />
                </div>
              ) : null}
              {isStaff ? <SidebarOpsWidget compact /> : null}
            </div>
            <div className="pb-[env(safe-area-inset-bottom,0px)]">
              <AccountFooter
                collapsed={false}
                userName={userName}
                userEmail={userEmail}
                roleLabel={roleLabel}
                avatarSrc={avatarSrc}
                active={accountActive}
                onNavigate={closeMobile}
              />
            </div>
          </div>
        </>
      ) : null}

      <aside
        className={cn(
          "hidden h-full min-h-0 shrink-0 flex-col self-stretch overflow-hidden border-r border-zinc-200 bg-zinc-50 lg:flex dark:border-zinc-800 dark:bg-zinc-950",
          "transition-[width] duration-200 ease-out",
          collapsed ? "w-[4.5rem]" : "w-64",
        )}
        aria-label="Sidebar"
      >
        <div
          className={cn(
            "flex h-16 shrink-0 items-center gap-2 border-b border-zinc-200/80 dark:border-zinc-800",
            collapsed ? "justify-center px-2" : "px-3",
          )}
        >
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={toggleLabel}
            aria-expanded={!collapsed}
            title={toggleLabel}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-100 hover:text-orange-600 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-orange-400"
          >
            {collapsed ? (
              <PanelLeftOpen size={18} aria-hidden />
            ) : (
              <PanelLeftClose size={18} aria-hidden />
            )}
          </button>
          {collapsed ? null : <BrandMark />}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain">
          <SidebarNav
            sections={sections}
            pathname={pathname}
            collapsed={collapsed}
            pendingApprovals={pendingApprovals}
          />
          {isStaff ? (
            <div className={cn("pb-3", collapsed ? "flex justify-center px-2" : "px-2.5")}>
              <SidebarCreate collapsed={collapsed} />
            </div>
          ) : null}
          {isStaff ? (
            collapsed ? (
              <div className="flex justify-center border-t border-zinc-200/80 px-2 py-3 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={expand}
                  className="inline-flex size-10 items-center justify-center rounded-xl text-orange-600 transition hover:bg-zinc-100 dark:text-orange-300 dark:hover:bg-zinc-900"
                  title={`Company: ${summary?.companyDesignation ?? "—"} — expand to switch`}
                  aria-label="Expand sidebar to switch company and see queue counts"
                >
                  <Building2 size={18} aria-hidden />
                </button>
              </div>
            ) : (
              <SidebarOpsWidget />
            )
          ) : null}
        </div>

        <AccountFooter
          collapsed={collapsed}
          userName={userName}
          userEmail={userEmail}
          roleLabel={roleLabel}
          avatarSrc={avatarSrc}
          active={accountActive}
        />
      </aside>
    </>
  );
}
