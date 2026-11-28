import type { AppOutletContext } from "@/hooks/use-workspace";
import { Id } from "@/convex/_generated/dataModel";
import { useEffect, useState } from "react";
import { Link, Outlet, useLocation, useOutletContext } from "react-router";

export function useSchoolContext() {
  const { access } = useOutletContext<AppOutletContext>();
  const location = useLocation();

  const organizationId = (access.context.organization?.id ??
    null) as Id<"organizations"> | null;
  const schoolId = (access.context.school?.id ?? null) as Id<"schools"> | null;
  const permissions = new Set<string>(access.permissions);
  const can = (permission: string) => permissions.has(permission);

  return {
    access,
    organizationId,
    schoolId,
    schoolName: access.context.school?.name ?? "",
    organizationName: access.context.organization?.name ?? "",
    can,
    search: location.search,
    /**
     * Keeps the workspace (org/school) in the URL. Paths may carry their own
     * query string, so the workspace parameters must be merged with `&`; naive
     * concatenation produced a second `?` and dropped the workspace entirely.
     */
    href: (path: string) => {
      if (!location.search) return path;
      const workspace = location.search.replace(/^\?/, "");
      return `${path}${path.includes("?") ? "&" : "?"}${workspace}`;
    },
  };
}

/**
 * Nested layout for `/app/school/*`. The school context comes from
 * `resolveWorkspace`, which revalidates the URL against active memberships on
 * every navigation. The backend repeats the check for every request.
 */
export function SchoolLayout() {
  const app = useOutletContext<AppOutletContext>();

  if (!app.access.context.organization || !app.access.context.school) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">School administration</p>
            <h1 className="page-title">Choose a school first.</h1>
            <p className="page-lead">
              School configuration belongs to one school at a time. Open a
              school from your authorized workspaces to continue.
            </p>
          </div>
        </header>
        <div className="empty-state">
          <h2>No school selected</h2>
          <p>
            You are in an organization-wide workspace. Pick a school from the
            workspace switcher or the workspace list.
          </p>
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

export function PermissionNotice({ action }: { action: string }) {
  return (
    <div className="notice" role="status">
      <strong>You have read-only access here.</strong> Your roles do not include
      permission to {action}. The server enforces this on every request.
    </div>
  );
}

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p className="field-error" role="alert">
      {message}
    </p>
  );
}

export function PageLoading({ label }: { label: string }) {
  return (
    <div className="page-loading" role="status" aria-live="polite">
      <div className="loading-spinner" aria-hidden="true" />
      <p>{label}</p>
    </div>
  );
}

export function StatusPill({ status }: { status: string }) {
  return (
    <span className={`status-pill ${status}`}>
      {status.replace(/_/g, " ")}
    </span>
  );
}

export function ConfirmButton({
  label,
  confirmLabel,
  description,
  onConfirm,
  busy,
  variant = "table",
}: {
  label: string;
  confirmLabel: string;
  description?: string;
  onConfirm: () => void | Promise<void>;
  busy?: boolean;
  variant?: "table" | "button";
}) {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <button
        type="button"
        className={variant === "button" ? "btn btn--danger-outline btn--sm" : "table-action"}
        disabled={busy}
        onClick={() => setConfirming(true)}
      >
        {label}
      </button>
    );
  }

  return (
    <span className="confirm-inline">
      {description ? (
        <span className="confirm-copy">{description}</span>
      ) : null}
      <button
        type="button"
        className={variant === "button" ? "btn btn--danger-outline btn--sm" : "table-action"}
        disabled={busy}
        onClick={async () => {
          await onConfirm();
          setConfirming(false);
        }}
      >
        {busy ? "Working…" : confirmLabel}
      </button>
      <button
        type="button"
        className="table-action"
        disabled={busy}
        onClick={() => setConfirming(false)}
      >
        Cancel
      </button>
    </span>
  );
}

/** Warns before leaving the page with unsaved edits. */
export function useUnsavedWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
}

export function formatDay(value: number | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatDayRange(
  start: number | null | undefined,
  end: number | null | undefined,
): string {
  if (!start) return "—";
  if (!end || end === start) return formatDay(start);
  return `${formatDay(start)} – ${formatDay(end)}`;
}

export function formatDateTime(value: number | null | undefined): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function toDateInput(value: number | null | undefined): string {
  if (!value) return "";
  return new Date(value).toISOString().slice(0, 10);
}

export function fromDateInput(value: string): number | null {
  if (!value) return null;
  const parts = value.split("-").map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) {
    return null;
  }
  const [year, month, day] = parts;
  return Date.UTC(year, month - 1, day);
}

export function errorText(error: unknown, fallback: string): string {
  const data = (error as { data?: { message?: string } })?.data;
  if (data && typeof data.message === "string") return data.message;
  return fallback;
}

/** Turns a ms timestamp into a compact "12 Mar" label for calendar rows. */
export function dayParts(value: number): { day: string; month: string } {
  const date = new Date(value);
  return {
    day: date.toLocaleDateString("en-IN", { day: "2-digit", timeZone: "UTC" }),
    month: date
      .toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" })
      .toUpperCase(),
  };
}
