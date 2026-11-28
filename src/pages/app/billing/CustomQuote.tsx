import { api } from "@/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  formatDay,
  PageLoading,
  useSchoolContext,
} from "../school/shared";
import { formatMinor, parseMinor } from "../school/finance/finance-shared";

/**
 * School-side quotation request. The organization is resolved from the
 * caller's membership on the server, so the form cannot ask on behalf of
 * another tenant.
 */
export default function CustomQuote() {
  const { organizationId, schoolId } = useSchoolContext();
  const markets = useQuery(
    api.quotations.myQuotationRequests,
    organizationId ? { organizationId } : "skip",
  );
  const submit = useMutation(api.quotations.submitQuotationRequest);
  const respond = useMutation(api.quotations.respondToQuotation);

  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [serviceInterest, setServiceInterest] = useState("");
  const [studentCount, setStudentCount] = useState("0");
  const [staffCount, setStaffCount] = useState("0");
  const [branchCount, setBranchCount] = useState("1");
  const [billingPeriod, setBillingPeriod] = useState("yearly");
  const [modules, setModules] = useState("");
  const [specialRequirements, setSpecialRequirements] = useState("");
  const [budget, setBudget] = useState("");
  const [supportingInfo, setSupportingInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  if (!organizationId) {
    return <PageLoading label="Loading billing…" />;
  }
  if (markets === undefined) {
    return <PageLoading label="Loading your requests…" />;
  }

  async function handleSubmit() {
    setBusy(true);
    setError(undefined);
    try {
      if (!organizationId) return;
      let budgetMinor: number | undefined;
      if (budget.trim()) {
        const parsed = parseMinor(budget);
        if (parsed === null) {
          setError("Enter the expected budget as an amount, e.g. 150000.00.");
          return;
        }
        budgetMinor = parsed;
      }
      await submit({
        organizationId,
        ...(schoolId ? { schoolId } : {}),
        contactName,
        contactEmail,
        contactPhone,
        serviceInterest,
        studentCount: Math.max(0, Math.trunc(Number(studentCount) || 0)),
        staffCount: Math.max(0, Math.trunc(Number(staffCount) || 0)),
        branchCount: Math.max(1, Math.trunc(Number(branchCount) || 1)),
        billingPeriod,
        modules: modules.split(",").map((item) => item.trim()).filter(Boolean),
        specialRequirements,
        ...(budgetMinor === undefined
          ? {}
          : { expectedBudgetMinor: budgetMinor }),
        supportingInfo,
      });
      toast.success("Quotation request submitted. Vidhyanth will review it.");
      setSpecialRequirements("");
      setSupportingInfo("");
      setBudget("");
    } catch (caught) {
      setError(
        caught && typeof caught === "object" && "data" in caught
          ? String(
              (caught as { data?: { message?: unknown } }).data?.message ??
                "The request was not submitted.",
            )
          : "The request was not submitted.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Subscription &amp; Billing</p>
          <h1 className="page-title">Request a custom quote.</h1>
          <p className="page-lead">
            Negotiated pricing for larger schools and multi-branch groups. Your
            request goes to Vidhyanth platform finance for review.
          </p>
        </div>
      </header>

      <section className="panel" aria-label="Quotation request" style={{ marginBottom: "1.5rem" }}>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="quote-contact">Contact person</label>
            <input
              id="quote-contact"
              value={contactName}
              onChange={(event) => setContactName(event.target.value)}
              maxLength={80}
            />
          </div>
          <div className="field">
            <label htmlFor="quote-email">Contact email</label>
            <input
              id="quote-email"
              type="email"
              value={contactEmail}
              onChange={(event) => setContactEmail(event.target.value)}
              maxLength={160}
            />
          </div>
          <div className="field">
            <label htmlFor="quote-phone">Contact phone</label>
            <input
              id="quote-phone"
              value={contactPhone}
              onChange={(event) => setContactPhone(event.target.value)}
              maxLength={32}
            />
          </div>
          <div className="field">
            <label htmlFor="quote-service">Required plan or service</label>
            <input
              id="quote-service"
              value={serviceInterest}
              onChange={(event) => setServiceInterest(event.target.value)}
              placeholder="Enterprise multi-branch plan"
              maxLength={120}
            />
          </div>
          <div className="field">
            <label htmlFor="quote-students">Students</label>
            <input
              id="quote-students"
              type="number"
              min={0}
              value={studentCount}
              onChange={(event) => setStudentCount(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="quote-staff">Staff</label>
            <input
              id="quote-staff"
              type="number"
              min={0}
              value={staffCount}
              onChange={(event) => setStaffCount(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="quote-branches">Schools / branches</label>
            <input
              id="quote-branches"
              type="number"
              min={1}
              value={branchCount}
              onChange={(event) => setBranchCount(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="quote-period">Billing period</label>
            <select
              id="quote-period"
              value={billingPeriod}
              onChange={(event) => setBillingPeriod(event.target.value)}
            >
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
              <option value="custom">Custom / other</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="quote-modules">Additional modules or services</label>
            <input
              id="quote-modules"
              value={modules}
              onChange={(event) => setModules(event.target.value)}
              placeholder="Transport, library, examinations"
            />
          </div>
          <div className="field">
            <label htmlFor="quote-budget">Expected budget (optional)</label>
            <input
              id="quote-budget"
              value={budget}
              onChange={(event) => setBudget(event.target.value)}
              placeholder="150000.00"
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="quote-requirements">Special requirements</label>
          <textarea
            id="quote-requirements"
            value={specialRequirements}
            onChange={(event) => setSpecialRequirements(event.target.value)}
            rows={4}
            maxLength={2000}
          />
        </div>
        <div className="field">
          <label htmlFor="quote-supporting">Supporting information (optional)</label>
          <textarea
            id="quote-supporting"
            value={supportingInfo}
            onChange={(event) => setSupportingInfo(event.target.value)}
            rows={3}
            maxLength={2000}
          />
        </div>

        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="actions-row">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            disabled={busy}
            onClick={handleSubmit}
          >
            {busy ? "Submitting…" : "Submit quotation request"}
          </button>
        </div>
      </section>

      <section className="panel" aria-label="Your requests">
        <h2 className="panel-title">Your requests</h2>
        {markets.length === 0 ? (
          <p className="cell-sub">You have not requested a quotation yet.</p>
        ) : (
          <div className="stack">
            {markets.map((row) => (
              <div key={row.id} className="panel panel--flat">
                <div className="panel-head">
                  <div>
                    <h3 className="panel-title">{row.serviceInterest}</h3>
                    <p className="panel-sub">
                      {row.billingPeriod} · submitted {formatDay(row.createdAt)}
                    </p>
                  </div>
                  <span className="status-pill">
                    {row.status.replace(/_/g, " ")}
                  </span>
                </div>
                {row.decisionReason ? (
                  <p className="cell-sub">{row.decisionReason}</p>
                ) : null}
                {row.latestVersion ? (
                  <>
                    <p className="cell-sub">
                      Quotation v{row.latestVersion.version} ·{" "}
                      {formatMinor(
                        row.latestVersion.totalMinor,
                        row.latestVersion.currency,
                      )}{" "}
                      · valid until {formatDay(row.latestVersion.validUntil)} ·{" "}
                      {row.latestVersion.status}
                    </p>
                    {row.latestVersion.status === "sent" ? (
                      <div className="actions-row">
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          onClick={() =>
                            respond({
                              organizationId,
                              versionId: row.latestVersion!.id,
                              accept: true,
                            }).catch((caught) =>
                              toast.error(
                                caught instanceof Error
                                  ? caught.message
                                  : "Could not accept the quotation.",
                              ),
                            )
                          }
                        >
                          Accept quotation
                        </button>
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() =>
                            respond({
                              organizationId,
                              versionId: row.latestVersion!.id,
                              accept: false,
                            }).catch((caught) =>
                              toast.error(
                                caught instanceof Error
                                  ? caught.message
                                  : "Could not decline the quotation.",
                              ),
                            )
                          }
                        >
                          Decline
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="cell-sub">
                    Vidhyanth is preparing your quotation.
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
