import { useAuth } from "@/hooks/use-auth";
import { Link, useNavigate } from "react-router";

export default function AccessDenied() {
  const { signOut } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="center-page">
      <div className="auth-card">
        <p className="auth-eyebrow">Access denied</p>
        <h1 className="auth-heading">You don’t have access to that workspace.</h1>
        <p className="auth-sub">
          The address may point to a school you don’t belong to, a membership
          that has been suspended, or a workspace that no longer exists. For
          privacy, we don’t confirm which.
        </p>
        <div className="auth-alt-actions">
          <Link className="btn btn--primary" to="/app/select-school">
            Back to your workspaces
          </Link>
          <Link className="btn btn--secondary" to="/">
            Back to the website
          </Link>
          <button
            type="button"
            className="btn btn--text"
            onClick={async () => {
              await signOut();
              navigate("/login", { replace: true });
            }}
          >
            Sign out
          </button>
        </div>
        <p className="auth-notice">
          If you believe this is a mistake, ask your school administrator to
          check your membership and roles.
        </p>
      </div>
    </div>
  );
}
