import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { fieldErrorsOf } from "@/lib/errors";
import { Fragment, useState } from "react";
import { toast } from "sonner";
import {
  ConfirmButton,
  errorText,
  FieldError,
  formatDateTime,
  PageLoading,
  PermissionNotice,
  StatusPill,
  useSchoolContext,
} from "./shared";

type StaffData = FunctionReturnType<typeof api.school.staff>;
type MemberRow = StaffData["members"][number];
type RoleOption = StaffData["schoolRoles"][number];

interface InviteResult {
  emailed: boolean;
  acceptPath: string;
}

export default function Staff() {
  const { organizationId, schoolId, schoolName, access, can } =
    useSchoolContext();
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("all");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [inviteResult, setInviteResult] = useState<InviteResult | null>(null);

  const data = useQuery(
    api.school.staff,
    organizationId && schoolId
      ? {
          organizationId,
          schoolId,
          search: term.trim() || undefined,
          status,
        }
      : "skip",
  );

  if (!can("membership.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">People and access</p>
            <h1 className="page-title">School staff.</h1>
          </div>
        </header>
        <PermissionNotice action="view staff memberships" />
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading school staff…" />;
  }

  const pending = data.invitations.filter(
    (invitation) => invitation.status === "pending" && !invitation.expired,
  );

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">People and access</p>
          <h1 className="page-title">The people who run {schoolName}.</h1>
          <p className="page-lead">
            Invite colleagues into this school with scoped roles. Access is
            checked on the server for every request, and role grants can never
            exceed your own authority.
          </p>
        </div>
        {data.canInvite && data.schoolRoles.length > 0 ? (
          <div className="page-head-actions">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setInviteOpen((current) => !current)}
              aria-expanded={inviteOpen}
            >
              {inviteOpen ? "Close form" : "Invite staff"}
            </button>
          </div>
        ) : null}
      </header>

      <div className="metric-grid metric-grid--compact">
        <div className="metric-card">
          <span className="metric-label">Active members</span>
          <span className="metric-value">
            {
              data.members.filter(
                (member) => member.membershipStatus === "active",
              ).length
            }
          </span>
          <span className="metric-note">in this school</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Pending invitations</span>
          <span className="metric-value">{pending.length}</span>
          <span className="metric-note">awaiting acceptance</span>
        </div>
        <div className="metric-card">
          <span className="metric-label">Suspended</span>
          <span className="metric-value">
            {
              data.members.filter(
                (member) => member.membershipStatus === "suspended",
              ).length
            }
          </span>
          <span className="metric-note">access removed</span>
        </div>
      </div>

      {inviteOpen && data.canInvite ? (
        <InviteForm
          organizationId={organizationId!}
          schoolId={schoolId!}
          roles={data.schoolRoles}
          invitedByName={access.user.name}
          onResult={(result) => setInviteResult(result)}
          onDone={() => setInviteOpen(false)}
        />
      ) : null}

      {inviteResult ? (
        <div className="notice notice--accent" role="status">
          <strong>
            {inviteResult.emailed
              ? "Invitation email sent."
              : "Invitation created, but email delivery is not configured."}
          </strong>{" "}
          {inviteResult.emailed
            ? "You can also share the single-use acceptance link."
            : "Share this single-use acceptance link directly with the intended person. It contains a secret token; it is not stored anywhere in the app."}
          <div className="invite-link">
            <input
              readOnly
              value={`${window.location.origin}${inviteResult.acceptPath}`}
              aria-label="Invitation acceptance link"
              onFocus={(event) => event.currentTarget.select()}
            />
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    `${window.location.origin}${inviteResult.acceptPath}`,
                  );
                  toast.success("Acceptance link copied.");
                } catch {
                  toast.error("Copy is unavailable in this browser.");
                }
              }}
            >
              Copy
            </button>
            <button
              type="button"
              className="table-action"
              onClick={() => setInviteResult(null)}
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      <div className="table-tools">
        <input
          type="search"
          className="table-search"
          placeholder="Search staff names, emails or roles…"
          aria-label="Search staff"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
        />
        <select
          className="table-filter"
          aria-label="Filter by membership status"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="all">All memberships</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="revoked">Revoked</option>
        </select>
        <span className="muted-small">{data.members.length} shown</span>
      </div>

      {data.members.length === 0 ? (
        <div className="empty-state">
          <h2>No staff match these filters</h2>
          <p>
            {term || status !== "all"
              ? "Clear the search or choose another status."
              : "Invite your first colleague once the school profile and academic structure are set up."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table staff-table">
            <caption className="sr-only">School staff memberships</caption>
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Roles</th>
                <th scope="col">Scope</th>
                <th scope="col">Status</th>
                {data.canAssignRoles || data.canSuspend ? (
                  <th scope="col">Actions</th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {data.members.map((member) => (
                <Fragment key={member.membershipId}>
                  <tr>
                    <td>
                      <div className="cell-name">
                        {member.name}
                        {member.isSelf ? (
                          <span className="muted-small"> · you</span>
                        ) : null}
                      </div>
                      <div className="cell-sub">
                        {member.email}
                        {member.accountStatus !== "active"
                          ? ` · account ${member.accountStatus}`
                          : ""}
                      </div>
                    </td>
                    <td>
                      <div className="chip-row">
                        {member.roleLabels.length === 0 ? (
                          <span className="cell-sub">No role</span>
                        ) : (
                          member.roleLabels.map((label) => (
                            <span className="chip" key={label}>
                              {label}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="cell-sub">
                      {member.schoolId
                        ? member.branchName
                          ? `Branch · ${member.branchName}`
                          : "This school"
                        : "Organization-wide"}
                    </td>
                    <td>
                      <StatusPill status={member.membershipStatus} />
                    </td>
                    {data.canAssignRoles || data.canSuspend ? (
                      <td>
                        <span className="actions-row">
                          {data.canAssignRoles && member.canManage ? (
                            <button
                              type="button"
                              className="table-action"
                              onClick={() =>
                                setEditingMemberId((current) =>
                                  current === member.membershipId
                                    ? null
                                    : member.membershipId,
                                )
                              }
                              aria-expanded={
                                editingMemberId === member.membershipId
                              }
                            >
                              {editingMemberId === member.membershipId
                                ? "Close roles"
                                : "Manage roles"}
                            </button>
                          ) : null}
                          {data.canSuspend && member.canManage ? (
                            <MemberStatusAction
                              organizationId={organizationId!}
                              schoolId={schoolId!}
                              member={member}
                            />
                          ) : null}
                          {!data.canAssignRoles &&
                          !(data.canSuspend && member.canManage) ? (
                            <span className="cell-sub">—</span>
                          ) : null}
                        </span>
                      </td>
                    ) : null}
                  </tr>
                  {editingMemberId === member.membershipId ? (
                    <tr>
                      <td colSpan={5}>
                        <RoleEditor
                          organizationId={organizationId!}
                          schoolId={schoolId!}
                          member={member}
                          options={
                            member.scope === "organization"
                              ? data.organizationRoles
                              : data.schoolRoles
                          }
                          onDone={() => setEditingMemberId(null)}
                        />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data.canInvite ? (
        <section className="panel" aria-labelledby="invitations-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="invitations-title">
                Invitations
              </h2>
              <p className="panel-sub">
                Single-use links expire seven days after they are created.
                Resending creates a fresh link and revokes the previous one.
              </p>
            </div>
          </div>

          {data.invitations.length === 0 ? (
            <div className="empty-table">
              <p>No invitations have been issued for this school.</p>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Email</th>
                    <th scope="col">Roles</th>
                    <th scope="col">Expires</th>
                    <th scope="col">Status</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {data.invitations.map((invitation) => (
                    <InvitationRow
                      key={invitation.id}
                      organizationId={organizationId!}
                      schoolId={schoolId!}
                      invitation={invitation}
                      canManage={data.canInvite}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      <div className="notice" style={{ marginTop: "1.5rem" }}>
        <strong>No email integration is configured in this environment.</strong>{" "}
        Invitations still work: the acceptance link is shown once so you can
        share it securely. When a mail provider is connected, delivery is
        attempted automatically and the link remains available as a fallback.
      </div>

      <p className="muted-small">
        Parent and student accounts are created through the future admissions
        and portal flows. They are not staff invitations.
      </p>
    </>
  );
}

function MemberStatusAction({
  member,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  member: MemberRow;
}) {
  const setMembershipStatus = useMutation(api.members.setMembershipStatus);
  const [busy, setBusy] = useState(false);
  const next = member.membershipStatus === "active" ? "suspended" : "active";

  return (
    <ConfirmButton
      label={member.membershipStatus === "active" ? "Suspend" : "Reactivate"}
      confirmLabel={member.membershipStatus === "active" ? "Confirm" : "Confirm"}
      busy={busy}
      onConfirm={async () => {
        setBusy(true);
        try {
          await setMembershipStatus({
            membershipId: member.membershipId,
            status: next,
          });
          toast.success(
            next === "suspended" ? "Membership suspended." : "Membership reactivated.",
          );
        } catch (error) {
          toast.error(errorText(error, "The membership was not changed."));
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

function InviteForm({
  organizationId,
  schoolId,
  roles,
  invitedByName,
  onResult,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  roles: RoleOption[];
  invitedByName: string;
  onResult: (result: InviteResult) => void;
  onDone: () => void;
}) {
  const createInvitation = useAction(api.invitationActions.createInvitation);
  const [email, setEmail] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const clientErrors: Record<string, string> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      clientErrors.email = "Enter a valid email address.";
    }
    if (selected.length === 0) {
      clientErrors.roles = "Choose at least one role.";
    }
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      setFormError("Please review the highlighted fields.");
      return;
    }

    setSending(true);
    setErrors({});
    setFormError(null);
    try {
      const result = await createInvitation({
        organizationId,
        schoolId,
        email: email.trim(),
        roleKeys: selected,
        invitedByName: invitedByName || undefined,
      });
      onResult({ emailed: result.emailed, acceptPath: result.acceptPath });
      toast.success(
        result.emailed
          ? "Invitation sent."
          : "Invitation created. Share the acceptance link.",
      );
      setEmail("");
      setSelected([]);
      onDone();
    } catch (error) {
      setErrors(fieldErrorsOf(error));
      setFormError(errorText(error, "The invitation could not be created."));
    } finally {
      setSending(false);
    }
  }

  return (
    <form className="panel stack-form" onSubmit={handleSubmit} noValidate>
      <div className="panel-head">
        <div>
          <h2 className="panel-title">Invite a staff member</h2>
          <p className="panel-sub">
            The invitee must accept with the same email address. Only roles below
            your own authority are listed.
          </p>
        </div>
      </div>

      {formError ? (
        <div className="notice notice--error" role="alert">
          {formError}
        </div>
      ) : null}

      <div className="form-grid">
        <div className="field field--full">
          <label htmlFor="staff-invite-email">
            Email address <span className="required">*</span>
          </label>
          <input
            id="staff-invite-email"
            type="email"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value);
              setErrors((current) => ({ ...current, email: "" }));
            }}
            placeholder="colleague@school.edu"
            aria-invalid={Boolean(errors.email)}
            autoComplete="email"
          />
          <FieldError message={errors.email} />
        </div>
      </div>

      <fieldset className="form-section">
        <legend>
          Roles <span className="required">*</span>
        </legend>
        <div className="chip-row">
          {roles.map((role) => {
            const checked = selected.includes(role.key);
            return (
              <label
                key={role.key}
                className={`chip${checked ? " chip--accent" : ""}`}
                style={{ cursor: "pointer" }}
                title={role.description}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setSelected((current) =>
                      checked
                        ? current.filter((key) => key !== role.key)
                        : [...current, role.key],
                    )
                  }
                  style={{ marginRight: "0.35rem" }}
                />
                {role.name}
              </label>
            );
          })}
        </div>
        <FieldError message={errors.roles} />
        <p className="field-hint">
          School roles only. Platform administrator roles cannot be granted from
          a school.
        </p>
      </fieldset>

      <div className="form-actions">
        <button
          type="submit"
          className="btn btn--primary btn--sm"
          disabled={sending}
          aria-busy={sending}
        >
          {sending ? "Creating invitation" : "Create invitation"}
        </button>
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={onDone}
          disabled={sending}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function RoleEditor({
  member,
  options,
  onDone,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  member: MemberRow;
  options: RoleOption[];
  onDone: () => void;
}) {
  const assignRoles = useMutation(api.members.assignRoles);
  const grantable = new Set(options.map((option) => option.key));
  const [selected, setSelected] = useState<string[]>(
    member.roleKeys.filter((key) => grantable.has(key)),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (options.length === 0) {
    return (
      <div className="notice">
        No role in this scope can be granted by your account. You cannot assign
        roles at or above your own authority.
      </div>
    );
  }

  return (
    <div className="role-editor">
      <p className="muted-small">
        Assigning roles replaces this membership's current grants. Only roles
        below your authority are shown.
      </p>
      {error ? (
        <div className="notice notice--error" role="alert">
          {error}
        </div>
      ) : null}
      <div className="chip-row">
        {options.map((option) => {
          const checked = selected.includes(option.key);
          return (
            <label
              key={option.key}
              className={`chip${checked ? " chip--accent" : ""}`}
              style={{ cursor: "pointer" }}
              title={option.description}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() =>
                  setSelected((current) =>
                    checked
                      ? current.filter((key) => key !== option.key)
                      : [...current, option.key],
                  )
                }
                style={{ marginRight: "0.35rem" }}
              />
              {option.name}
            </label>
          );
        })}
      </div>
      <div className="actions-row" style={{ marginTop: "0.75rem" }}>
        <button
          type="button"
          className="btn btn--primary btn--sm"
          disabled={saving || selected.length === 0}
          onClick={async () => {
            setSaving(true);
            setError(null);
            try {
              await assignRoles({
                membershipId: member.membershipId,
                roleKeys: selected,
              });
              toast.success("Roles updated.");
              onDone();
            } catch (caught) {
              setError(errorText(caught, "The roles were not updated."));
            } finally {
              setSaving(false);
            }
          }}
        >
          {saving ? "Saving" : "Save roles"}
        </button>
        <button
          type="button"
          className="table-action"
          onClick={onDone}
          disabled={saving}
        >
          Cancel
        </button>
        <span className="muted-small">
          Unchecked roles are removed when you save.
        </span>
      </div>
    </div>
  );
}

function InvitationRow({
  organizationId,
  schoolId,
  invitation,
  canManage,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  invitation: StaffData["invitations"][number];
  canManage: boolean;
}) {
  const revokeInvitation = useMutation(api.invitations.revokeInvitation);
  const createInvitation = useAction(api.invitationActions.createInvitation);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<InviteResult | null>(null);

  const active = invitation.status === "pending" && !invitation.expired;

  async function resend() {
    setBusy(true);
    try {
      const next = await createInvitation({
        organizationId,
        schoolId,
        email: invitation.email,
        roleKeys: invitation.roleKeys,
      });
      setResult({ emailed: next.emailed, acceptPath: next.acceptPath });
      toast.success(
        next.emailed
          ? "Invitation resent."
          : "New invitation created. Share the link.",
      );
    } catch (error) {
      toast.error(
        errorText(error, "The invitation could not be resent."),
      );
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    setBusy(true);
    try {
      await revokeInvitation({ invitationId: invitation.id });
      toast.success("Invitation revoked.");
    } catch (error) {
      toast.error(errorText(error, "The invitation could not be revoked."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <tr>
        <td className="cell-name">{invitation.email}</td>
        <td>
          <div className="chip-row">
            {invitation.roleLabels.map((label) => (
              <span className="chip" key={label}>
                {label}
              </span>
            ))}
          </div>
        </td>
        <td className="cell-sub">
          {invitation.expired
            ? "Expired"
            : formatDateTime(invitation.expiresAt)}
        </td>
        <td>
          <StatusPill
            status={
              invitation.expired ? "expired" : invitation.status
            }
          />
        </td>
        <td>
          {canManage ? (
            <span className="actions-row">
              {active ? (
                <button
                  type="button"
                  className="table-action"
                  onClick={revoke}
                  disabled={busy}
                >
                  Revoke
                </button>
              ) : null}
              {invitation.status !== "accepted" ? (
                <button
                  type="button"
                  className="table-action"
                  onClick={resend}
                  disabled={busy}
                >
                  {busy ? "Working…" : "Resend"}
                </button>
              ) : (
                <span className="cell-sub">Accepted</span>
              )}
            </span>
          ) : (
            <span className="cell-sub">—</span>
          )}
        </td>
      </tr>
      {result ? (
        <tr>
          <td colSpan={5}>
            <div className="invite-link">
              <input
                readOnly
                value={`${window.location.origin}${result.acceptPath}`}
                aria-label="New invitation acceptance link"
                onFocus={(event) => event.currentTarget.select()}
              />
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      `${window.location.origin}${result.acceptPath}`,
                    );
                    toast.success("Acceptance link copied.");
                  } catch {
                    toast.error("Copy is unavailable in this browser.");
                  }
                }}
              >
                Copy
              </button>
              <button
                type="button"
                className="table-action"
                onClick={() => setResult(null)}
              >
                Dismiss
              </button>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
