import { useAuth } from "@/hooks/use-auth";
import React, { type ReactNode } from "react";
import { Link, useNavigate } from "react-router";

function SessionRecovery() {
  const { signOut } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="center-page">
      <div className="auth-card">
        <p className="auth-eyebrow">Session unavailable</p>
        <h1 className="auth-heading">We couldn’t open this workspace.</h1>
        <p className="auth-sub">
          Your session may have expired, or your account or membership may no
          longer be active. Signing in again refreshes the session. If access is
          still blocked, ask your school administrator to check your membership.
        </p>
        <div className="auth-alt-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={async () => {
              try {
                await signOut();
              } catch {
                // The session may already be invalid; continue to the form.
              }
              navigate("/login", { replace: true });
            }}
          >
            Sign out and try again
          </button>
          <Link className="btn btn--secondary" to="/">
            Back to the website
          </Link>
        </div>
        <p className="auth-notice">
          No workspace data is shown when authorization cannot be confirmed.
        </p>
      </div>
    </div>
  );
}

interface State {
  hasError: boolean;
  message: string;
}

/**
 * Catches server errors thrown while loading a protected screen (for example
 * an account suspended after sign-in). It never retries with stale data.
 */
export class AppErrorBoundary extends React.Component<
  { children: ReactNode },
  State
> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error) {
    console.error("[App] Protected route error:", error.message);
  }

  render() {
    if (this.state.hasError) return <SessionRecovery />;
    return this.props.children;
  }
}
