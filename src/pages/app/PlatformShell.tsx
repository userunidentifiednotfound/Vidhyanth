import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router";

function Icon({ name }: { name: string }) {
  const icons: Record<string, React.ReactNode> = {
    overview: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
        <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
        <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
        <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
      </svg>
    ),
    organizations: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 20h18M5 20V9l7-4 7 4v11" />
        <path d="M9.5 20v-5h5v5M9 11h.01M15 11h.01" />
      </svg>
    ),
    schools: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 20h18M5 20V9l7-4 7 4v11" />
      </svg>
    ),
    users: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="8.5" r="3.4" />
        <path d="M5 20c.7-3.5 3.4-5.4 7-5.4s6.3 1.9 7 5.4" />
      </svg>
    ),
    leads: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
    subscriptions: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="2" y="4" width="20" height="16" rx="2" />
        <path d="M12 8v8M8 12h8" />
      </svg>
    ),
    support: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 8v4M12 16h.01" />
      </svg>
    ),
    health: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
      </svg>
    ),
    audit: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="16" y1="13" x2="8" y2="13" />
        <line x1="16" y1="17" x2="8" y2="17" />
      </svg>
    ),
    settings: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    ),
    roles: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
    print: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M6 9V3h12v6" />
        <rect x="3" y="9" width="18" height="8" rx="2" />
        <path d="M6 17h12v4H6z" />
      </svg>
    ),
  };
  return icons[name] ?? null;
}

function initialOf(value: string): string {
  return value.trim().charAt(0).toUpperCase() || "V";
}

interface NavItem {
  to: string;
  label: string;
  icon: string;
  permission: string;
}

const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Overview",
    items: [
      {
        to: "/app/platform/overview",
        label: "Platform Dashboard",
        icon: "overview",
        permission: "organization.read",
      },
    ],
  },
  {
    label: "Organizations",
    items: [
      {
        to: "/app/platform/organizations",
        label: "Organization Directory",
        icon: "organizations",
        permission: "organization.read",
      },
      {
        to: "/app/platform/schools",
        label: "School Directory",
        icon: "schools",
        permission: "school.read",
      },
    ],
  },
  {
    label: "People",
    items: [
      {
        to: "/app/platform/users",
        label: "User Directory",
        icon: "users",
        permission: "user.read",
      },
      {
        to: "/app/platform/memberships",
        label: "Memberships",
        icon: "roles",
        permission: "membership.read",
      },
      {
        to: "/app/platform/roles",
        label: "Platform Roles",
        icon: "roles",
        permission: "membership.read",
      },
    ],
  },
  {
    label: "Monetization",
    items: [
      {
        to: "/app/platform/subscriptions",
        label: "Plans, Subscriptions and Invoices",
        icon: "subscriptions",
        permission: "billing.read",
      },
      {
        to: "/app/platform/quotations",
        label: "Custom Quotations",
        icon: "subscriptions",
        permission: "platform.quotation.manage",
      },
      {
        to: "/app/platform/settings/payment-gateway",
        label: "Payment Gateway",
        icon: "settings",
        permission: "platform.gateway.manage",
      },
    ],
  },
  {
    label: "Governance",
    items: [
      {
        to: "/app/platform/audit-logs",
        label: "Audit Logs",
        icon: "audit",
        permission: "audit.read",
      },
    ],
  },
  {
    label: "Operations",
    items: [
      {
        to: "/app/platform/leads",
        label: "Leads and Demos",
        icon: "leads",
        permission: "organization.read",
      },
      {
        to: "/app/platform/support",
        label: "Support Center",
        icon: "support",
        permission: "organization.read",
      },
      {
        to: "/app/platform/print-requests",
        label: "ID card printing",
        icon: "print",
        permission: "platform.print.manage",
      },
      {
        to: "/app/platform/health",
        label: "Platform Health",
        icon: "health",
        permission: "organization.read",
      },
      {
        to: "/app/platform/settings",
        label: "Platform Settings",
        icon: "settings",
        permission: "organization.update",
      },
    ],
  },
];

export default function PlatformShell() {
  const { signOut } = useAuth();
  const access = useQuery(api.platform.myPlatformAccess);
  const pending = useQuery(api.platform.pendingActions);

  const granted = new Set<string>(access?.permissions ?? []);
  const visibleGroups = access?.hasPlatformAccess
    ? NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) => granted.has(item.permission)),
      })).filter((group) => group.items.length > 0)
    : [];
  const displayName =
    access?.user.name || access?.user.email || "Platform staff";
  const displayRole = access?.roleLabels?.[0] ?? "No platform role";
  const recordLogout = useMutation(api.account.recordLogout);
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const accountMenuRef = useRef<HTMLDetailsElement | null>(null);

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

  useEffect(() => {
    accountMenuRef.current?.removeAttribute("open");
  }, [location.pathname, location.search]);

  // The interface hides pages the person cannot use; the server still checks
  // every request, so this is a convenience layer, not the authorization.
  useEffect(() => {
    if (access && !access.hasPlatformAccess) {
      navigate("/app/access-denied", { replace: true });
    }
  }, [access, navigate]);

  const navKey = `${location.pathname}${location.search}`;
  const [lastNavKey, setLastNavKey] = useState<string>(navKey);
  if (lastNavKey !== navKey) {
    setLastNavKey(navKey);
    if (sidebarOpen) setSidebarOpen(false);
  }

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

  if (access === undefined) {
    return (
      <div className="route-loading" role="status" aria-live="polite">
        <span className="route-loading-mark" aria-hidden="true" />
        <span>Checking platform access…</span>
      </div>
    );
  }

  const pageTitle =
    NAV_GROUPS.flatMap((group) => group.items).find(
      (item) => item.to === location.pathname,
    )?.label ??
    NAV_GROUPS.flatMap((group) => group.items).find((item) =>
      location.pathname.startsWith(`${item.to}/`),
    )?.label ??
    "Platform";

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
        aria-label="Platform navigation"
      >
        <div className="app-sidebar-top">
          <Link className="wordmark" to="/" aria-label="Vidhyanth home">
            vidhyanth
            <span className="wordmark-dot" aria-hidden="true">.</span>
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
          <span className="app-workspace-label">Platform</span>
          <span className="app-workspace-name">Super Admin Console</span>
          <span className="app-workspace-scope">Control plane</span>
        </div>

        <nav className="app-nav" aria-label="Platform">
          {visibleGroups.map((group) => (
            <div key={group.label}>
              <span className="app-nav-label">{group.label}</span>
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) => isActive ? "active" : undefined}
                >
                  <span className="app-nav-icon">
                    <Icon name={item.icon} />
                  </span>
                  {item.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="app-sidebar-foot">
          <div className="app-user">
            <span className="app-avatar" aria-hidden="true">
              {initialOf(displayName)}
            </span>
            <div className="app-user-copy">
              <div className="app-user-name">{displayName}</div>
              <div className="app-user-email">{displayRole}</div>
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
              <span className="app-context-label">Platform</span>
              <span className="app-context-name">{pageTitle}</span>
            </div>
          </div>

          <div className="app-topbar-end">
            {pending && pending.total > 0 ? (
              <Link
                to="/app/platform/leads"
                className="scope-badge"
                style={{ textDecoration: "none" }}
                aria-label={`${pending.total} items need attention`}
              >
                {pending.total} pending
              </Link>
            ) : null}
            <span className="scope-badge">{displayRole}</span>

            <details className="account-menu" ref={accountMenuRef}>
              <summary>
                <span className="app-avatar" aria-hidden="true">
                  {initialOf(displayName)}
                </span>
                <span>{displayName}</span>
              </summary>
              <div className="account-menu-panel">
                <div className="account-menu-meta">
                  <strong>{displayName}</strong>
                  <span>{access?.user.email ?? displayRole}</span>
                </div>
                <button type="button" onClick={handleSignOut}>
                  Sign out
                </button>
              </div>
            </details>
          </div>
        </header>

        <main className="app-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
