import { Link, NavLink, Outlet, useOutletContext } from "react-router";
import type { AppOutletContext } from "@/hooks/use-workspace";

/**
 * Gate for the portal workspace routes. Workspaces are selected through the
 * same URL parameters as the school console; without a school selection there
 * is nothing a parent, student or teacher workspace can show.
 */
export function PortalSchoolGate() {
  const app = useOutletContext<AppOutletContext>();

  if (!app.access.context.organization || !app.access.context.school) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Workspace</p>
            <h1 className="page-title">Choose a school first.</h1>
            <p className="page-lead">
              Your portal workspace belongs to one school at a time. Open your
              school from the workspace list to continue.
            </p>
          </div>
        </header>
        <div className="empty-state">
          <h2>No school selected</h2>
          <p>Pick your school from the workspace switcher to continue.</p>
          <div className="actions-row">
            <Link className="btn btn--primary btn--sm" to="/app/select-school">
              View your workspaces
            </Link>
          </div>
        </div>
      </>
    );
  }

  return <Outlet context={app} />;
}

export function PortalHead({
  eyebrow,
  title,
  lead,
}: {
  eyebrow: string;
  title: string;
  lead?: string;
}) {
  return (
    <header className="page-head">
      <div>
        <p className="page-eyebrow">{eyebrow}</p>
        <h1 className="page-title">{title}</h1>
        {lead ? <p className="page-lead">{lead}</p> : null}
      </div>
    </header>
  );
}

export function PortalEmpty({
  title,
  body,
}: {
  title: string;
  body: string;
}) {
  return (
    <div className="empty-state">
      <h2>{title}</h2>
      <p>{body}</p>
    </div>
  );
}

/** Honest state for modules that are not enabled in this deployment. */
export function UnavailableModule({ name }: { name: string }) {
  return (
    <div className="notice" role="status">
      <strong>{name} is not enabled yet.</strong> This school does not run{" "}
      {name.toLowerCase()} in Vidhyanth, so no schedule or attendance data is
      shown here. Nothing on this page is simulated.
    </div>
  );
}

/** Sub-navigation shared by the parent and student child pages. */
export function TabsNav({
  items,
}: {
  items: { to: string; label: string; end?: boolean }[];
}) {
  return (
    <nav className="tab-strip" aria-label="Sections">
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) =>
            isActive ? "tab-btn is-active" : "tab-btn"
          }
        >
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}

/** Basis points (10000 = 100%) to a one-decimal percentage. */
export function formatPercent(basisPoints: number | null | undefined): string {
  if (basisPoints === null || basisPoints === undefined) return "—";
  return `${(basisPoints / 100).toFixed(1)}%`;
}
