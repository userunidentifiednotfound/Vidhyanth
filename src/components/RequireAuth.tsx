import { useAuth } from "@/hooks/use-auth";
import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";

/**
 * Client-side route guard. It is a usability layer only — every Convex query
 * and mutation independently verifies the session, account status, membership
 * and permission. Unauthenticated visitors are sent to /login with the route
 * they asked for, and return there after signing in.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="route-loading" role="status" aria-live="polite">
        <span className="route-loading-mark" aria-hidden="true" />
        <span>Checking your session…</span>
      </div>
    );
  }

  if (!isAuthenticated) {
    const returnTo = `${location.pathname}${location.search}`;
    return (
      <Navigate
        to={`/login?returnTo=${encodeURIComponent(returnTo)}`}
        replace
      />
    );
  }

  return <>{children}</>;
}
