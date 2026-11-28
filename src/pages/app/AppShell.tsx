import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useAuth } from "@/hooks/use-auth";
import {
  workspaceHref,
  type AppOutletContext,
  useWorkspace,
} from "@/hooks/use-workspace";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router";

function Icon({
  name,
}: {
  name: "overview" | "school" | "account" | "organizations";
}) {
  if (name === "overview") {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
      </svg>
    );
  }
  if (name === "school") {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 20h18M5 20V9l7-4 7 4v11" />
        <path d="M9.5 20v-5h5v5M9 11h.01M15 11h.01" />
      </svg>
    );
  }
  if (name === "account") {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="8.5" r="3.4" />
        <path d="M5 20c.7-3.5 3.4-5.4 7-5.4s6.3 1.9 7 5.4" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="7" height="6" rx="1.5" />
      <rect x="14" y="4" width="7" height="6" rx="1.5" />
      <rect x="3" y="14" width="7" height="6" rx="1.5" />
      <rect x="14" y="14" width="7" height="6" rx="1.5" />
    </svg>
  );
}

function initialOf(value: string): string {
  return value.trim().charAt(0).toUpperCase() || "V";
}

const SCHOOL_NAV: {
  label: string;
  items: { to: string; label: string; icon: string; permission: string }[];
}[] = [
  {
    label: "School",
    items: [
      {
        to: "/app/school/overview",
        label: "Overview",
        icon: "grid",
        permission: "school.read",
      },
      {
        to: "/app/school/profile",
        label: "School Profile",
        icon: "building",
        permission: "school.read",
      },
      {
        to: "/app/school/branches",
        label: "Branches",
        icon: "pin",
        permission: "branch.read",
      },
    ],
  },
  {
    label: "Academics",
    items: [
      {
        to: "/app/school/academic-years",
        label: "Academic Years",
        icon: "calendar",
        permission: "academic.read",
      },
      {
        to: "/app/school/classes",
        label: "Classes & Sections",
        icon: "layers",
        permission: "academic.read",
      },
      {
        to: "/app/school/subjects",
        label: "Subjects",
        icon: "book",
        permission: "academic.read",
      },
      {
        to: "/app/school/calendar",
        label: "School Calendar",
        icon: "calendar",
        permission: "calendar.read",
      },
    ],
  },
  {
    label: "Admissions",
    items: [
      {
        to: "/app/school/admissions",
        label: "Admissions Overview",
        icon: "inbox",
        permission: "admissions.read",
      },
      {
        to: "/app/school/admissions/enquiries",
        label: "Enquiries",
        icon: "clipboard",
        permission: "admissions.read",
      },
      {
        to: "/app/school/admissions/applications",
        label: "Applications",
        icon: "doc",
        permission: "admissions.read",
      },
      {
        to: "/app/school/admissions/settings",
        label: "Admission Settings",
        icon: "settings",
        permission: "admissions.read",
      },
    ],
  },
  {
    label: "Students",
    items: [
      {
        to: "/app/school/students",
        label: "Student Directory",
        icon: "people",
        permission: "student.read",
      },
      {
        to: "/app/school/enrollments",
        label: "Enrollments",
        icon: "cap",
        permission: "enrollment.read",
      },
    ],
  },
  {
    label: "Attendance",
    items: [
      {
        to: "/app/school/attendance",
        label: "Attendance Overview",
        icon: "calendar",
        permission: "attendance.read",
      },
      {
        to: "/app/school/attendance/entry",
        label: "Mark Attendance",
        icon: "clipboard",
        permission: "attendance.entry",
      },
      {
        to: "/app/school/attendance/report",
        label: "Attendance Report",
        icon: "grid",
        permission: "attendance.report",
      },
      {
        to: "/app/school/attendance/settings",
        label: "Attendance Settings",
        icon: "settings",
        permission: "attendance.manage",
      },
    ],
  },
  {
    label: "Library",
    items: [
      {
        to: "/app/school/library",
        label: "Library Overview",
        icon: "book",
        permission: "library.read",
      },
      {
        to: "/app/school/library/catalogue",
        label: "Catalogue",
        icon: "book",
        permission: "library.read",
      },
      {
        to: "/app/school/library/circulation",
        label: "Circulation",
        icon: "clipboard",
        permission: "library.read",
      },
      {
        to: "/app/school/library/fines",
        label: "Fines",
        icon: "coins",
        permission: "library.read",
      },
      {
        to: "/app/school/library/reports",
        label: "Library Reports",
        icon: "grid",
        permission: "library.read",
      },
      {
        to: "/app/school/library/settings",
        label: "Library Settings",
        icon: "settings",
        permission: "library.read",
      },
    ],
  },
  {
    label: "Transport",
    items: [
      {
        to: "/app/school/transport",
        label: "Transport Overview",
        icon: "grid",
        permission: "transport.read",
      },
      {
        to: "/app/school/transport/routes",
        label: "Routes & Stops",
        icon: "pin",
        permission: "transport.read",
      },
      {
        to: "/app/school/transport/vehicles",
        label: "Vehicles",
        icon: "layers",
        permission: "transport.read",
      },
      {
        to: "/app/school/transport/assignments",
        label: "Student Assignments",
        icon: "people",
        permission: "transport.read",
      },
      {
        to: "/app/school/transport/trips",
        label: "Trips & Rosters",
        icon: "clipboard",
        permission: "transport.read",
      },
      {
        to: "/app/school/transport/reports",
        label: "Transport Reports",
        icon: "grid",
        permission: "transport.read",
      },
    ],
  },
  {
    label: "Finance",
    items: [
      {
        to: "/app/school/finance",
        label: "Finance Overview",
        icon: "coins",
        permission: "finance.read",
      },
      {
        to: "/app/school/finance/fee-structures",
        label: "Fees & Structures",
        icon: "coins",
        permission: "finance.read",
      },
      {
        to: "/app/school/finance/invoices",
        label: "Invoices",
        icon: "doc",
        permission: "finance.read",
      },
      {
        to: "/app/school/finance/payments",
        label: "Payments",
        icon: "clipboard",
        permission: "finance.read",
      },
      {
        to: "/app/school/finance/concessions",
        label: "Concessions",
        icon: "cap",
        permission: "finance.read",
      },
      {
        to: "/app/school/finance/refunds",
        label: "Refunds",
        icon: "inbox",
        permission: "finance.read",
      },
      {
        to: "/app/school/finance/reports",
        label: "Finance Reports",
        icon: "grid",
        permission: "finance.read",
      },
      {
        to: "/app/school/finance/online-payments",
        label: "Online Payments",
        icon: "coins",
        permission: "finance.read",
      },
      {
        to: "/app/school/finance/settings",
        label: "Finance Settings",
        icon: "settings",
        permission: "finance.read",
      },
    ],
  },
  {
    label: "Examinations",
    items: [
      {
        to: "/app/school/examinations",
        label: "Examination Overview",
        icon: "grid",
        permission: "exam.read",
      },
      {
        to: "/app/school/examinations/exams",
        label: "Examinations",
        icon: "doc",
        permission: "exam.read",
      },
      {
        to: "/app/school/examinations/types",
        label: "Types & Scales",
        icon: "settings",
        permission: "exam.read",
      },
      {
        to: "/app/school/examinations/schedules",
        label: "Schedules",
        icon: "calendar",
        permission: "exam.read",
      },
      {
        to: "/app/school/examinations/marks",
        label: "Marks Entry",
        icon: "clipboard",
        permission: "exam.read",
      },
      {
        to: "/app/school/examinations/review",
        label: "Review & Publish",
        icon: "clipboard",
        permission: "exam.read",
      },
      {
        to: "/app/school/examinations/results",
        label: "Results",
        icon: "grid",
        permission: "exam.read",
      },
      {
        to: "/app/school/examinations/report-cards",
        label: "Report Cards",
        icon: "cap",
        permission: "exam.read",
      },
      {
        to: "/app/school/examinations/reports",
        label: "Examination Reports",
        icon: "grid",
        permission: "exam.report",
      },
      {
        to: "/app/school/examinations/settings",
        label: "Examination Settings",
        icon: "settings",
        permission: "exam.read",
      },
    ],
  },
  {
    label: "People",
    items: [
      {
        to: "/app/school/staff",
        label: "Staff",
        icon: "people",
        permission: "membership.read",
      },
      {
        to: "/app/school/roles",
        label: "Roles",
        icon: "shield",
        permission: "membership.read",
      },
      {
        to: "/app/school/portal-access",
        label: "Portal Access",
        icon: "people",
        permission: "portal.link.manage",
      },
    ],
  },
  {
    label: "Administration",
    items: [
      {
        to: "/app/school/settings",
        label: "Settings",
        icon: "settings",
        permission: "settings.read",
      },
      {
        to: "/app/school/settings/payment-gateway",
        label: "Payment Gateway",
        icon: "coins",
        permission: "payment.gateway.read",
      },
      {
        to: "/app/school/settings/branding",
        label: "Branding",
        icon: "building",
        permission: "school.branding.manage",
      },
      {
        to: "/app/school/audit-logs",
        label: "Audit Logs",
        icon: "doc",
        permission: "audit.read",
      },
    ],
  },
];

/**
 * Phase 10 workspace navigation. These groups are shown in addition to the
 * school console for the roles that hold the matching portal permission;
 * parents and students (with no staff permissions) get the portal navigation
 * only, never the administration sidebar.
 */
const PORTAL_NAV: {
  label: string;
  permission: string;
  items: { to: string; label: string; icon: string; end?: boolean }[];
}[] = [
  {
    label: "Faculty",
    permission: "portal.faculty.read",
    items: [
      { to: "/app/faculty", label: "Faculty Dashboard", icon: "grid", end: true },
      { to: "/app/faculty/classes", label: "My Classes", icon: "layers" },
      {
        to: "/app/faculty/examinations",
        label: "Examinations",
        icon: "doc",
      },
      { to: "/app/faculty/marks", label: "Marks Entry", icon: "clipboard" },
      { to: "/app/faculty/quizzes", label: "Quizzes", icon: "clipboard" },
      { to: "/app/faculty/question-bank", label: "Question Bank", icon: "book" },
      { to: "/app/faculty/results", label: "Results", icon: "cap" },
      { to: "/app/faculty/profile", label: "My Profile", icon: "people" },
    ],
  },
  {
    label: "Library desk",
    permission: "portal.library.read",
    items: [
      {
        to: "/app/portals/librarian",
        label: "Librarian workspace",
        icon: "book",
        end: true,
      },
    ],
  },
  {
    label: "Transport duty",
    permission: "portal.driver.read",
    items: [
      {
        to: "/app/portals/driver",
        label: "Driver console",
        icon: "pin",
        end: true,
      },
    ],
  },
  {
    label: "Family",
    permission: "portal.parent.read",
    items: [
      { to: "/app/parent", label: "Parent Dashboard", icon: "grid", end: true },
      { to: "/app/parent/children", label: "My Children", icon: "people" },
      { to: "/app/parent/profile", label: "My Profile", icon: "people" },
    ],
  },
  {
    label: "My school",
    permission: "portal.student.read",
    items: [
      {
        to: "/app/student",
        label: "Student Dashboard",
        icon: "grid",
        end: true,
      },
      { to: "/app/student/academics", label: "My Academics", icon: "book" },
      {
        to: "/app/student/examinations",
        label: "Examinations",
        icon: "doc",
      },
      { to: "/app/student/quizzes", label: "Quizzes", icon: "clipboard" },
      { to: "/app/student/results", label: "My Results", icon: "cap" },
      {
        to: "/app/student/report-cards",
        label: "Report Cards",
        icon: "clipboard",
      },
      { to: "/app/student/fees", label: "My Fees", icon: "coins" },
      { to: "/app/student/profile", label: "My Profile", icon: "people" },
    ],
  },
];

/** Staff-like permissions that mean the school console belongs in the sidebar. */
const CONSOLE_PERMISSIONS = [
  "academic.read",
  "admissions.read",
  "student.read",
  "enrollment.read",
  "finance.read",
  "exam.read",
  "membership.read",
  "user.read",
  "settings.read",
  "audit.read",
  "calendar.read",
  "branch.read",
];

function SchoolNavIcon({ name }: { name: string }) {
  const paths: Record<string, React.ReactNode> = {
    grid: (
      <>
        <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
      </>
    ),
    building: (
      <>
        <path d="M3 20h18M5 20V9l7-4 7 4v11" />
        <path d="M9.5 20v-5h5v5M9 11h.01M15 11h.01" />
      </>
    ),
    pin: (
      <>
        <path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z" />
        <circle cx="12" cy="10" r="2.5" />
      </>
    ),
    calendar: (
      <>
        <rect x="3.5" y="5" width="17" height="15" rx="2" />
        <path d="M8 3v4M16 3v4M3.5 10h17" />
      </>
    ),
    layers: (
      <>
        <path d="M12 4 3 8.5 12 13l9-4.5L12 4z" />
        <path d="m3 12.5 9 4.5 9-4.5" />
      </>
    ),
    book: (
      <>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" />
        <path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5" />
      </>
    ),
    people: (
      <>
        <circle cx="9" cy="8.5" r="3.2" />
        <path d="M3.5 20c.7-3.2 3-5 5.5-5s4.8 1.8 5.5 5" />
        <path d="M16 5.5a3 3 0 0 1 0 6M17.5 15.5c2 .5 3.4 2 4 4.5" />
      </>
    ),
    shield: (
      <>
        <path d="M12 3 5 6v5.5c0 4.4 2.9 7.7 7 9.5 4.1-1.8 7-5.1 7-9.5V6z" />
        <path d="m9 12 2 2 4-4" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" />
      </>
    ),
    doc: (
      <>
        <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
        <path d="M14 3v6h6M8 13h8M8 17h5" />
      </>
    ),
    inbox: (
      <>
        <path d="M4 5.5h16v13H4z" />
        <path d="M4 13h4l1.5 2.5h5L16 13h4" />
      </>
    ),
    clipboard: (
      <>
        <rect x="5" y="4" width="14" height="17" rx="2" />
        <path d="M9 4V2.8h6V4M8.5 10h7M8.5 14h7M8.5 18h4" />
      </>
    ),
    cap: (
      <>
        <path d="m3 9 9-4 9 4-9 4-9-4z" />
        <path d="M7 11v5c0 1.7 2.2 3 5 3s5-1.3 5-3v-5M21 9v6" />
      </>
    ),
    coins: (
      <>
        <ellipse cx="9" cy="6.5" rx="5.5" ry="2.5" />
        <path d="M3.5 6.5v5c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5v-5" />
        <path d="M3.5 11.5v5c0 1.4 2.5 2.5 5.5 2.5h1" />
        <ellipse cx="16" cy="14" rx="4.5" ry="2" />
        <path d="M11.5 14v3.5c0 1.1 2 2 4.5 2s4.5-.9 4.5-2V14" />
      </>
    ),
  };

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] ?? paths.grid}
    </svg>
  );
}

export default function AppShell() {
  const {
    data,
    workspaces,
    active,
    access,
    hasSelection,
    selectionValid,
    isLoading,
  } = useWorkspace();
  const navigate = useNavigate();
  const location = useLocation();
  const { signOut } = useAuth();
  const recordLogout = useMutation(api.account.recordLogout);
  // Platform staff also use this console; the link below is shown only when a
  // platform-scoped membership exists (the server re-checks every request).
  const platformAccess = useQuery(api.platform.myPlatformAccess);
  const canOpenPlatform = platformAccess?.hasPlatformAccess ?? false;
  // School identity for the active workspace: same public logo route the
  // sign-in screen uses. Staff who can read the school resolve it for the
  // selected school; portal-only roles (librarian, driver) resolve it from
  // their own school-scoped memberships.
  const schoolBranding = useQuery(api.branding.mySchoolBranding);
  const brandingByMembership = useQuery(
    api.branding.brandingForMembership,
    access?.context.organization &&
      access.context.school &&
      access.permissions.includes("school.read")
      ? {
          organizationId: access.context.organization.id as Id<"organizations">,
          schoolId: access.context.school.id as Id<"schools">,
        }
      : "skip",
  );

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const accountMenuRef = useRef<HTMLDetailsElement | null>(null);

  useEffect(() => {
    if (data === undefined) return;
    if (workspaces.length === 0) {
      navigate(
        platformAccess?.hasPlatformAccess
          ? "/app/platform/overview"
          : "/app/select-school",
        { replace: true },
      );
      return;
    }
    if (!hasSelection) {
      const basePath = location.pathname.startsWith("/app")
        ? location.pathname
        : "/app";
      const search = workspaceHref(workspaces[0]).split("?")[1] ?? "";
      navigate(`${basePath}${search ? `?${search}` : ""}`, { replace: true });
      return;
    }
    if (!selectionValid) {
      navigate("/app/access-denied", { replace: true });
      return;
    }
    // The platform workspace is the control plane, not a school workspace.
    if (access?.context.scope === "platform" && canOpenPlatform) {
      navigate("/app/platform/overview", { replace: true });
    }
  }, [
    data,
    workspaces,
    hasSelection,
    selectionValid,
    navigate,
    location.pathname,
    access?.context.scope,
    canOpenPlatform,
  ]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSidebarOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sidebarOpen]);

  // The drawer is a narrow-viewport overlay. Close it when the window grows
  // past the breakpoint, or the desktop shell keeps rendering it open.
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 961px)");
    const closeOnDesktop = () => {
      if (desktop.matches) setSidebarOpen(false);
    };
    closeOnDesktop();
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  // Close the account menu when the route changes.
  useEffect(() => {
    accountMenuRef.current?.removeAttribute("open");
  }, [location.pathname, location.search]);

  // Close the mobile drawer when the route changes. This is derived during
  // render rather than reset inside an effect, per React's guidance.
  const navKey = `${location.pathname}${location.search}`;
  const [lastNavKey, setLastNavKey] = useState<string>(navKey);
  if (lastNavKey !== navKey) {
    setLastNavKey(navKey);
    if (sidebarOpen) setSidebarOpen(false);
  }

  if (isLoading || !active || !access || workspaces.length === 0) {
    return (
      <div className="route-loading" role="status" aria-live="polite">
        <span className="route-loading-mark" aria-hidden="true" />
        <span>Opening your workspace…</span>
      </div>
    );
  }

  const user = data?.user;
  const personName = user?.name || user?.email || "Your account";
  const contextName =
    access.context.school?.name ??
    access.context.organization?.name ??
    "Vidhyanth Platform";
  const schoolLogoUrl =
    brandingByMembership?.logoUrl ??
    (access.context.school
      ? (schoolBranding?.find(
          (row) => row.schoolId === access.context.school?.id,
        )?.logoUrl ?? null)
      : null);
  const scopeLabel = access.context.school
    ? "School workspace"
    : access.context.organization
      ? "Organization"
      : "Platform";

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await recordLogout();
    } catch {
      // A failed audit write must not trap the user in the session.
    }
    await signOut();
    navigate("/login", { replace: true });
  }

  const outletContext: AppOutletContext = {
    workspace: active,
    access,
    buildHref: workspaceHref,
  };

  const granted = new Set<string>(access.permissions);
  // A guardian or student never sees the administration console, even though
  // their roles carry school.read for the workspace itself.
  const isPortalOnly =
    (granted.has("portal.parent.read") || granted.has("portal.student.read")) &&
    !CONSOLE_PERMISSIONS.some((permission) => granted.has(permission));
  const schoolNavGroups =
    access.context.school && !isPortalOnly
      ? SCHOOL_NAV.map((group) => ({
          ...group,
          items: group.items.filter((item) => granted.has(item.permission)),
        })).filter((group) => group.items.length > 0)
      : [];
  const portalNavGroups = access.context.school
    ? PORTAL_NAV.filter((group) => granted.has(group.permission))
    : [];

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    isActive ? "active" : undefined;

  return (
    <div className="app-frame">
      {sidebarOpen ? (
        <button
          type="button"
          className="app-backdrop"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
        />
      ) : null}

      <aside
        className={`app-sidebar${sidebarOpen ? " is-open" : ""}`}
        id="app-sidebar"
        aria-label="Application navigation"
      >
        <div className="app-sidebar-top">
          <Link className="wordmark" to="/" aria-label="Vidhyanth home">
            {schoolLogoUrl ? (
              <img
                className="wordmark-logo"
                src={schoolLogoUrl}
                alt=""
              />
            ) : null}
            <span>
              vidhyanth
              <span className="wordmark-dot" aria-hidden="true">
                .
              </span>
            </span>
          </Link>
          <button
            type="button"
            className="icon-button sidebar-close"
            aria-label="Close navigation"
            onClick={() => setSidebarOpen(false)}
          >
            ×
          </button>
        </div>

        <div className="app-workspace">
          <span className="app-workspace-label">Current workspace</span>
          <span className="app-workspace-name">{contextName}</span>
          <span className="app-workspace-scope">
            {access.context.organization && access.context.school
              ? access.context.organization.name
              : scopeLabel}
          </span>
        </div>

        <nav className="app-nav" aria-label="Workspace">
          {canOpenPlatform ? (
            <>
              <span className="app-nav-label">Platform</span>
              <Link to="/app/platform/overview" className="app-nav-platform">
                <span className="app-nav-icon">
                  <Icon name="organizations" />
                </span>
                Super Admin console
              </Link>
            </>
          ) : null}

          <span className="app-nav-label">Workspace</span>
          <NavLink
            to={{ pathname: "/app", search: location.search }}
            end
            className={navLinkClass}
          >
            <span className="app-nav-icon">
              <Icon name="overview" />
            </span>
            Workspace Overview
          </NavLink>

          {schoolNavGroups.map((group) => (
            <div key={group.label}>
              <span className="app-nav-label">{group.label}</span>
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={{ pathname: item.to, search: location.search }}
                  className={navLinkClass}
                >
                  <span className="app-nav-icon">
                    <SchoolNavIcon name={item.icon} />
                  </span>
                  {item.label}
                </NavLink>
              ))}
            </div>
          ))}

          {portalNavGroups.map((group) => (
            <div key={group.label}>
              <span className="app-nav-label">{group.label}</span>
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={{ pathname: item.to, search: location.search }}
                  end={item.end}
                  className={navLinkClass}
                >
                  <span className="app-nav-icon">
                    <SchoolNavIcon name={item.icon} />
                  </span>
                  {item.label}
                </NavLink>
              ))}
            </div>
          ))}

          {access.context.school ? null : (
            <NavLink
              to="/app/select-school"
              className={navLinkClass}
            >
              <span className="app-nav-icon">
                <Icon name="school" />
              </span>
              Choose a school
            </NavLink>
          )}

          <span className="app-nav-label">Your account</span>
          <NavLink
            to={{ pathname: "/app/account", search: location.search }}
            className={navLinkClass}
          >
            <span className="app-nav-icon">
              <Icon name="account" />
            </span>
            Account &amp; Security
          </NavLink>
          {access.context.organization && granted.has("billing.read") ? (
            <NavLink
              to={{ pathname: "/app/billing", search: location.search }}
              className={navLinkClass}
            >
              <span className="app-nav-icon">
                <SchoolNavIcon name="coins" />
              </span>
              Subscription &amp; Billing
            </NavLink>
          ) : null}
          {access.context.organization && granted.has("billing.manage") ? (
            <NavLink
              to={{
                pathname: "/app/billing/custom-quote",
                search: location.search,
              }}
              className={navLinkClass}
            >
              <span className="app-nav-icon">
                <SchoolNavIcon name="doc" />
              </span>
              Request a custom quote
            </NavLink>
          ) : null}
        </nav>

        <div className="app-sidebar-foot">
          <div className="app-user">
            <span className="app-avatar" aria-hidden="true">
              {initialOf(personName)}
            </span>
            <div className="app-user-copy">
              <div className="app-user-name">{personName}</div>
              <div className="app-user-email">{user?.email || "Signed in"}</div>
            </div>
          </div>
          <button
            type="button"
            className="app-signout"
            onClick={handleSignOut}
            disabled={signingOut}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M14 4.5H6.5v15H14" />
              <path d="M12 12h8.5M17.5 8.5 21 12l-3.5 3.5" />
            </svg>
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </aside>

      <div className="app-main">
        <header className="app-topbar">
          <div className="app-topbar-start">
            <button
              type="button"
              className="icon-button sidebar-toggle"
              aria-label="Open navigation"
              aria-expanded={sidebarOpen}
              aria-controls="app-sidebar"
              onClick={() => setSidebarOpen(true)}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>

            <div className="app-context">
              <span className="app-context-label">{scopeLabel}</span>
              <span className="app-context-name">{contextName}</span>
            </div>
          </div>

          <div className="app-topbar-end">
            <span className="scope-badge">
              {access.roleLabels[0] ?? "Member"}
            </span>

            {workspaces.length > 1 ? (
              <label className="sr-only" htmlFor="workspace-switch">
                Switch workspace
              </label>
            ) : null}
            {workspaces.length > 1 ? (
              <select
                id="workspace-switch"
                className="workspace-select"
                value={active.key}
                onChange={(event) => {
                  const next = workspaces.find(
                    (workspace) => workspace.key === event.target.value,
                  );
                  if (next) {
                    const search = workspaceHref(next).split("?")[1] ?? "";
                    navigate(`${location.pathname}${search ? `?${search}` : ""}`);
                  }
                }}
              >
                {workspaces.map((workspace) => (
                  <option key={workspace.key} value={workspace.key}>
                    {workspace.label}
                  </option>
                ))}
              </select>
            ) : null}

            <details className="account-menu" ref={accountMenuRef}>
              <summary>
                <span className="app-avatar" aria-hidden="true">
                  {initialOf(personName)}
                </span>
                <span>{personName.split(" ")[0]}</span>
              </summary>
              <div className="account-menu-panel">
                <div className="account-menu-meta">
                  <strong>{personName}</strong>
                  <span>{user?.email}</span>
                </div>
                <Link
                  to={{ pathname: "/app/account", search: location.search }}
                >
                  Account &amp; Security
                </Link>
                <Link to="/app/select-school">Switch school</Link>
                <button type="button" onClick={handleSignOut}>
                  Sign out
                </button>
              </div>
            </details>
          </div>
        </header>

        <main className="app-content">
          <Outlet context={outletContext} />
        </main>
      </div>
    </div>
  );
}
