import type { ReactNode } from "react";
import { Link } from "react-router";

/**
 * Shared shell for login, recovery and invitation pages. Keeps the Phase 1
 * wordmark, porcelain ground and orange accent without turning auth into a
 * separate visual product.
 */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page">
      <aside className="auth-brand">
        <div className="auth-brand-top">
          <Link className="wordmark" to="/" aria-label="Vidhyanth home">
            vidhyanth
            <span className="wordmark-dot" aria-hidden="true">
              .
            </span>
          </Link>
          <span className="scope-badge">School workspace</span>
        </div>

        <div className="auth-brand-copy">
          <p className="auth-eyebrow">The school management platform</p>
          <h1>A calmer way to run your school.</h1>
          <p>
            Admissions, academics, attendance, fees, and communication —
            connected in one place, with access that follows each person’s role.
          </p>
          <ul className="auth-brand-list">
            <li>One workspace per school, with clear boundaries.</li>
            <li>Role-based access for staff, families, and students.</li>
            <li>Every sensitive action recorded in the audit trail.</li>
          </ul>
        </div>

        <p className="auth-brand-foot">
          © {new Date().getFullYear()} Vidhyanth.{" "}
          <Link className="auth-link" to="/">
            Back to the website
          </Link>
        </p>
      </aside>

      <main className="auth-main">{children}</main>
    </div>
  );
}
