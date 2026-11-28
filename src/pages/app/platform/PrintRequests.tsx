import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { errorText, formatDateTime, PageLoading } from "../school/shared";

const STATUSES = ["pending", "in_production", "shipped", "cancelled"] as const;

function statusLabel(value: string): string {
  return value.replace(/_/g, " ");
}

export default function PlatformPrintRequests() {
  const [status, setStatus] = useState("pending");
  const list = useQuery(api.idCards.printRequests, {
    status: status || undefined,
  });
  const update = useMutation(api.idCards.updatePrintRequest);
  const [busy, setBusy] = useState<string | null>(null);

  if (list === undefined) {
    return <PageLoading label="Loading print requests…" />;
  }

  async function changeStatus(
    requestId: Id<"idCardPrintRequests">,
    next: string,
  ) {
    if (busy) return;
    setBusy(requestId);
    try {
      await update({ requestId, status: next });
      toast.success(`Marked ${statusLabel(next)}.`);
    } catch (error) {
      toast.error(errorText(error, "The print request was not updated."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Platform</p>
          <h1 className="page-title">ID card printing.</h1>
          <p className="page-lead">
            Schools raise print requests from their student directory. Produce
            the cards, update the status here and ship them to the school.
          </p>
        </div>
        <div className="page-head-actions">
          <span className="chip chip--accent">
            {list.pending} pending
          </span>
        </div>
      </header>

      <section className="panel" style={{ marginBottom: "1.5rem" }}>
        <div className="field" style={{ maxWidth: "18rem" }}>
          <label htmlFor="print-status">Filter by status</label>
          <select
            id="print-status"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">All statuses</option>
            {STATUSES.map((key) => (
              <option key={key} value={key}>
                {statusLabel(key)} ({list.statusCounts[key] ?? 0})
              </option>
            ))}
          </select>
        </div>
      </section>

      {list.items.length === 0 ? (
        <div className="empty-state">
          <h2>No print requests</h2>
          <p>
            {status
              ? `Nothing is ${statusLabel(status)} right now.`
              : "Schools have not raised an ID card print request yet."}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">School</th>
                <th scope="col">Template</th>
                <th scope="col">Cards</th>
                <th scope="col">Requested by</th>
                <th scope="col">Raised</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((row) => (
                <tr key={row.id}>
                  <td>
                    <strong>{row.schoolName}</strong>
                    <span className="cell-sub">{row.organizationName}</span>
                    {row.notes ? (
                      <span className="cell-sub">{row.notes}</span>
                    ) : null}
                  </td>
                  <td>
                    {row.template}
                    <span className="cell-sub">{row.orientation}</span>
                  </td>
                  <td>{row.studentCount}</td>
                  <td>{row.requestedBy}</td>
                  <td>{formatDateTime(row.createdAt)}</td>
                  <td>
                    <select
                      aria-label={`Status for ${row.schoolName}`}
                      value={row.status}
                      disabled={busy === row.id}
                      onChange={(event) =>
                        void changeStatus(row.id, event.target.value)
                      }
                    >
                      {STATUSES.map((key) => (
                        <option key={key} value={key}>
                          {statusLabel(key)}
                        </option>
                      ))}
                    </select>
                    {row.statusNote ? (
                      <span className="cell-sub">{row.statusNote}</span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
