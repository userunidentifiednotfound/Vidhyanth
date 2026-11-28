import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useAction, useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { looksLikeConvexId } from "@/lib/ids";

export default function OrganizationDetail() {
  const { organizationId } = useParams<{ organizationId: string }>();
  const id = looksLikeConvexId(organizationId)
    ? (organizationId as Id<"organizations">)
    : null;

  const data = useQuery(
    api.platform.organization,
    id ? { organizationId: id } : "skip",
  );
  const updateStatus = useMutation(api.platform.updateOrganizationStatus);
  const updateOrganization = useMutation(api.platform.updateOrganization);

  const [reason, setReason] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const inviteFirstOwner = useAction(
    api.invitationActions.createFirstOwnerInvitation,
  );
  const [ownerEmail, setOwnerEmail] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteLink, setInviteLink] = useState<string | null>(null);

  if (!id) {
    return (
      <div className="empty-state">
        <h2>Organization not found</h2>
        <Link to="/app/platform/organizations" className="btn btn--secondary">
          Back to organizations
        </Link>
      </div>
    );
  }

  if (data === undefined) {
    return (
      <div className="page-loading">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading organization…</p>
      </div>
    );
  }

  const { organization, schools, members, subscription, pendingInvitations, audit } =
    data;

  async function handleStatus(next: "active" | "suspended" | "archived") {
    if (!id) return;
    if (next !== "active" && reason.trim().length < 3) {
      toast.error("Add a short reason for this change.");
      return;
    }
    setBusy(true);
    try {
      await updateStatus({
        organizationId: id,
        status: next,
        reason: next === "active" ? undefined : reason.trim(),
      });
      toast.success(`Organization marked ${next}`);
      setReason("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleRename() {
    if (!id) return;
    setBusy(true);
    try {
      await updateOrganization({ organizationId: id, name });
      toast.success("Organization renamed");
      setName("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Rename failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Organization</p>
          <h1 className="page-title">{organization.name}</h1>
          <p className="page-lead">
            <code>{organization.slug}</code> · created{" "}
            {new Date(organization.createdAt).toLocaleDateString()} ·{" "}
            <span className={`status-pill ${organization.status}`}>
              {organization.status}
            </span>
          </p>
        </div>
        <div className="page-head-actions">
          <Link
            to="/app/platform/organizations"
            className="btn btn--secondary btn--sm"
          >
            Back to organizations
          </Link>
        </div>
      </header>

      <div className="stack">
        <section className="panel" aria-labelledby="lifecycle-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="lifecycle-title">
                Lifecycle controls
              </h2>
              <p className="panel-sub">
                Suspending blocks entry to every workspace in this organization.
                Records, memberships and historical data are preserved.
              </p>
            </div>
          </div>

          <div className="field">
            <label htmlFor="status-reason">
              Reason for suspension or archive
            </label>
            <input
              id="status-reason"
              className="input"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="e.g. Non-payment, requested by the customer…"
            />
          </div>

          <div className="form-actions" style={{ justifyContent: "flex-start" }}>
            {organization.status !== "active" ? (
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={busy}
                onClick={() => handleStatus("active")}
              >
                Reactivate
              </button>
            ) : null}
            {organization.status === "active" ? (
              <button
                type="button"
                className="btn btn--danger-outline btn--sm"
                disabled={busy}
                onClick={() => handleStatus("suspended")}
              >
                Suspend
              </button>
            ) : null}
            {organization.status !== "archived" ? (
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

        <section className="panel" aria-labelledby="profile-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="profile-title">
                Profile
              </h2>
              <p className="panel-sub">
                Renaming does not change the organization slug or any URLs.
              </p>
            </div>
          </div>
          <div className="form-row">
            <div className="field">
              <label htmlFor="org-name">Display name</label>
              <input
                id="org-name"
                className="input"
                value={name || organization.name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="org-slug">Slug</label>
              <input id="org-slug" className="input" value={organization.slug} readOnly />
            </div>
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={busy || !name.trim()}
              onClick={handleRename}
            >
              Save name
            </button>
          </div>
        </section>

        <section className="panel" aria-labelledby="schools-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="schools-title">
                Schools ({schools.length})
              </h2>
              <p className="panel-sub">
                Each school belongs to this organization and cannot exist
                independently.
              </p>
            </div>
          </div>

          {schools.length === 0 ? (
            <p className="muted-small">No schools yet.</p>
          ) : (
            <div className="schools-list">
              {schools.map((school) => (
                <div key={school.id} className="school-card">
                  <div className="school-head">
                    <div>
                      <div className="school-name">{school.name}</div>
                      <div className="school-meta">
                        <code>{school.slug}</code> ·{" "}
                        {school.branches.length} branch
                        {school.branches.length === 1 ? "" : "es"}
                      </div>
                    </div>
                    <span className={`status-pill ${school.status}`}>
                      {school.status}
                    </span>
                  </div>
                  {school.branches.length > 0 ? (
                    <div className="branches-list">
                      {school.branches.map((branch) => (
                        <div key={branch.id} className="branch-item">
                          <span>{branch.name}</span>
                          <span className="branch-code">{branch.code}</span>
                          <span className={`status-pill ${branch.status}`}>
                            {branch.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="panel" aria-labelledby="members-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="members-title">
                Members ({members.length})
              </h2>
              <p className="panel-sub">
                Organization and school memberships. Platform staff do not appear
                here unless they hold a membership in this tenant.
              </p>
            </div>
          </div>

          {members.length === 0 ? (
            <div className="empty-state">
              <h2>No members yet</h2>
              <p>
                This tenant has no member, so nobody inside it can send
                invitations. Issue the single first-owner invitation from here;
                it stops working as soon as an owner accepts.
              </p>
              <form
                className="form-row"
                style={{
                  marginTop: "1rem",
                  display: "flex",
                  gap: "0.5rem",
                  flexWrap: "wrap",
                }}
                onSubmit={async (event) => {
                  event.preventDefault();
                  if (!id || !ownerEmail.trim()) return;
                  setInviteBusy(true);
                  try {
                    const result = await inviteFirstOwner({
                      organizationId: id,
                      email: ownerEmail.trim(),
                    });
                    setInviteLink(result.acceptPath);
                    setOwnerEmail("");
                    toast.success(
                      result.emailed
                        ? "Invitation emailed."
                        : "No mail provider is configured — share the link manually.",
                    );
                  } catch (error) {
                    toast.error(
                      error instanceof Error
                        ? error.message
                        : "Invitation could not be created",
                    );
                  } finally {
                    setInviteBusy(false);
                  }
                }}
              >
                <label className="sr-only" htmlFor="first-owner-email">
                  Owner email address
                </label>
                <input
                  id="first-owner-email"
                  type="email"
                  className="table-search"
                  placeholder="owner@example.com"
                  value={ownerEmail}
                  onChange={(event) => setOwnerEmail(event.target.value)}
                  required
                  style={{ maxWidth: "22rem", flex: "1 1 16rem" }}
                />
                <button
                  type="submit"
                  className="btn btn--primary btn--sm"
                  disabled={inviteBusy}
                >
                  {inviteBusy ? "Sending…" : "Invite first owner"}
                </button>
              </form>
              {inviteLink ? (
                <p className="muted-small" style={{ marginTop: "0.75rem" }}>
                  Accept link: <code>{inviteLink}</code> — expires in 7 days and
                  is single use. Share it over a secure channel when no mail
                  provider is configured.
                </p>
              ) : null}
            </div>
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
                  <div className="role-chips">
                    {member.roleLabels.map((label) => (
                      <span key={label} className="chip">
                        {label}
                      </span>
                    ))}
                    <span className={`status-pill ${member.status}`}>
                      {member.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {pendingInvitations.length > 0 ? (
            <div className="audit-list" style={{ marginTop: "1rem" }}>
              {pendingInvitations.map((invitation) => (
                <div key={invitation.id} className="audit-entry">
                  <div className="audit-time">
                    Expires {new Date(invitation.expiresAt).toLocaleDateString()}
                  </div>
                  <div className="audit-body">
                    <div className="audit-action">{invitation.email}</div>
                    <div className="audit-meta">
                      Pending {invitation.scope} invitation
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </section>

        <section className="panel" aria-labelledby="billing-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="billing-title">
                Platform subscription
              </h2>
              <p className="panel-sub">
                SaaS billing for this tenant. School fee collection is a separate
                domain and is not shown here.
              </p>
            </div>
          </div>

          {subscription ? (
            <dl className="meta-grid">
              <div className="meta-item">
                <dt>Plan</dt>
                <dd>{subscription.plan}</dd>
              </div>
              <div className="meta-item">
                <dt>Status</dt>
                <dd>{subscription.status}</dd>
              </div>
              <div className="meta-item">
                <dt>Interval</dt>
                <dd>{subscription.billingInterval}</dd>
              </div>
              <div className="meta-item">
                <dt>Renewal</dt>
                <dd>
                  {subscription.renewalDate
                    ? new Date(subscription.renewalDate).toLocaleDateString()
                    : "—"}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="muted-small">
              No platform subscription record exists for this organization yet.
              Billing is configured in a later phase.
            </p>
          )}
        </section>

        <section className="panel" aria-labelledby="audit-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="audit-title">
                Recent activity
              </h2>
              <p className="panel-sub">Audit events for this tenant.</p>
            </div>
            <Link to="/app/platform/audit-logs" className="panel-link">
              Open audit log
            </Link>
          </div>

          {audit.length === 0 ? (
            <p className="muted-small">No audit events recorded yet.</p>
          ) : (
            <div className="audit-list">
              {audit.map((event) => (
                <div key={event.id} className="audit-entry">
                  <div className="audit-time">
                    {new Date(event.createdAt).toLocaleString()}
                  </div>
                  <div className="audit-body">
                    <div className="audit-action">{event.action}</div>
                    <div className="audit-meta">{event.resourceType}</div>
                  </div>
                  <span className={`status-pill ${event.outcome}`}>
                    {event.outcome}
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
