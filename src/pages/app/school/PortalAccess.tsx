import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useAction, useMutation, useQuery } from "convex/react";
import { FormEvent, useState } from "react";
import {
  ConfirmButton,
  FieldError,
  PageLoading,
  formatDateTime,
  useSchoolContext,
} from "./shared";

/**
 * Portal account linking for guardians and students. Invitations are
 * single-use, time-limited and bound to one email address; revoking a link
 * cuts workspace access immediately on the next request.
 */
export default function PortalAccess() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const [studentId, setStudentId] = useState("");
  const [kind, setKind] = useState<"guardian" | "student">("guardian");
  const [guardianId, setGuardianId] = useState("");
  const [email, setEmail] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    acceptPath: string;
    emailed: boolean;
  } | null>(null);
  const [copied, setCopied] = useState(false);

  const allowed = can("portal.link.manage");
  const data = useQuery(
    api.portals.linkInvitations,
    organizationId && schoolId && allowed
      ? { organizationId, schoolId }
      : "skip",
  );
  const options = useQuery(
    api.students.studentOptions,
    organizationId && schoolId && allowed ? { organizationId, schoolId } : "skip",
  );
  const student = useQuery(
    api.students.student,
    organizationId && schoolId && allowed && studentId
      ? {
          organizationId,
          schoolId,
          studentId: studentId as Id<"students">,
        }
      : "skip",
  );
  const createInvitation = useAction(api.portalActions.createLinkInvitation);
  const revokeInvitation = useMutation(api.portals.revokeLinkInvitation);
  const revokeLink = useMutation(api.portals.revokeLink);

  if (!organizationId || !schoolId) {
    return <PageLoading label="Loading portal access…" />;
  }

  if (!allowed) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">People</p>
            <h1 className="page-title">Portal access</h1>
          </div>
        </header>
        <div className="notice" role="status">
          <strong>You do not manage portal access.</strong> Only school owners,
          admins and principals can link guardian and student accounts. The
          server enforces this on every request.
        </div>
      </>
    );
  }

  if (data === undefined) {
    return <PageLoading label="Loading portal access…" />;
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating || !organizationId || !schoolId || !studentId) return;
    setCreating(true);
    setError(null);
    setResult(null);
    setCopied(false);
    try {
      const response = await createInvitation({
        organizationId,
        schoolId,
        kind,
        studentId: studentId as Id<"students">,
        ...(kind === "guardian" && guardianId
          ? { guardianId: guardianId as Id<"studentGuardians"> }
          : {}),
        email,
      });
      setResult({ acceptPath: response.acceptPath, emailed: response.emailed });
      setEmail("");
    } catch (createError) {
      const errorData = (createError as { data?: { message?: string } })?.data;
      setError(
        errorData?.message ?? "The portal invitation could not be created.",
      );
    } finally {
      setCreating(false);
    }
  }

  const selectedStudent = studentId
    ? options?.find((option) => option.id === studentId)
    : null;

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">People</p>
          <h1 className="page-title">Portal access</h1>
          <p className="page-lead">
            Link guardian and student accounts to the parent and student
            workspaces. Every invitation is single-use, expires after seven
            days, and is recorded in the audit trail.
          </p>
        </div>
      </header>

      <section>
        <h2>Invite a portal account</h2>
        <form onSubmit={handleCreate} className="form-grid" noValidate>
          <div className="field">
            <label htmlFor="portal-kind">Link type</label>
            <select
              id="portal-kind"
              value={kind}
              onChange={(event) => {
                setKind(event.target.value as "guardian" | "student");
                setGuardianId("");
                setEmail("");
              }}
            >
              <option value="guardian">Parent / guardian</option>
              <option value="student">Student</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="portal-student">Student</label>
            <select
              id="portal-student"
              value={studentId}
              onChange={(event) => {
                setStudentId(event.target.value);
                setGuardianId("");
                setEmail("");
              }}
            >
              <option value="">Select a student</option>
              {options?.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name} ({option.admissionNumber})
                </option>
              ))}
            </select>
          </div>
          {kind === "guardian" ? (
            <div className="field">
              <label htmlFor="portal-guardian">Guardian record</label>
              <select
                id="portal-guardian"
                value={guardianId}
                onChange={(event) => {
                  setGuardianId(event.target.value);
                  const guardian = student?.guardians.find(
                    (entry) => entry.id === event.target.value,
                  );
                  if (guardian?.email) setEmail(guardian.email);
                }}
                disabled={!studentId}
              >
                <option value="">Select the guardian record</option>
                {student?.guardians.map((guardian) => (
                  <option key={guardian.id} value={guardian.id}>
                    {guardian.fullName} ({guardian.relationship})
                  </option>
                ))}
              </select>
              <FieldError
                message={
                  studentId && student && student.guardians.length === 0
                    ? "This student has no guardian records yet. Add one from the student's profile first."
                    : undefined
                }
              />
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="portal-email">
              Email address <span className="required">*</span>
            </label>
            <input
              id="portal-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={
                selectedStudent
                  ? "Must match the address on the student or guardian record when one is stored"
                  : "guardian@example.com"
              }
            />
          </div>
          <div className="actions-row">
            <button
              type="submit"
              className="btn btn--primary btn--sm"
              disabled={
                creating ||
                !studentId ||
                !email ||
                (kind === "guardian" && !guardianId)
              }
            >
              {creating ? "Creating…" : "Create invitation"}
            </button>
          </div>
        </form>

        {error ? (
          <div className="notice" role="alert">
            {error}
          </div>
        ) : null}

        {result ? (
          <div className="notice" role="status">
            <strong>
              {result.emailed
                ? "Invitation emailed and link ready."
                : "Email could not be sent — share the link manually."}
            </strong>{" "}
            Send this acceptance link to the invited person. It works once and
            only for that email address.
            <div className="actions-row">
              <code>{result.acceptPath}</code>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      `${window.location.origin}${result.acceptPath}`,
                    );
                    setCopied(true);
                  } catch {
                    setCopied(false);
                  }
                }}
              >
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section>
        <h2>Pending invitations</h2>
        {data.invitations.filter((row) => row.status === "pending").length ===
        0 ? (
          <p className="muted-small">No pending portal invitations.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Type</th>
                  <th scope="col">Student</th>
                  <th scope="col">Email</th>
                  <th scope="col">Status</th>
                  <th scope="col">Expires</th>
                  <th scope="col" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {data.invitations
                  .filter((row) => row.status === "pending")
                  .map((row) => (
                    <tr key={row.id}>
                      <td>{row.kind === "guardian" ? "Guardian" : "Student"}</td>
                      <td>{row.studentName}</td>
                      <td>{row.emailMasked}</td>
                      <td>
                        <span
                          className={`status-pill ${row.expired ? "draft" : "active"}`}
                        >
                          {row.expired ? "expired" : "pending"}
                        </span>
                      </td>
                      <td>{formatDateTime(row.expiresAt)}</td>
                      <td>
                        <ConfirmButton
                          label="Revoke"
                          confirmLabel="Confirm revoke"
                          description="The link stops working immediately."
                          busy={false}
                          onConfirm={async () => {
                            await revokeInvitation({ invitationId: row.id });
                          }}
                        />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2>Account links</h2>
        {data.links.length === 0 ? (
          <p className="muted-small">No guardian or student links yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">Type</th>
                  <th scope="col">Account</th>
                  <th scope="col">Student</th>
                  <th scope="col">Status</th>
                  <th scope="col">Linked</th>
                  <th scope="col" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {data.links.map((link) => (
                  <tr key={link.id}>
                    <td>{link.kind === "guardian" ? "Guardian" : "Student"}</td>
                    <td>{link.userEmail}</td>
                    <td>{link.studentName}</td>
                    <td>
                      <span className={`status-pill ${link.status}`}>
                        {link.status}
                      </span>
                    </td>
                    <td>{formatDateTime(link.linkedAt)}</td>
                    <td>
                      {link.status === "active" ? (
                        <ConfirmButton
                          label="Revoke"
                          confirmLabel="Confirm revoke"
                          description="Workspace access ends immediately."
                          busy={false}
                          onConfirm={async () => {
                            await revokeLink({ linkId: link.id });
                          }}
                        />
                      ) : (
                        <span className="muted-small">revoked</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
