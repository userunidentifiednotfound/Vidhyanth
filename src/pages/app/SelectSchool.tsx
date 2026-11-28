import { api } from "@/convex/_generated/api";
import { useAuth } from "@/hooks/use-auth";
import { workspaceHref } from "@/hooks/use-workspace";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";

export default function SelectSchool() {
  const workspaces = useQuery(api.tenancy.myWorkspaces);
  const createOrganization = useMutation(api.organizations.createOrganization);
  const recordLogout = useMutation(api.account.recordLogout);
  const { signOut } = useAuth();
  const navigate = useNavigate();

  const [showCreate, setShowCreate] = useState(false);
  const [organizationName, setOrganizationName] = useState("");
  const [schoolName, setSchoolName] = useState("");
  const [branchName, setBranchName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignOut() {
    try {
      await recordLogout();
    } catch {
      // Continue signing out even if the audit write fails.
    }
    await signOut();
    navigate("/login", { replace: true });
  }

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    setError(null);

    if (organizationName.trim().length < 2) {
      setError("Enter an organization name.");
      return;
    }
    if (schoolName.trim().length < 2) {
      setError("Enter a school name.");
      return;
    }

    setCreating(true);
    try {
      const result = await createOrganization({
        organizationName: organizationName.trim(),
        schoolName: schoolName.trim(),
        branchName: branchName.trim() || undefined,
      });
      navigate(`/app?org=${result.organizationId}&school=${result.schoolId}`, {
        replace: true,
      });
    } catch (createError) {
      const data = (createError as { data?: { message?: string } })?.data;
      setError(
        data?.message ||
          "The workspace could not be created. Please try again.",
      );
      setCreating(false);
    }
  }

  return (
    <div className="legal-page">
      <header className="legal-header">
        <div className="container">
          <Link className="wordmark" to="/" aria-label="Vidhyanth home">
            vidhyanth
            <span className="wordmark-dot" aria-hidden="true">
              .
            </span>
          </Link>
          <div className="auth-meta-row">
            <span className="auth-footnote">
              {workspaces?.user.email
                ? `Signed in as ${workspaces.user.email}`
                : "Signed in"}
            </span>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={handleSignOut}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main
        className="container"
        style={{ maxWidth: "58rem", paddingBlock: "clamp(2rem, 6vw, 4rem)" }}
      >
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Workspace selection</p>
            <h1 className="page-title">Where are you working today?</h1>
            <p className="page-lead">
              You can only enter schools and organizations where you hold an
              active membership. Choosing a workspace revalidates your access on
              the server.
            </p>
          </div>
        </header>

        {workspaces === undefined ? (
          <div className="notice">Loading your memberships…</div>
        ) : workspaces.workspaces.length === 0 ? (
          <section className="empty-state">
            <h2>No school membership yet</h2>
            <p>
              Your account is active, but it is not attached to a school. If your
              school invited you, open the invitation link from your email. If
              you are setting Vidhyanth up, you can create the first workspace
              below.
            </p>
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => setShowCreate(true)}
              >
                Create a workspace
              </button>
              <Link className="btn btn--secondary btn--sm" to="/">
                Back to the website
              </Link>
            </div>
          </section>
        ) : (
          <section aria-labelledby="workspace-list-title">
            <h2 className="panel-title" id="workspace-list-title">
              Your workspaces
            </h2>
            <div className="workspace-grid">
              {workspaces.workspaces.map((workspace) => (
                <Link
                  className="workspace-card"
                  key={workspace.key}
                  to={workspaceHref(workspace)}
                >
                  <strong>{workspace.label}</strong>
                  <span>
                    {workspace.organizationName ?? "Vidhyanth Platform"}
                    {workspace.schoolName ? ` · ${workspace.schoolName}` : ""}
                  </span>
                  <small>{workspace.roleLabels.join(" · ")}</small>
                </Link>
              ))}
            </div>
            <div className="actions-row">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => setShowCreate((open) => !open)}
              >
                {showCreate ? "Hide workspace form" : "Create another workspace"}
              </button>
              <Link className="btn btn--text btn--sm" to="/">
                Back to the website
              </Link>
            </div>
          </section>
        )}

        {(showCreate || (workspaces && workspaces.workspaces.length === 0)) ? (
          <section
            className="panel"
            style={{ marginTop: "1.75rem" }}
            aria-labelledby="create-title"
          >
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="create-title">
                  Create a school workspace
                </h2>
                <p className="panel-sub">
                  You become School Owner of the workspace you create. This does
                  not grant access to any other school, and it is not platform
                  access. Creation is rate limited per account.
                </p>
              </div>
            </div>

            <form className="stack-form" onSubmit={handleCreate} noValidate>
              {error ? (
                <div className="notice notice--error" role="alert">
                  {error}
                </div>
              ) : null}

              <div className="form-row">
                <div className="field">
                  <label htmlFor="create-org">Organization name</label>
                  <input
                    id="create-org"
                    name="organizationName"
                    type="text"
                    autoComplete="organization"
                    placeholder="e.g. Riverside Education Trust"
                    value={organizationName}
                    onChange={(event) => setOrganizationName(event.target.value)}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="create-school">School name</label>
                  <input
                    id="create-school"
                    name="schoolName"
                    type="text"
                    placeholder="e.g. Riverside Public School"
                    value={schoolName}
                    onChange={(event) => setSchoolName(event.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="create-branch">
                  First branch <span className="optional">(optional)</span>
                </label>
                <input
                  id="create-branch"
                  name="branchName"
                  type="text"
                  placeholder="e.g. Main Campus"
                  value={branchName}
                  onChange={(event) => setBranchName(event.target.value)}
                />
                <p className="field-hint">
                  Branches can also be added later. Names and slugs must be
                  unique where required.
                </p>
              </div>

              <div className="form-actions">
                <button
                  className="btn btn--primary btn--sm"
                  type="submit"
                  disabled={creating}
                  aria-busy={creating}
                >
                  <span className="btn-label">
                    {creating ? "Creating workspace" : "Create workspace"}
                  </span>
                  <span className="btn-arrow" aria-hidden="true">
                    ↗
                  </span>
                </button>
              </div>
            </form>

            <p className="auth-notice">
              Prefer an invitation? Ask your school administrator to invite your
              email from the school's Staff screen. Invitations are single
              use and expire after seven days.
            </p>
          </section>
        ) : null}
      </main>
    </div>
  );
}
