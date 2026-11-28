import { Link } from "react-router";

export default function NotFound() {
  return (
    <div className="center-page">
      <div className="auth-card">
        <p className="auth-eyebrow">404</p>
        <h1 className="auth-heading">This page doesn’t exist.</h1>
        <p className="auth-sub">
          The link may be old or mistyped. The public website, sign-in and your
          workspaces are still where you left them.
        </p>
        <div className="auth-alt-actions">
          <Link className="btn btn--primary" to="/">
            Back to the website
          </Link>
          <Link className="btn btn--secondary" to="/login">
            Sign in
          </Link>
        </div>
      </div>
    </div>
  );
}
