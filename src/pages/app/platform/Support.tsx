import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";

const STATUSES = ["open", "in_progress", "resolved", "closed"] as const;
const PRIORITIES = ["low", "medium", "high", "critical"] as const;

export default function Support() {
  const [status, setStatus] = useState("open");
  const [priority, setPriority] = useState("");
  const [busy, setBusy] = useState(false);

  const data = useQuery(api.platform.tickets, {
    status: status || undefined,
    priority: priority || undefined,
  });
  const updateTicket = useMutation(api.platform.updateTicket);

  async function handleUpdate(
    ticketId: Id<"tickets">,
    patch: { status?: string; priority?: string },
  ) {
    setBusy(true);
    try {
      await updateTicket({
        ticketId,
        status: patch.status as
          | "open"
          | "in_progress"
          | "resolved"
          | "closed"
          | undefined,
        priority: patch.priority as
          | "low"
          | "medium"
          | "high"
          | "critical"
          | undefined,
      });
      toast.success("Ticket updated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  if (data === undefined) {
    return (
      <div className="page-loading">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading tickets…</p>
      </div>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Support</p>
          <h1 className="page-title">Support queue</h1>
          <p className="page-lead">
            Operational tickets raised against customer organizations. Ticket
            detail never implies access to a school's records.
          </p>
        </div>
      </header>

      <div className="table-tools">
        <select
          className="table-filter"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          aria-label="Filter by status"
        >
          <option value="">All statuses</option>
          {STATUSES.map((option) => (
            <option key={option} value={option}>
              {option.replace("_", " ")}
            </option>
          ))}
        </select>
        <select
          className="table-filter"
          value={priority}
          onChange={(event) => setPriority(event.target.value)}
          aria-label="Filter by priority"
        >
          <option value="">All priorities</option>
          {PRIORITIES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>

      {data.length === 0 ? (
        <div className="empty-state">
          <h2>No tickets found</h2>
          <p>
            {status || priority
              ? "No tickets match these filters."
              : "No support tickets have been raised yet."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Reference</th>
                <th scope="col">Subject</th>
                <th scope="col">Organization</th>
                <th scope="col">Priority</th>
                <th scope="col">Status</th>
                <th scope="col">Opened</th>
              </tr>
            </thead>
            <tbody>
              {data.map((ticket) => (
                <tr key={ticket.id}>
                  <td>
                    <code className="ticket-ref">{ticket.reference}</code>
                    <div className="cell-sub">{ticket.category}</div>
                  </td>
                  <td className="cell-name">{ticket.subject}</td>
                  <td className="cell-sub">{ticket.organizationName}</td>
                  <td>
                    <select
                      className="table-filter"
                      value={ticket.priority}
                      disabled={busy}
                      onChange={(event) =>
                        handleUpdate(ticket.id, { priority: event.target.value })
                      }
                      aria-label={`Priority for ${ticket.reference}`}
                    >
                      {PRIORITIES.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <select
                      className="table-filter"
                      value={ticket.status}
                      disabled={busy}
                      onChange={(event) =>
                        handleUpdate(ticket.id, { status: event.target.value })
                      }
                      aria-label={`Status for ${ticket.reference}`}
                    >
                      {STATUSES.map((option) => (
                        <option key={option} value={option}>
                          {option.replace("_", " ")}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="cell-sub">
                    {new Date(ticket.createdAt).toLocaleDateString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="notice" style={{ marginTop: "1.5rem" }}>
        <strong>Scope note:</strong> this queue tracks operational tickets only.
        A customer-facing portal, SLA timers and time-limited tenant access for
        support staff are deliberately not implemented — privileged access must
        be separately designed, approved and audited.
      </div>
    </>
  );
}
