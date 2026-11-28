import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useAction, useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import {
  errorText,
  FieldError,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

export default function SchoolPaymentGateway() {
  const { organizationId, schoolId, can } = useSchoolContext();
  const data = useQuery(
    api.payments.schoolGateway,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("payment.gateway.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">School settings</p>
            <h1 className="page-title">Payment gateway.</h1>
          </div>
        </header>
        <PermissionNotice action="view the school payment gateway" />
      </>
    );
  }

  if (data === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading gateway configuration…" />;
  }

  return (
    <GatewayForm
      organizationId={organizationId}
      schoolId={schoolId}
      data={data}
      canManage={can("payment.gateway.manage")}
    />
  );
}

function GatewayForm({
  organizationId,
  schoolId,
  data,
  canManage,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  data: {
    configured: boolean;
    keyId: string | null;
    status: "active" | "inactive" | null;
    webhookConfigured: boolean;
    webhookUrl: string;
    encryption: { configured: boolean; message: string };
    lastVerifiedAt: number | null;
    lastVerificationOk: boolean | null;
    lastVerificationMessage: string | null;
  };
  canManage: boolean;
}) {
  const save = useAction(api.paymentActions.saveSchoolGatewayCredentials);
  const test = useAction(api.paymentActions.testSchoolGatewayConnection);
  const setStatus = useMutation(api.payments.setSchoolGatewayStatus);

  const [keyId, setKeyId] = useState("");
  const [keySecret, setKeySecret] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [busy, setBusy] = useState<"save" | "test" | "status" | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSave() {
    setBusy("save");
    setError(undefined);
    setFieldErrors({});
    try {
      const result = await save({
        organizationId,
        schoolId,
        keyId,
        keySecret,
        webhookSecret,
      });
      toast.success(
        result.rotated
          ? "Credentials replaced. Test the connection, then activate."
          : "Credentials saved securely. Test the connection, then activate.",
      );
      setKeySecret("");
      setWebhookSecret("");
    } catch (caught) {
      const fields = (caught as { data?: { fields?: Record<string, string> } })
        .data?.fields;
      if (fields) setFieldErrors(fields);
      setError(errorText(caught, "The credentials were not saved."));
    } finally {
      setBusy(null);
    }
  }

  async function handleTest() {
    setBusy("test");
    setError(undefined);
    try {
      const result = await test({ organizationId, schoolId });
      toast.success(result.message);
    } catch (caught) {
      setError(errorText(caught, "The connection test failed."));
    } finally {
      setBusy(null);
    }
  }

  async function handleStatus(next: "active" | "inactive") {
    setBusy("status");
    setError(undefined);
    try {
      await setStatus({ organizationId, schoolId, status: next });
      toast.success(
        next === "active"
          ? "Online fee collection is active."
          : "Online fee collection is off.",
      );
    } catch (caught) {
      setError(errorText(caught, "The gateway status was not changed."));
    } finally {
      setBusy(null);
    }
  }

  const canActivate =
    data.configured &&
    data.lastVerificationOk === true &&
    data.status !== "active";

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">School settings</p>
          <h1 className="page-title">Payment gateway.</h1>
          <p className="page-lead">
            Connect this school's own Razorpay merchant account so student fee
            payments settle directly into the school's account — never into
            Vidhyanth's.
          </p>
        </div>
      </header>

      <section className="panel" aria-label="Connection status" style={{ marginBottom: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Connection status</h2>
            <p className="panel-sub">
              Secrets are encrypted at rest and are never shown again after
              saving.
            </p>
          </div>
          <span
            className={`status-pill ${data.status === "active" ? "status-pill--success" : "status-pill--muted"}`}
          >
            {data.status === "active"
              ? "Online collection active"
              : data.configured
                ? "Configured · inactive"
                : "Not configured"}
          </span>
        </div>

        <dl className="detail-grid">
          <div>
            <dt>Key ID</dt>
            <dd>{data.keyId ?? "—"}</dd>
          </div>
          <div>
            <dt>Key Secret</dt>
            <dd>{data.configured ? "•••••••• stored" : "Not stored"}</dd>
          </div>
          <div>
            <dt>Webhook secret</dt>
            <dd>{data.webhookConfigured ? "Configured" : "Not configured"}</dd>
          </div>
          <div>
            <dt>Last verification</dt>
            <dd>
              {data.lastVerifiedAt
                ? `${new Date(data.lastVerifiedAt).toLocaleString()} — ${
                    data.lastVerificationOk ? "successful" : "failed"
                  }`
                : "Never tested"}
            </dd>
          </div>
        </dl>

        {data.lastVerificationMessage ? (
          <p className="cell-sub">{data.lastVerificationMessage}</p>
        ) : null}

        {!data.encryption.configured ? (
          <p className="field-error" role="alert">
            {data.encryption.message}
          </p>
        ) : null}

        <div className="actions-row">
          {canManage ? (
            <>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                disabled={!data.configured || busy !== null}
                onClick={handleTest}
              >
                {busy === "test" ? "Testing…" : "Test connection"}
              </button>
              {data.status === "active" ? (
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  disabled={busy !== null}
                  onClick={() => handleStatus("inactive")}
                >
                  {busy === "status" ? "Updating…" : "Deactivate collection"}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  disabled={!canActivate || busy !== null}
                  onClick={() => handleStatus("active")}
                  title={
                    canActivate
                      ? undefined
                      : "Test the connection successfully before activating."
                  }
                >
                  {busy === "status" ? "Updating…" : "Activate online collection"}
                </button>
              )}
            </>
          ) : (
            <p className="cell-sub">
              You have read-only access. A school owner or administrator manages
              these credentials.
            </p>
          )}
        </div>
      </section>

      <section className="panel" aria-label="Razorpay credentials" style={{ marginBottom: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Razorpay credentials</h2>
            <p className="panel-sub">
              In the Razorpay dashboard open{" "}
              <strong>Account &amp; Settings → API Keys</strong> to generate a Key
              ID and Key Secret, and{" "}
              <strong>Settings → Webhooks</strong> to set the webhook secret.
            </p>
          </div>
        </div>

        {!canManage ? null : (
          <>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="gateway-key-id">Razorpay Key ID</label>
                <input
                  id="gateway-key-id"
                  value={keyId}
                  onChange={(event) => setKeyId(event.target.value)}
                  placeholder="rzp_live_xxxxxxxxxxxx"
                  autoComplete="off"
                  aria-invalid={Boolean(fieldErrors.keyId)}
                />
                <FieldError message={fieldErrors.keyId} />
              </div>
              <div className="field">
                <label htmlFor="gateway-key-secret">
                  Key Secret {data.configured ? "(re-enter to rotate)" : ""}
                </label>
                <input
                  id="gateway-key-secret"
                  type="password"
                  value={keySecret}
                  onChange={(event) => setKeySecret(event.target.value)}
                  autoComplete="new-password"
                  placeholder="••••••••••••"
                  aria-invalid={Boolean(fieldErrors.keySecret)}
                />
                <FieldError message={fieldErrors.keySecret} />
              </div>
              <div className="field">
                <label htmlFor="gateway-webhook-secret">
                  Webhook secret {data.webhookConfigured ? "(re-enter to rotate)" : ""}
                </label>
                <input
                  id="gateway-webhook-secret"
                  type="password"
                  value={webhookSecret}
                  onChange={(event) => setWebhookSecret(event.target.value)}
                  autoComplete="new-password"
                  placeholder="••••••••••••"
                  aria-invalid={Boolean(fieldErrors.webhookSecret)}
                />
                <FieldError message={fieldErrors.webhookSecret} />
              </div>
            </div>

            <p className="cell-sub">
              Saving replaces both secrets and sets the gateway back to
              inactive until it is tested again. Previous values are never
              displayed.
            </p>

            {error ? (
              <p className="field-error" role="alert">
                {error}
              </p>
            ) : null}

            <div className="actions-row">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={handleSave}
                disabled={busy !== null || !keyId || !keySecret || !webhookSecret}
              >
                {busy === "save" ? "Saving…" : "Save credentials"}
              </button>
            </div>
          </>
        )}
      </section>

      <section className="panel" aria-label="Webhook setup">
        <h2 className="panel-title">Webhook configuration</h2>
        <p className="cell-sub">
          In Razorpay → Settings → Webhooks, add this endpoint and subscribe to{" "}
          <code>payment.captured</code>, <code>payment.failed</code> and{" "}
          <code>order.paid</code>. Paste the same secret you saved above.
        </p>
        <p>
          <code>{data.webhookUrl}</code>
        </p>
        <p className="cell-sub">
          Webhooks are signature-verified with this school's own secret. Events
          that fail verification are rejected and recorded; a school's secret is
          never used for another school.
        </p>
      </section>
    </>
  );
}
