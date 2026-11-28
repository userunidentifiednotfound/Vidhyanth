import { AuthShell } from "@/components/AuthShell";
import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { errorCodeOf, errorMessageOf } from "@/lib/errors";
import { useMutation, useQuery } from "convex/react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";

function workspaceHref(result: {
  organizationId: string;
  schoolId: string | null;
}): string {
  const params = new URLSearchParams({ org: result.organizationId });
  if (result.schoolId) params.set("school", result.schoolId);
  return `/app?${params.toString()}`;
}

/**
 * Guardian and students accept their account link here. The invitation token
 * is single-use, time-limited, and bound to the email address it was issued
 * to; the server re-checks every condition on acceptance.
 */
export default function AcceptPortalLink() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const preview = useQuery(
    api.portals.previewLinkInvitation,
    token ? { token } : "skip",
  );
  const acceptLink = useMutation(api.portals.acceptLinkInvitation);
  const { isLoading, isAuthenticated, user, signIn } = useAuth();

  const [mode, setMode] = useState<"signup" | "signin">("signup");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [pendingAccept, setPendingAccept] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated || !pendingAccept || !token) return;
    let cancelled = false;
    acceptLink({ token })
      .then((result) => {
        if (!cancelled) navigate(workspaceHref(result), { replace: true });
      })
      .catch((acceptError) => {
        if (cancelled) return;
        setError(
          errorMessageOf(
            acceptError,
            "The link could not be accepted. Ask your school administrator for a new invitation.",
          ),
        );
        setPendingAccept(false);
        setAccepting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, pendingAccept, token, acceptLink, navigate]);

  async function handleAccept() {
    if (accepting) return;
    setError(null);
    setAccepting(true);
    try {
      const result = await acceptLink({ token });
      navigate(workspaceHref(result), { replace: true });
    } catch (acceptError) {
      setError(
        errorMessageOf(
          acceptError,
          "The link could not be accepted. Ask your school administrator for a new invitation.",
        ),
      );
      setAccepting(false);
    }
  }

  async function handleSignUp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError(null);

    const trimmedName = name.trim();
    const normalizedEmail = email.trim().toLowerCase();
    if (trimmedName.length < 2) {
      setError("Enter your full name.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizedEmail)) {
      setError("Enter a valid email address.");
      return;
    }
    if (
      password.length < 10 ||
      !/[a-zA-Z]/.test(password) ||
      !/[0-9]/.test(password)
    ) {
      setError("Use at least 10 characters, including a letter and a number.");
      return;
    }

    setSubmitting(true);
    try {
      await signIn("password", {
        flow: "signUp",
        name: trimmedName,
        email: normalizedEmail,
        password,
      });
      setPendingAccept(true);
      setAccepting(true);
    } catch (signUpError) {
      const code = errorCodeOf(signUpError);
      setError(
        code === "CONFLICT"
          ? "An account already exists for this email. Sign in instead, then return to this link."
          : errorMessageOf(
              signUpError,
              "Your account could not be created. Please try again.",
            ),
      );
      setSubmitting(false);
    }
  }

  async function handleSignIn(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await signIn("password", {
        email: email.trim().toLowerCase(),
        password,
      });
      setPendingAccept(true);
      setAccepting(true);
    } catch (signInError) {
      setError(
        errorMessageOf(signInError, "Sign-in failed. Check your details."),
      );
      setSubmitting(false);
    }
  }

  if (!token) {
    return (
      <AuthShell>
        <div className="auth-card">
          <p className="auth-eyebrow">Account link</p>
          <h1 className="auth-heading">This link is incomplete.</h1>
          <p className="auth-sub">
            Open the link from your school's invitation email exactly as it was
            sent.
          </p>
          <div className="auth-alt-actions">
            <Link className="btn btn--primary" to="/login">
              Go to sign in
            </Link>
          </div>
        </div>
      </AuthShell>
    );
  }

  if (preview === undefined || isLoading) {
    return (
      <AuthShell>
        <div className="auth-card">
          <p className="auth-eyebrow">Account link</p>
          <h1 className="auth-heading">Checking your invitation…</h1>
          <p className="auth-sub">
            Portal invitations expire after seven days and work once.
          </p>
        </div>
      </AuthShell>
    );
  }

  if (!preview.valid) {
    return (
      <AuthShell>
        <div className="auth-card">
          <p className="auth-eyebrow">Account link</p>
          <h1 className="auth-heading">This invitation is no longer valid.</h1>
          <p className="auth-sub">
            It may have expired, already been used, or been revoked. Ask your
            school administrator to send a new one.
          </p>
          <div className="auth-alt-actions">
            <Link className="btn btn--primary" to="/login">
              Go to sign in
            </Link>
          </div>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <div className="auth-card">
        <p className="auth-eyebrow">Account link</p>
        <h1 className="auth-heading">Join {preview.schoolName}.</h1>
        <p className="auth-sub">
          A school administrator linked this address to a student record as{" "}
          <strong>{preview.kindLabel}</strong>.
        </p>

        <dl className="auth-invite-summary">
          <div>
            <dt>School</dt>
            <dd>{preview.schoolName}</dd>
          </div>
          <div>
            <dt>Access</dt>
            <dd>{preview.kindLabel}</dd>
          </div>
          <div>
            <dt>Invitation sent to</dt>
            <dd>{preview.emailMasked}</dd>
          </div>
        </dl>

        {error ? (
          <div className="auth-error" role="alert" style={{ marginTop: "1rem" }}>
            {error}
          </div>
        ) : null}

        {isAuthenticated ? (
          <>
            <div className="auth-notice" style={{ marginTop: "1.1rem" }}>
              Signed in as{" "}
              <strong>{user?.name || user?.email || "your account"}</strong>
              {user?.email ? ` (${user.email})` : ""}. Links can only be accepted
              by the email address they were issued to.
            </div>
            <div className="auth-form">
              <button
                className="btn btn--primary btn--block"
                type="button"
                onClick={handleAccept}
                disabled={accepting}
                aria-busy={accepting}
              >
                <span className="btn-label">
                  {accepting ? "Linking…" : "Accept and open my workspace"}
                </span>
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="auth-tabs" style={{ marginTop: "1.1rem" }}>
              <button
                type="button"
                className={`auth-tab${mode === "signup" ? " is-active" : ""}`}
                onClick={() => setMode("signup")}
              >
                Create account
              </button>
              <button
                type="button"
                className={`auth-tab${mode === "signin" ? " is-active" : ""}`}
                onClick={() => setMode("signin")}
              >
                Sign in
              </button>
            </div>
            <form
              className="auth-form"
              onSubmit={mode === "signup" ? handleSignUp : handleSignIn}
            >
              {mode === "signup" ? (
                <div className="field">
                  <label htmlFor="portal-name">Full name</label>
                  <input
                    id="portal-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    autoComplete="name"
                  />
                </div>
              ) : null}
              <div className="field">
                <label htmlFor="portal-email">Email</label>
                <input
                  id="portal-email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="email"
                  placeholder={preview.emailMasked}
                />
              </div>
              <div className="field">
                <label htmlFor="portal-password">Password</label>
                <input
                  id="portal-password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete={
                    mode === "signup" ? "new-password" : "current-password"
                  }
                />
              </div>
              <button
                className="btn btn--primary btn--block"
                type="submit"
                disabled={submitting}
                aria-busy={submitting}
              >
                <span className="btn-label">
                  {submitting
                    ? "Working…"
                    : mode === "signup"
                      ? "Create account and link"
                      : "Sign in and link"}
                </span>
              </button>
            </form>
            <p className="auth-footnote">
              Use the exact email address the invitation was sent to — this
              link only works for that address.
            </p>
          </>
        )}
      </div>
    </AuthShell>
  );
}
