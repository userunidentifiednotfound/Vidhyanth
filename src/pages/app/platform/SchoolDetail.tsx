import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { looksLikeConvexId } from "@/lib/ids";

export default function SchoolDetail() {
  const { schoolId } = useParams<{ schoolId: string }>();
  const id = looksLikeConvexId(schoolId) ? (schoolId as Id<"schools">) : null;

  const data = useQuery(api.platform.school, id ? { schoolId: id } : "skip");
  const updateStatus = useMutation(api.platform.updateSchoolStatus);
  const createBranch = useMutation(api.platform.createBranch);

  const [reason, setReason] = useState("");
  const [branchName, setBranchName] = useState("");
  const [branchCode, setBranchCode] = useState("");
  const [busy, setBusy] = useState(false);

  if (!id) {
    return (
      <div className="empty-state">
        <h2>School not found</h2>
        <Link to="/app/platform/schools" className="btn btn--secondary">
          Back to schools
        </Link>
      </div>
    );
  }

  if (data === undefined) {
    return (
      <div className="page-loading">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading school…</p>
      </div>
    );
  }

  const { school, organization, branches, members } = data;

  async function handleStatus(
    next: "active" | "suspended" | "archived",
  ) {
    if (!id) return;
    if (next !== "active" && reason.trim().length < 3) {
      toast.error("Add a short reason for this change.");
      return;
    }
    setBusy(true);
    try {
      await updateStatus({
        schoolId: id,
        status: next,
        reason: next === "active" ? undefined : reason.trim(),
      });
      toast.success(`School marked ${next}`);
      setReason("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddBranch() {
    if (!id) return;
    setBusy(true);
    try {
      await createBranch({
        schoolId: id,
        name: branchName,
        code: branchCode || branchName,
      });
      toast.success("Branch added");
      setBranchName("");
      setBranchCode("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not add branch");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">School</p>
          <h1 className="page-title">{school.name}</h1>
          <p className="page-lead">
            <code>{school.slug}</code> ·{" "}
            {organization ? (
              <Link to={`/app/platform/organizations/${organization.id}`}>
                {organization.name}
              </Link>
            ) : (
              "Unknown organization"
            )}{" "}
            ·{" "}
            <span className={`status-pill ${school.status}`}>
              {school.status}
            </span>
          </p>
        </div>
        <div className="page-head-actions">
          <Link to="/app/platform/schools" className="btn btn--secondary btn--sm">
            Back to schools
          </Link>
        </div>
      </header>

      <div className="stack">
        <section className="panel" aria-labelledby="lifecycle-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="lifecycle-title">
                Lifecycle
              </h2>
              <p className="panel-sub">
                A suspended school cannot be entered by its members. Records are
                preserved and the change is audited.
              </p>
            </div>
          </div>

          <div className="field">
            <label htmlFor="school-reason">Reason (for suspension/archive)</label>
            <input
              id="school-reason"
              className="input"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>

          <div className="form-actions" style={{ justifyContent: "flex-start" }}>
            {school.status !== "active" ? (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={busy}
                onClick={() => handleStatus("active")}
              >
                Activate
              </button>
            ) : (
              <button
                type="button"
                className="btn btn--danger-outline btn--sm"
                disabled={busy}
                onClick={() => handleStatus("suspended")}
              >
                Suspend
              </button>
            )}
            {school.status !== "archived" ? (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={busy}
                onClick={() => handleStatus("archived")}
              >
                Archive
              </button>
            ) : null}
          </div>
        </section>

        <section className="panel" aria-labelledby="branches-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="branches-title">
                Branches ({branches.length})
              </h2>
              <p className="panel-sub">
                Branch codes are unique within this school.
              </p>
            </div>
          </div>

          {branches.length === 0 ? (
            <p className="muted-small">No branches yet.</p>
          ) : (
            <div className="branches-list">
              {branches.map((branch) => (
                <div key={branch.id} className="branch-item">
                  <span>{branch.name}</span>
                  <span className="branch-code">{branch.code}</span>
                  <span className={`status-pill ${branch.status}`}>
                    {branch.status}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="form-row" style={{ marginTop: "1.25rem" }}>
            <div className="field">
              <label htmlFor="branch-name">New branch name</label>
              <input
                id="branch-name"
                className="input"
                value={branchName}
                onChange={(event) => setBranchName(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="branch-code">Branch code</label>
              <input
                id="branch-code"
                className="input"
                value={branchCode}
                onChange={(event) => setBranchCode(event.target.value)}
                placeholder="e.g. north"
              />
            </div>
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={busy || !branchName.trim()}
              onClick={handleAddBranch}
            >
              Add branch
            </button>
          </div>
        </section>

        <section className="panel" aria-labelledby="members-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="members-title">
                School members ({members.length})
              </h2>
              <p className="panel-sub">
                People with a school-scoped membership. Organization-wide
                members are managed on the organization page.
              </p>
            </div>
          </div>

          {members.length === 0 ? (
            <p className="muted-small">No school-scoped memberships yet.</p>
          ) : (
            <div className="members-list">
              {members.map((member) => (
                <div key={member.membershipId} className="member-row">
                  <div className="member-avatar" aria-hidden="true">
                    {member.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="member-info">
                    <div className="member-name">{member.name}</div>
                    <div className="member-email">{member.email}</div>
                  </div>
                  <span className={`status-pill ${member.status}`}>
                    {member.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
