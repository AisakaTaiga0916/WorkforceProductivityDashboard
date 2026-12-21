export type BreadcrumbSegment = {
  label: string;
  href?: string;
};

const ROUTE_LABELS: Record<string, string> = {
  agent: "Assign Requests",
  work: "Work",
  tasks: "Tasks",
  projects: "Projects",
  "work-plans": "Work Plans",
  tickets: "Requests",
  process: "Process Controls",
  admin: "Administration",
  workforce: "User / Position management",
  cases: "Cases",
  "manual-assignment": "Assign Requests",
  "superadmin-settings": "SuperAdmin Settings",
  account: "My account",
  "my-requests": "My Requests",
  "travel-orders": "Travel Orders",
  new: "Create Request",
};

const QUERY_CRUMBS: Array<{
  match: (params: URLSearchParams) => boolean;
  segments: BreadcrumbSegment[];
}> = [
  {
    match: (params) => params.get("assigned") === "UNASSIGNED",
    segments: [
      { label: "Boards", href: "/agent" },
      { label: "Unassigned" },
    ],
  },
  {
    match: (params) => params.get("board") === "company",
    segments: [
      { label: "Boards", href: "/agent" },
      { label: "Group Board" },
    ],
  },
  {
    match: (params) => params.get("board") === "kpi",
    segments: [{ label: "Tasks", href: "/work/tasks" }],
  },
];

function titleCaseSegment(raw: string) {
  return raw
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function buildStaffBreadcrumbs(
  pathname: string,
  searchParams: URLSearchParams | null,
): BreadcrumbSegment[] {
  const home: BreadcrumbSegment = { label: "Home", href: "/" };
  if (pathname === "/") return [home];

  const params = searchParams ?? new URLSearchParams();
  for (const rule of QUERY_CRUMBS) {
    if (rule.match(params)) {
      return [home, ...rule.segments];
    }
  }

  const parts = pathname.split("/").filter(Boolean);

  if (parts[0] === "agent" && parts[1] === "tickets" && parts[2]) {
    return [
      home,
      { label: "My Work", href: "/agent" },
      { label: "Assign Requests", href: "/agent" },
      { label: parts[2] },
    ];
  }

  if (parts[0] === "work" && parts[1] === "tasks") {
    const taskId = params.get("task");
    if (taskId) {
      return [
        home,
        { label: "Work", href: "/work/tasks" },
        { label: "Tasks", href: "/work/tasks" },
        { label: taskId },
      ];
    }
    return [home, { label: "Work", href: "/work/tasks" }, { label: "Tasks" }];
  }

  if (parts[0] === "work" && parts[1] === "projects") {
    const projectId = parts[2];
    return projectId
      ? [
          home,
          { label: "Work", href: "/work/tasks" },
          { label: "Projects", href: "/work/projects" },
          { label: projectId },
        ]
      : [home, { label: "Work", href: "/work/tasks" }, { label: "Projects" }];
  }

  if (parts[0] === "work" && parts[1] === "reports") {
    return [home, { label: "Work", href: "/work" }, { label: "Reports" }];
  }

  if (parts[0] === "agent" && parts[1] === "reports") {
    return [home, { label: "Requests", href: "/agent" }, { label: "Reports" }];
  }

  if (parts[0] === "work" && parts[1] === "work-plans") {
    return [home, { label: "Work", href: "/work" }, { label: "Work Plans" }];
  }

  if (parts[0] === "work") {
    return [home, { label: "Work", href: "/work" }];
  }

  if (parts[0] === "agent" && parts[1] === "approvals") {
    return [home, { label: "My Work", href: "/agent" }, { label: "My Assigned", href: "/agent" }];
  }

  if (parts[0] === "agent") {
    if (params.get("assigned") === "UNASSIGNED") {
      return [home, { label: "Boards", href: "/agent" }, { label: "Unassigned" }];
    }
    if (params.get("pane") === "mine") {
      return [home, { label: "My Work", href: "/agent?pane=mine" }, { label: "My Requests" }];
    }
    return [home, { label: "My Work", href: "/agent" }, { label: "My Assigned", href: "/agent" }];
  }

  if (parts[0] === "my-requests") {
    return [home, { label: "My Work", href: "/agent?pane=mine" }, { label: "My Requests" }];
  }

  if (parts[0] === "travel-orders") {
    const tail = parts[1] ? titleCaseSegment(parts[1]) : null;
    return tail
      ? [
          home,
          { label: "Boards", href: "/travel-orders" },
          { label: "Travel Orders", href: "/travel-orders" },
          { label: tail },
        ]
      : [home, { label: "Boards", href: "/travel-orders" }, { label: "Travel Orders" }];
  }

  if (parts[0] === "tickets" && parts[1] === "new") {
    return [home, { label: "Create Request" }];
  }

  if (parts[0] === "tickets" && parts[1]) {
    return [home, { label: "Requests", href: "/agent?pane=mine" }, { label: parts[1] }];
  }

  if (parts[0] === "cases" && parts[1]) {
    return [home, { label: "Needs action", href: "/?tab=needs_action" }, { label: "Case" }];
  }

  if (parts[0] === "admin" && parts[1] === "manual-assignment") {
    return [home, { label: "Boards", href: "/admin/manual-assignment" }, { label: "Assign Requests" }];
  }

  const crumbs: BreadcrumbSegment[] = [home];
  let pathAcc = "";
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    pathAcc += `/${part}`;
    const isLast = i === parts.length - 1;
    const mapped = ROUTE_LABELS[part];
    const label = mapped ?? titleCaseSegment(part);
    crumbs.push(isLast ? { label } : { label, href: pathAcc });
  }
  return crumbs;
}

/** Short page name for the compact mobile header. */
export function staffPageTitle(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean);
  const [first, second, third] = parts;
  if (!first) return "Dashboard";
  if (first === "agent") {
    if (second === "reports") return "Request Reports";
    if (second === "notifications") return "Notifications";
    return "Requests";
  }
  if (first === "tickets") return second === "new" ? "Create Request" : "Request";
  if (first === "work") {
    if (second === "tasks") return "Tasks";
    if (second === "projects") return third ? "Project" : "Projects";
    if (second === "work-plans") return third === "new" ? "New Work Plan" : "Work Plans";
    if (second === "reports") return "Work Reports";
    return "Work";
  }
  if (first === "admin") {
    if (second === "account") return "My account";
    return second ? (ROUTE_LABELS[second] ?? titleCaseSegment(second)) : "Administration";
  }
  if (first === "cases") return second ? "Case" : "Cases";
  return ROUTE_LABELS[first] ?? titleCaseSegment(first);
}

export function mergeBreadcrumbTail(
  base: BreadcrumbSegment[],
  tail: BreadcrumbSegment[],
): BreadcrumbSegment[] {
  if (tail.length === 0) return base;
  const parent = base.slice(0, -1);
  return [...parent, ...tail];
}
