import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";

export default function Roles() {
  const data = useQuery(api.platform.platformStaff);
  const accounts = useQuery(api.platform.platformUsers, {
    page: 1,
    limit: 100,
  });
  const setRoles = useMutation(api.platform.setPlatformRoles);

  const [selectedUser, setSelectedUser] = useState("");
  const [selectedRoles, setSelectedRoles] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  if (data === undefined) {
    return (
      <div className="page-loading">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading staff…</p>
      </div>
    );
  }

  const candidates = (accounts?.items ?? []).filter(
    (account) => !data.staff.some((member) => member.userId === account.id),
  );

  async function handleAssign() {
    if (!selectedUser) {
      toast.error("Choose an account first.");
      return;
    }
    if (selectedRoles.length === 0) {
      toast.error("Choose at least one platform role.");
      return;
    }
    setBusy(true);
    try {
      await setRoles({
        userId: selectedUser as Id<"users">,
        roleKeys: selectedRoles,
      });
      toast.success("Platform access updated");
      setSelectedUser("");
      setSelectedRoles([]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Staff and Roles</p>
          <h1 className="page-title">Platform staff</h1>
          <p className="page-lead">
            People who operate the Vidhyanth business. Platform roles never grant
            access to school records — they cover the control plane only. Rank
            rules are enforced server-side.
          </p>
        </div>
      </header>

      <div className="stack">
        <section className="panel" aria-labelledby="staff-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="staff-title">
                Staff ({data.staff.length})
              </h2>
              <p className="panel-sub">
                Active platform memberships.
              </p>
            </div>
          </div>

          {data.staff.length === 0 ? (
            <p className="muted-small">
              No platform staff yet. Grant a role below, or bootstrap the owner
              from the Convex CLI.
            </p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Roles</th>
                    <th scope="col">Since</th>
                  </tr>
                </thead>
                <tbody>
                  {data.staff.map((member) => (
                    <tr key={member.membershipId}>
                      <td>
                        <div className="cell-name">{member.name}</div>
                        <div className="cell-sub">{member.email}</div>
                      </td>
                      <td>
                        <div className="role-chips">
                          {member.roleLabels.map((label) => (
                            <span key={label} className="chip chip--accent">
                              {label}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="cell-sub">
                        {new Date(member.since).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="panel" aria-labelledby="catalogue-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="catalogue-title">
                Role catalogue
              </h2>
              <p className="panel-sub">
                Defined in code; the database mirrors this catalogue for
                inspection.
              </p>
            </div>
          </div>

          <div className="schools-list">
            {data.roles.map((role) => (
              <div key={role.key} className="school-card">
                <div className="school-head">
                  <div>
                    <div className="school-name">{role.name}</div>
                    <div className="school-meta">{role.description}</div>
                  </div>
                  <span className="chip">Rank {role.rank}</span>
                </div>
                <div className="chip-row">
                  {role.permissions.map((permission) => (
                    <span key={permission} className="chip">
                      {permission}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="panel" aria-labelledby="assign-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="assign-title">
                Grant platform access
              </h2>
              <p className="panel-sub">
                You can only grant roles strictly below your own rank, and never
                to yourself.
              </p>
            </div>
          </div>

          {candidates.length === 0 ? (
            <p className="muted-small">
              Every account already holds platform access.
            </p>
          ) : (
            <div className="stack-form">
              <div className="field">
                <label htmlFor="staff-account">Account</label>
                <select
                  id="staff-account"
                  className="input"
                  value={selectedUser}
                  onChange={(event) => setSelectedUser(event.target.value)}
                >
                  <option value="">Choose an account…</option>
                  {candidates.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name} · {account.email}
                    </option>
                  ))}
                </select>
              </div>

              <fieldset className="field">
                <legend>Roles</legend>
                <div className="chip-row">
                  {data.roles.map((role) => {
                    const checked = selectedRoles.includes(role.key);
                    return (
                      <label
                        key={role.key}
                        className={`chip${checked ? " chip--accent" : ""}`}
                        style={{ cursor: "pointer" }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedRoles((current) =>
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
              </fieldset>

              <div className="form-actions">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={handleAssign}
                  disabled={busy}
                >
                  Grant access
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
