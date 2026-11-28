import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { toast } from "sonner";
import { looksLikeConvexId } from "@/lib/ids";

const NEXT_STATUS: Record<string, { value: string; label: string }[]> = {
  new: [
    { value: "contacted", label: "Mark contacted" },
    { value: "qualified", label: "Mark qualified" },
    { value: "closed", label: "Close lead" },
  ],
  contacted: [
    { value: "qualified", label: "Mark qualified" },
    { value: "demo_scheduled", label: "Demo scheduled" },
    { value: "closed", label: "Close lead" },
  ],
  qualified: [
    { value: "demo_scheduled", label: "Demo scheduled" },
    { value: "proposal", label: "Proposal sent" },
    { value: "closed", label: "Close lead" },
  ],
  demo_scheduled: [
    { value: "proposal", label: "Proposal sent" },
    { value: "qualified", label: "Back to qualified" },
    { value: "closed", label: "Close lead" },
  ],
  proposal: [
    { value: "qualified", label: "Back to qualified" },
    { value: "closed", label: "Close lead" },
  ],
  converted: [],
  closed: [{ value: "new", label: "Reopen as new" }],
};

export default function LeadDetail() {
  const { id } = useParams<{ id: string }>();
  const leadId = looksLikeConvexId(id) ? (id as Id<"leads">) : null;

  const data = useQuery(
    api.platform.lead,
    leadId ? { leadId } : "skip",
  );
  const updateLead = useMutation(api.platform.updateLead);
  const convertLead = useMutation(api.platform.convertLead);

  const [notes, setNotes] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [orgName, setOrgName] = useState("");
  const [schoolName, setSchoolName] = useState("");
  const [busy, setBusy] = useState(false);

  if (!leadId) {
    return (
      <div className="empty-state">
        <h2>Lead not found</h2>
        <p>The address does not contain a valid lead reference.</p>
        <Link to="/app/platform/leads" className="btn btn--secondary">
          Back to leads
        </Link>
      </div>
    );
  }

  if (data === undefined) {
    return (
      <div className="page-loading">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading lead…</p>
      </div>
    );
  }

  const lead = data;
  const transitions = NEXT_STATUS[lead.status] ?? [];

  async function handleTransition(status: string) {
    if (!leadId) return;
    setBusy(true);
    try {
      await updateLead({
        leadId,
        status: status as
          | "new"
          | "contacted"
          | "qualified"
          | "demo_scheduled"
          | "proposal"
          | "converted"
          | "closed",
      });
      toast.success("Lead updated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveNotes() {
    if (!leadId) return;
    setBusy(true);
    try {
      await updateLead({
        leadId,
        notes,
        nextFollowUpAt: followUp
          ? new Date(`${followUp}T09:00:00`).getTime()
          : undefined,
      });
      toast.success("Follow-up saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleConvert() {
    if (!leadId) return;
    const organizationName = orgName || lead.organizationName || "";
    const school = schoolName || lead.schoolName || "";
    if (!organizationName || !school) {
      toast.error("Enter an organization and school name first.");
      return;
    }
    if (
      !window.confirm(
        `Create “${organizationName}” with “${school}”? A school owner must still be invited separately.`,
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const result = await convertLead({
        leadId,
        organizationName,
        schoolName: school,
      });
      toast.success(
        result.alreadyConverted
          ? "This lead was already converted."
          : "Organization created from lead.",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Conversion failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Lead</p>
          <h1 className="page-title">{lead.name}</h1>
          <p className="page-lead">
            {lead.email} · {lead.phone} · source {lead.source}
          </p>
        </div>
        <div className="page-head-actions">
          <span className={`status-pill ${lead.status}`}>
            {lead.status.replace("_", " ")}
          </span>
          <Link to="/app/platform/leads" className="btn btn--secondary btn--sm">
            Back to leads
          </Link>
        </div>
      </header>

      <div className="stack">
        <section className="panel" aria-labelledby="details-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="details-title">
                Enquiry
              </h2>
              <p className="panel-sub">
                Captured {new Date(lead.createdAt).toLocaleString()}
              </p>
            </div>
          </div>

          <dl className="meta-grid">
            <div className="meta-item">
              <dt>Organization</dt>
              <dd>{lead.organizationName ?? "—"}</dd>
            </div>
            <div className="meta-item">
              <dt>School</dt>
              <dd>{lead.schoolName ?? "—"}</dd>
            </div>
            <div className="meta-item">
              <dt>Assigned to</dt>
              <dd>{lead.assignedToName ?? "Unassigned"}</dd>
            </div>
            <div className="meta-item">
              <dt>Next follow-up</dt>
              <dd>
                {lead.nextFollowUpAt
                  ? new Date(lead.nextFollowUpAt).toLocaleDateString()
                  : "Not scheduled"}
              </dd>
            </div>
            <div className="meta-item">
              <dt>Origin</dt>
              <dd>{lead.fromDemoRequest ? "Public demo request" : "Manual"}</dd>
            </div>
            {lead.convertedOrganizationId ? (
              <div className="meta-item">
                <dt>Converted</dt>
                <dd>Organization created from this lead</dd>
              </div>
            ) : null}
          </dl>

          {lead.interestedModules.length > 0 ? (
            <div className="chip-row" style={{ marginTop: "1rem" }}>
              {lead.interestedModules.map((module) => (
                <span key={module} className="chip">
                  {module}
                </span>
              ))}
            </div>
          ) : null}
        </section>

        <section className="panel" aria-labelledby="pipeline-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="pipeline-title">
                Pipeline
              </h2>
              <p className="panel-sub">
                Transitions are validated on the server.
              </p>
            </div>
          </div>

          {transitions.length === 0 ? (
            <p className="muted-small">
              This lead is in a terminal state. Reopen it to make further
              changes.
            </p>
          ) : (
            <div className="form-actions" style={{ justifyContent: "flex-start" }}>
              {transitions.map((transition) => (
                <button
                  key={transition.value}
                  type="button"
                  className="btn btn--secondary btn--sm"
                  disabled={busy}
                  onClick={() => handleTransition(transition.value)}
                >
                  {transition.label}
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="panel" aria-labelledby="notes-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="notes-title">
                Notes and follow-up
              </h2>
              <p className="panel-sub">
                Internal notes are visible to platform staff only.
              </p>
            </div>
          </div>

          <div className="stack-form">
            <div className="field">
              <label htmlFor="lead-notes">Internal notes</label>
              <textarea
                id="lead-notes"
                className="input"
                rows={4}
                value={notes || lead.notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Conversation summary, requirements, next steps…"
              />
            </div>
            <div className="field">
              <label htmlFor="lead-followup">Next follow-up</label>
              <input
                id="lead-followup"
                type="date"
                className="input"
                value={followUp}
                onChange={(event) => setFollowUp(event.target.value)}
              />
            </div>
            <div className="form-actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={handleSaveNotes}
                disabled={busy}
              >
                Save notes
              </button>
            </div>
          </div>
        </section>

        {!lead.convertedOrganizationId ? (
          <section className="panel" aria-labelledby="convert-title">
            <div className="panel-head">
              <div>
                <h2 className="panel-title" id="convert-title">
                  Convert to a customer
                </h2>
                <p className="panel-sub">
                  Creates the organization and first school. No privileged
                  account is created — invite the school owner afterwards.
                </p>
              </div>
            </div>

            <div className="stack-form">
              <div className="form-row">
                <div className="field">
                  <label htmlFor="convert-org">Organization name</label>
                  <input
                    id="convert-org"
                    className="input"
                    value={orgName || lead.organizationName || ""}
                    onChange={(event) => setOrgName(event.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="convert-school">School name</label>
                  <input
                    id="convert-school"
                    className="input"
                    value={schoolName || lead.schoolName || ""}
                    onChange={(event) => setSchoolName(event.target.value)}
                  />
                </div>
              </div>
              <div className="form-actions">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={handleConvert}
                  disabled={busy || lead.status === "closed"}
                >
                  Convert lead
                </button>
              </div>
            </div>
          </section>
        ) : null}
      </div>
    </>
  );
}
