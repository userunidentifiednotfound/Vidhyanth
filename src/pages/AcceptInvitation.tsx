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

export default function AcceptInvitation() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const preview = useQuery(
    api.invitations.previewInvitation,
    token ? { token } : "skip",
  );
  const acceptInvitation = useMutation(api.invitations.acceptInvitation);
  const { isLoading, isAuthenticated, user, signIn, signOut } = useAuth();

  const [mode, setMode] = useState<"signup" | "signin">("signup");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [pendingAccept, setPendingAccept] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthenticated || !pendingAccept || !token) return;
    let cancelled = false;
    acceptInvitation({ token })
      .then((result) => {
        if (!cancelled) navigate(workspaceHref(result), { replace: true });
      })
      .catch((acceptError) => {
        if (cancelled) return;
        setError(
          errorMessageOf(
            acceptError,
            "The invitation could not be accepted. Ask your administrator for a new one.",
          ),
        );
        setPendingAccept(false);
        setAccepting(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, pendingAccept, token, acceptInvitation, navigate]);

  async function handleAccept() {
    if (accepting) return;
    setError(null);
    setAccepting(true);
    try {
      const result = await acceptInvitation({ token });
      navigate(workspaceHref(result), { replace: true });
    } catch (acceptError) {
      setError(
        errorMessageOf(
          acceptError,
          "The invitation could not be accepted. Ask your administrator for a new one.",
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
    if (password.length < 10 || !/[a-zA-Z]/.test(password) || !/[0-9]/.test(password)) {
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
          ? "An account already exists for this email. Sign in instead, then return to this invitation."
          : errorMessageOf(
              signUpError,
              "Your account could not be created. Please try again.",
            ),
      );
      setSubmitting(false);
    }
  }

  if (!token) {
    return (
      <AuthShell>
        <div className="auth-card">
          <p className="auth-eyebrow">Invitation</p>
          <h1 className="auth-heading">This invitation link is incomplete.</h1>
          <p className="auth-sub">
            Open the link from your invitation email exactly as it was sent. If
            it has expired, ask your school administrator for a new one.
          </p>
          <div className="auth-alt-actions">
            <Link className="btn btn--primary" to="/login">
              Go to sign in
            </Link>
            <Link className="btn btn--secondary" to="/">
              Back to the website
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
          <p className="auth-eyebrow">Invitation</p>
          <h1 className="auth-heading">Checking your invitation…</h1>
          <p className="auth-sub">
            Invitations expire after seven days and can only be accepted once.
          </p>
        </div>
      </AuthShell>
    );
  }

  if (!preview.valid) {
    return (
      <AuthShell>
        <div className="auth-card">
          <p className="auth-eyebrow">Invitation</p>
          <h1 className="auth-heading">This invitation is no longer valid.</h1>
          <p className="auth-sub">
            It may have expired, already been accepted, or been revoked. Ask your
            school administrator to send a new invitation.
          </p>
          <div className="auth-alt-actions">
            <Link className="btn btn--primary" to="/login">
              Go to sign in
            </Link>
            <Link className="btn btn--secondary" to="/">
              Back to the website
            </Link>
          </div>
        </div>
      </AuthShell>
    );
  }

  const place = preview.schoolName
    ? `${preview.schoolName} · ${preview.organizationName}`
    : preview.organizationName;

  return (
    <AuthShell>
      <div className="auth-card">
        <p className="auth-eyebrow">You’re invited</p>
        <h1 className="auth-heading">Join {preview.organizationName}.</h1>
        <p className="auth-sub">
          {preview.schoolName
            ? `You’ve been invited to ${place}.`
            : `You’ve been invited to the ${place} organization workspace.`}
        </p>

        <dl className="auth-invite-summary">
          <div>
            <dt>Workspace</dt>
            <dd>{place}</dd>
          </div>
          <div>
            <dt>Roles</dt>
            <dd>{preview.roleLabels.join(", ")}</dd>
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
              Signed in as <strong>{user?.name || user?.email || "your account"}</strong>
              {user?.email ? ` (${user.email})` : ""}. Invitations can only be
              accepted by the email address they were issued to.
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
                  {accepting ? "Accepting" : "Accept invitation"}
                </span>
                <span className="btn-arrow" aria-hidden="true">
                  ↗
                </span>
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--block"
                onClick={() => {
                  setError(null);
                  void signOut();
                }}
              >
                Not you? Sign out
              </button>
            </div>
          </>
        ) : mode === "signin" ? (
          <>
            <div className="auth-notice" style={{ marginTop: "1.1rem" }}>
              Sign in with the email address this invitation was sent to. You’ll
              come straight back here.
            </div>
            <div className="auth-alt-actions">
              <Link
                className="btn btn--primary"
                to={`/login?returnTo=${encodeURIComponent(
                  `/accept-invitation?token=${token}`,
                )}`}
              >
                Sign in to accept
              </Link>
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => setMode("signup")}
              >
                Create an account instead
              </button>
            </div>
          </>
        ) : (
          <>
            <form className="auth-form" onSubmit={handleSignUp} noValidate>
              <div className="field">
                <label htmlFor="invite-name">Your name</label>
                <input
                  id="invite-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  placeholder="Full name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="invite-email">Email</label>
                <input
                  id="invite-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="The address this invitation was sent to"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
                <p className="field-hint">
                  Use the address from your invitation. A different address
                  cannot accept it.
                </p>
              </div>

              <div className="field">
                <label htmlFor="invite-password">Create a password</label>
                <div className="password-wrap">
                  <input
                    id="invite-password"
                    name="password"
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
                  Include a letter and a number. Passwords are hashed with Scrypt
                  and never stored in plain text.
                </p>
              </div>

              <button
                className="btn btn--primary btn--block"
                type="submit"
                disabled={submitting || accepting}
                aria-busy={submitting || accepting}
              >
                <span className="btn-label">
                  {submitting || accepting
                    ? "Setting up your account"
                    : "Create account and accept"}
                </span>
                <span className="btn-arrow" aria-hidden="true">
                  ↗
                </span>
              </button>
            </form>

            <div className="auth-divider">Already have an account?</div>
            <div className="auth-alt-actions">
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => setMode("signin")}
              >
                Sign in to accept
              </button>
            </div>
          </>
        )}

        <p className="auth-notice">
          Accepting adds a membership in this workspace and grants only the
          roles shown above. Access is checked on the server for every request.
        </p>
      </div>
    </AuthShell>
  );
}
