import { api } from "@/convex/_generated/api";
import { useAction, useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { errorText, FieldError, PageLoading, PermissionNotice } from "../school/shared";

/**
 * Vidhyanth's own merchant configuration. This is the only gateway that may
 * collect SaaS subscriptions and custom quotation invoices — school fee
 * collection uses each school's separate credentials.
 */
export default function PlatformPaymentGateway() {
  const data = useQuery(api.payments.platformGateway);
  const save = useAction(api.paymentActions.savePlatformGatewayCredentials);
  const test = useAction(api.paymentActions.testPlatformGatewayConnection);
  const setStatus = useMutation(api.payments.setPlatformGatewayStatus);

  const [keyId, setKeyId] = useState("");
  const [keySecret, setKeySecret] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [busy, setBusy] = useState<"save" | "test" | "status" | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (data === undefined) {
    return <PageLoading label="Loading platform gateway…" />;
  }
  if (data === null) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Platform</p>
            <h1 className="page-title">Platform payment gateway.</h1>
          </div>
        </header>
        <PermissionNotice action="manage the platform payment gateway" />
      </>
    );
  }

  const canActivate =
    data.configured && data.lastVerificationOk === true && data.status !== "active";

  async function handleSave() {
    setBusy("save");
    setError(undefined);
    setFieldErrors({});
    try {
      const result = await save({ keyId, keySecret, webhookSecret });
      toast.success(
        result.rotated
          ? "Platform credentials replaced. Test, then activate."
          : "Platform credentials saved. Test, then activate.",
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
      const result = await test({});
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
      await setStatus({ status: next });
      toast.success(
        next === "active"
          ? "Platform online collection is active."
          : "Platform online collection is off.",
      );
    } catch (caught) {
      setError(errorText(caught, "The gateway status was not changed."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Platform</p>
          <h1 className="page-title">Platform payment gateway.</h1>
          <p className="page-lead">
            Vidhyanth's own Razorpay account. Subscription and quotation invoices
            are collected here; school fee payments never touch these credentials.
          </p>
        </div>
        <span
          className={`status-pill ${data.status === "active" ? "status-pill--success" : ""}`}
        >
          {data.status === "active"
            ? "Active"
            : data.configured
              ? "Configured · inactive"
              : "Not configured"}
        </span>
      </header>

      <section className="panel" aria-label="Status" style={{ marginBottom: "1.5rem" }}>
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
            <dt>Webhook</dt>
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
        {data.encryption.configured ? null : (
          <p className="field-error" role="alert">
            {data.encryption.message}
          </p>
        )}
        <p className="cell-sub">
          Webhook endpoint: <code>{data.webhookUrl}</code>
        </p>
        <div className="actions-row">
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
              Deactivate collection
            </button>
          ) : (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={!canActivate || busy !== null}
              onClick={() => handleStatus("active")}
            >
              Activate online collection
            </button>
          )}
        </div>
      </section>

      <section className="panel" aria-label="Credentials">
        <h2 className="panel-title">Razorpay credentials</h2>
        <p className="cell-sub">
          Secrets are sealed with AES-256-GCM under a per-tenant key and are never
          returned to any browser. Rotating replaces both secrets and deactivates
          collection until a new test succeeds.
        </p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="platform-key-id">Key ID</label>
            <input
              id="platform-key-id"
              value={keyId}
              onChange={(event) => setKeyId(event.target.value)}
              placeholder="rzp_live_xxxxxxxxxxxx"
              autoComplete="off"
              aria-invalid={Boolean(fieldErrors.keyId)}
            />
            <FieldError message={fieldErrors.keyId} />
          </div>
          <div className="field">
            <label htmlFor="platform-key-secret">Key Secret</label>
            <input
              id="platform-key-secret"
              type="password"
              value={keySecret}
              onChange={(event) => setKeySecret(event.target.value)}
              autoComplete="new-password"
              aria-invalid={Boolean(fieldErrors.keySecret)}
            />
            <FieldError message={fieldErrors.keySecret} />
          </div>
          <div className="field">
            <label htmlFor="platform-webhook-secret">Webhook secret</label>
            <input
              id="platform-webhook-secret"
              type="password"
              value={webhookSecret}
              onChange={(event) => setWebhookSecret(event.target.value)}
              autoComplete="new-password"
              aria-invalid={Boolean(fieldErrors.webhookSecret)}
            />
            <FieldError message={fieldErrors.webhookSecret} />
          </div>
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
            onClick={handleSave}
            disabled={busy !== null || !keyId || !keySecret || !webhookSecret}
          >
            {busy === "save" ? "Saving…" : "Save credentials"}
          </button>
        </div>
      </section>
    </>
  );
}
