import { AuthShell } from "@/components/AuthShell";
import { api } from "@/convex/_generated/api";
import { errorCodeOf, errorMessageOf } from "@/lib/errors";
import { useAction } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";

export default function ForgotPassword() {
  const requestReset = useAction(api.account.requestPasswordReset);
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setError(null);
    setSending(true);
    try {
      await requestReset({ email: email.trim() });
      setSent(true);
    } catch (resetError) {
      setError(
        errorCodeOf(resetError) === "RATE_LIMITED"
          ? "Too many reset requests. Please wait a few minutes and try again."
          : errorMessageOf(
              resetError,
              "The reset request could not be sent. Please try again.",
            ),
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <AuthShell>
      <div className="auth-card">
        <p className="auth-eyebrow">Account recovery</p>
        <h1 className="auth-heading">Reset your password.</h1>
        <p className="auth-sub">
          Enter the email address associated with your Vidhyanth account. If it
          belongs to an active account, we’ll send a single-use reset link.
        </p>

        {sent ? (
          <div className="auth-success" role="status" aria-live="polite">
            <h2>Check your inbox.</h2>
            <p>
              If an active account exists for <strong>{email.trim()}</strong>,
              a reset link is on its way. The link expires in 30 minutes and can
              only be used once.
            </p>
            <p>
              Nothing arriving? Check the address, then ask your school
              administrator to confirm your account is active.
            </p>
            <div className="actions-row">
              <Link className="btn btn--primary btn--sm" to="/login">
                Back to sign in
              </Link>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => {
                  setSent(false);
                  setEmail("");
                }}
              >
                Use a different email
              </button>
            </div>
          </div>
        ) : (
          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            {error ? (
              <div className="auth-error" role="alert">
                {error}
              </div>
            ) : null}

            <div className="field">
              <label htmlFor="reset-email">Email</label>
              <input
                id="reset-email"
                name="email"
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="you@school.edu"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </div>

            <button
              className="btn btn--primary btn--block"
              type="submit"
              disabled={sending}
              aria-busy={sending}
            >
              <span className="btn-label">
                {sending ? "Sending" : "Send reset link"}
              </span>
              <span className="btn-arrow" aria-hidden="true">
                ↗
              </span>
            </button>
          </form>
        )}

        <div className="auth-alt-actions">
          <Link className="btn btn--secondary" to="/login">
            Return to sign in
          </Link>
        </div>

        <p className="auth-notice">
          For privacy, this page gives the same response whether or not an
          account exists. Reset requests are rate limited and recorded in the
          audit trail.
        </p>
      </div>
    </AuthShell>
  );
}
