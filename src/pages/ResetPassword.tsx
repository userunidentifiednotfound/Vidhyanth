import { AuthShell } from "@/components/AuthShell";
import { api } from "@/convex/_generated/api";
import { useAction, useQuery } from "convex/react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";

function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < 10) return "Use at least 10 characters.";
  if (password.length > 200) return "Use 200 characters or fewer.";
  if (!/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
    return "Include at least one letter and one number.";
  }
  if (password !== confirm) return "Both passwords must match.";
  return null;
}

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const tokenState = useQuery(
    api.account.validateResetToken,
    token ? { token } : "skip",
  );
  const resetPassword = useAction(api.account.resetPassword);

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const problem = passwordProblem(password, confirm);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await resetPassword({ token, password });
      setDone(true);
    } catch (resetError) {
      setError(
        resetError instanceof Error
          ? resetError.message
          : "This reset link could not be used. Request a new link.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (!token) {
    return (
      <AuthShell>
        <div className="auth-card">
          <p className="auth-eyebrow">Account recovery</p>
          <h1 className="auth-heading">This link is incomplete.</h1>
          <p className="auth-sub">
            Open the reset link from your email exactly as it was sent, or
            request a new one.
          </p>
          <div className="auth-alt-actions">
            <Link className="btn btn--primary" to="/forgot-password">
              Request a new link
            </Link>
            <Link className="btn btn--secondary" to="/login">
              Back to sign in
            </Link>
          </div>
        </div>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell>
        <div className="auth-card">
          <p className="auth-eyebrow">Password updated</p>
          <h1 className="auth-heading">Your password has changed.</h1>
          <p className="auth-sub">
            For your security, every other session on this account has been
            signed out. Sign in again with your new password.
          </p>
          <div className="auth-alt-actions">
            <Link className="btn btn--primary" to="/login">
              Sign in
            </Link>
          </div>
          <p className="auth-notice">
            If you did not make this change, contact your school administrator
            immediately — the reset is recorded in the audit trail.
          </p>
        </div>
      </AuthShell>
    );
  }

  if (tokenState === undefined) {
    return (
      <AuthShell>
        <div className="auth-card">
          <p className="auth-eyebrow">Account recovery</p>
          <h1 className="auth-heading">Checking your link…</h1>
          <p className="auth-sub">
            This will only take a moment. Links expire after 30 minutes.
          </p>
        </div>
      </AuthShell>
    );
  }

  if (!tokenState.valid) {
    return (
      <AuthShell>
        <div className="auth-card">
          <p className="auth-eyebrow">Account recovery</p>
          <h1 className="auth-heading">This reset link has expired.</h1>
          <p className="auth-sub">
            Reset links can only be used once. Request a new one and open it
            within 30 minutes.
          </p>
          <div className="auth-alt-actions">
            <Link className="btn btn--primary" to="/forgot-password">
              Request a new link
            </Link>
            <Link className="btn btn--secondary" to="/login">
              Back to sign in
            </Link>
          </div>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <div className="auth-card">
        <p className="auth-eyebrow">Account recovery</p>
        <h1 className="auth-heading">Choose a new password.</h1>
        <p className="auth-sub">
          This link is single-use. Changing your password signs out every other
          session on your account.
        </p>

        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          {error ? (
            <div className="auth-error" role="alert">
              {error}
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="new-password">New password</label>
            <div className="password-wrap">
              <input
                id="new-password"
                name="new-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="At least 10 characters"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={10}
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
            <p className="field-hint">
              At least 10 characters, including a letter and a number.
            </p>
          </div>

          <div className="field">
            <label htmlFor="confirm-password">Confirm new password</label>
            <input
              id="confirm-password"
              name="confirm-password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              placeholder="Repeat your new password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              required
              minLength={10}
            />
          </div>

          <button
            className="btn btn--primary btn--block"
            type="submit"
            disabled={submitting}
            aria-busy={submitting}
          >
            <span className="btn-label">
              {submitting ? "Updating password" : "Update password"}
            </span>
            <span className="btn-arrow" aria-hidden="true">
              &#8599;
            </span>
          </button>
        </form>

        <div className="auth-alt-actions">
          <Link className="btn btn--secondary" to="/login">
            Back to sign in
          </Link>
        </div>
      </div>
    </AuthShell>
  );
}
