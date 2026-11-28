import { AuthShell } from "@/components/AuthShell";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { errorCodeOf, errorMessageOf, safeReturnTo } from "@/lib/errors";
import { useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

export default function Login() {
  const { isLoading, isAuthenticated, signIn } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const returnTo = safeReturnTo(searchParams.get("returnTo"));
  // A school slug in the URL brands the sign-in screen. Only public,
  // presentational data is read; authorization still happens after sign-in.
  const schoolSlug = (searchParams.get("school") ?? "").trim().toLowerCase();
  const branding = useQuery(
    api.branding.publicBrandingBySlug,
    schoolSlug ? { slug: schoolSlug } : "skip",
  );

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      navigate(returnTo, { replace: true });
    }
  }, [isLoading, isAuthenticated, navigate, returnTo]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    try {
      await signIn("password", {
        email: email.trim(),
        password,
        flow: "signIn",
      });
      navigate(returnTo, { replace: true });
    } catch (signInError) {
      const code = errorCodeOf(signInError);
      setError(
        code === "RATE_LIMITED"
          ? "Too many sign-in attempts. Please wait 15 minutes and try again."
          : code === "ACCOUNT_INACTIVE"
            ? "This account is not active. Contact your school administrator."
            : "Email or password is incorrect.",
      );
      setSubmitting(false);
    }
  }

  return (
    <AuthShell>
      <div className="auth-card">
        {branding ? (
          <div className="auth-brand" style={{ marginBottom: "1rem" }}>
            {branding.logoUrl ? (
              <img
                src={branding.logoUrl}
                alt={`${branding.displayName} logo`}
                style={{ maxHeight: "56px", maxWidth: "160px", objectFit: "contain" }}
              />
            ) : (
              <div
                aria-hidden="true"
                style={{
                  width: "48px",
                  height: "48px",
                  borderRadius: "12px",
                  background: branding.primaryColor,
                  color: "#fff",
                  display: "grid",
                  placeItems: "center",
                  fontWeight: 700,
                }}
              >
                {branding.displayName.slice(0, 1).toUpperCase()}
              </div>
            )}
            {branding.contactPhone || branding.contactEmail ? (
              <p className="auth-sub" style={{ marginTop: "0.5rem" }}>
                {[branding.contactPhone, branding.contactEmail]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : null}
          </div>
        ) : null}
        <p className="auth-eyebrow">Welcome back</p>
        <h1 className="auth-heading">
          {branding
            ? `Sign in to ${branding.displayName}.`
            : "Sign in to Vidhyanth."}
        </h1>
        <p className="auth-sub">
          {branding?.welcomeMessage ||
            "Continue to your school workspace. Access is limited to the schools you belong to."}
        </p>

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          {error ? (
            <div className="auth-error" role="alert">
              {errorMessageOf(error, error)}
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="login-email">Email</label>
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              placeholder="you@school.edu"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              aria-invalid={error ? true : undefined}
            />
          </div>

          <div className="field">
            <label htmlFor="login-password">Password</label>
            <div className="password-wrap">
              <input
                id="login-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                placeholder="Your password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                aria-invalid={error ? true : undefined}
              />
              <button
                type="button"
                className="password-toggle"
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((visible) => !visible)}
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>
          </div>

          <div className="auth-meta-row">
            <Link className="auth-link" to="/forgot-password">
              Forgot your password?
            </Link>
          </div>

          <button
            className="btn btn--primary btn--block"
            type="submit"
            disabled={submitting || isLoading}
            aria-busy={submitting}
          >
            <span className="btn-label">
              {submitting ? "Signing in" : "Sign in"}
            </span>
            <span className="btn-arrow" aria-hidden="true">
              ↗
            </span>
          </button>
        </form>

        <div className="auth-divider">First time here?</div>

        <div className="auth-alt-actions">
          <p className="auth-footnote">
            School accounts are created through an invitation from your school
            administrator. Use the link in your invitation email to set up your
            account.
          </p>
          <Link className="btn btn--secondary" to="/">
            Back to the Vidhyanth website
          </Link>
        </div>

        <p className="auth-notice">
          Sessions expire automatically. Password attempts are rate limited, and
          every sign-in is recorded in the security audit trail.
        </p>
      </div>
    </AuthShell>
  );
}
