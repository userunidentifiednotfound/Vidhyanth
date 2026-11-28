import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";
import { fieldErrorsOf } from "@/lib/errors";
import {
  ConfirmButton,
  errorText,
  FieldError,
  formatDay,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

/**
 * Registers eSSL biometric terminals and hands out their ingest token.
 *
 * The device (or the middleware in front of the fleet) POSTs punches to the
 * endpoint shown on this page with `Authorization: Bearer <token>`. Only the
 * token hash is stored, so the plaintext is displayed exactly once.
 */
export default function TransportDevices() {
  const { organizationId, schoolId, can } = useSchoolContext();

  if (!can("transport.manage")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Transport</p>
            <h1 className="page-title">eSSL devices.</h1>
          </div>
        </header>
        <PermissionNotice action="manage transport devices" />
      </>
    );
  }

  if (!organizationId || !schoolId) {
    return <PageLoading label="Opening transport devices…" />;
  }

  return (
    <DevicesBody organizationId={organizationId} schoolId={schoolId} />
  );
}

function DevicesBody({
  organizationId,
  schoolId,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
}) {
  const data = useQuery(api.essl.esslDevices, { organizationId, schoolId });
  const registerDevice = useMutation(api.essl.registerEsslDevice);
  const rotateToken = useMutation(api.essl.rotateEsslDeviceToken);
  const setStatus = useMutation(api.essl.setEsslDeviceStatus);

  const [form, setForm] = useState({
    serial: "",
    label: "",
    vehicleId: "",
    routeId: "",
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [issued, setIssued] = useState<{
    label: string;
    token: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  if (data === undefined) {
    return <PageLoading label="Loading eSSL devices…" />;
  }

  const origin =
    (import.meta.env.VITE_CONVEX_URL as string | undefined)?.replace(
      ".convex.cloud",
      ".convex.site",
    ) ?? "https://<your-deployment>.convex.site";
  const endpoint = `${origin}${data.ingestPath}`;

  async function submit() {
    setBusy(true);
    setFieldErrors({});
    try {
      const result = await registerDevice({
        organizationId,
        schoolId,
        serial: form.serial,
        label: form.label,
        ...(form.vehicleId
          ? { vehicleId: form.vehicleId as Id<"transportVehicles"> }
          : {}),
        ...(form.routeId
          ? { routeId: form.routeId as Id<"transportRoutes"> }
          : {}),
      });
      setIssued({ label: form.label || form.serial, token: result.token });
      setForm({ serial: "", label: "", vehicleId: "", routeId: "" });
      toast.success("Device registered. Copy the token now — it is not shown again.");
    } catch (error) {
      setFieldErrors(fieldErrorsOf(error));
      toast.error(errorText(error, "The device was not registered."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Transport</p>
          <h1 className="page-title">eSSL devices.</h1>
          <p className="page-lead">
            Biometric terminals mounted in buses capture who steps in and out.
            Each registered device pushes punches here, matched to a student by
            admission number and written into the same boarding ledger the
            driver sees.
          </p>
        </div>
      </header>

      <section className="panel" aria-label="Ingest endpoint" style={{ marginBottom: "1.5rem" }}>
        <div className="panel-head">
          <div>
            <h2 className="panel-title">Push endpoint</h2>
            <p className="panel-sub">
              Configure the device or its middleware to POST here. Review the
              payload below before pointing production hardware at it.
            </p>
          </div>
        </div>
        <dl className="detail-grid">
          <div>
            <dt>URL</dt>
            <dd>
              <code>POST {endpoint}</code>
            </dd>
          </div>
          <div>
            <dt>Authentication</dt>
            <dd>
              <code>Authorization: Bearer &lt;device token&gt;</code>
            </dd>
          </div>
          <div>
            <dt>Body</dt>
            <dd>
              <code>
                {`{ "serial": "ESSL-001", "punches": [{ "personCode": "ADM-1042", "timestamp": "2026-11-28T07:42:00+05:30", "direction": "in" }] }`}
              </code>
            </dd>
          </div>
          <div>
            <dt>Behaviour</dt>
            <dd>
              <code>direction</code> is required: <code>in</code> = boarded,{" "}
              <code>out</code> = dropped. Up to 200 punches per push; repeats
              are ignored. The trip uses the school's local date.
            </dd>
          </div>
        </dl>
      </section>

      {issued ? (
        <div className="notice notice--accent" role="status" style={{ marginBottom: "1.5rem" }}>
          <strong>Token for {issued.label} — copy it now.</strong>
          <p style={{ marginTop: "0.5rem" }}>
            <code>{issued.token}</code>
          </p>
          <p className="cell-sub">
            Only a hash is stored. If it is lost, rotate the token below and
            update the device.
          </p>
        </div>
      ) : null}

      <section className="panel" aria-label="Register a device" style={{ marginBottom: "1.5rem" }}>
        <h2 className="panel-title">Register a device</h2>
        <div className="form-grid" style={{ marginTop: "1rem" }}>
          <div className="field">
            <label htmlFor="essl-serial">Serial number</label>
            <input
              id="essl-serial"
              value={form.serial}
              maxLength={64}
              onChange={(event) =>
                setForm({ ...form, serial: event.target.value })
              }
            />
            <FieldError message={fieldErrors.serial} />
          </div>
          <div className="field">
            <label htmlFor="essl-label">Label</label>
            <input
              id="essl-label"
              value={form.label}
              maxLength={80}
              placeholder="Bus 3 — front door"
              onChange={(event) =>
                setForm({ ...form, label: event.target.value })
              }
            />
            <FieldError message={fieldErrors.label} />
          </div>
          <div className="field">
            <label htmlFor="essl-vehicle">Vehicle</label>
            <select
              id="essl-vehicle"
              value={form.vehicleId}
              onChange={(event) =>
                setForm({ ...form, vehicleId: event.target.value })
              }
            >
              <option value="">Not linked</option>
              {data.vehicles.map((vehicle) => (
                <option key={vehicle.id} value={vehicle.id}>
                  {vehicle.name}
                </option>
              ))}
            </select>
            <FieldError message={fieldErrors.vehicleId} />
          </div>
          <div className="field">
            <label htmlFor="essl-route">Route</label>
            <select
              id="essl-route"
              value={form.routeId}
              onChange={(event) =>
                setForm({ ...form, routeId: event.target.value })
              }
            >
              <option value="">Any route</option>
              {data.routes.map((route) => (
                <option key={route.id} value={route.id}>
                  {route.name}
                </option>
              ))}
            </select>
            <FieldError message={fieldErrors.routeId} />
          </div>
          <div className="actions-row" style={{ alignSelf: "end" }}>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy || form.serial.trim().length < 2}
              onClick={() => void submit()}
            >
              {busy ? "Registering…" : "Register device"}
            </button>
          </div>
        </div>
      </section>

      <section className="panel" aria-label="Registered devices">
        <h2 className="panel-title">Registered devices</h2>
        {data.devices.length === 0 ? (
          <p className="cell-sub">No eSSL terminals registered yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">eSSL devices</caption>
              <thead>
                <tr>
                  <th scope="col">Device</th>
                  <th scope="col">Serial</th>
                  <th scope="col">Vehicle</th>
                  <th scope="col">Route</th>
                  <th scope="col">Last punch</th>
                  <th scope="col">Status</th>
                  <th scope="col"> </th>
                </tr>
              </thead>
              <tbody>
                {data.devices.map((device) => (
                  <tr key={device.id}>
                    <td>
                      <div className="cell-name">{device.label}</div>
                      <div className="cell-sub">token {device.tokenHint}</div>
                    </td>
                    <td>
                      <code>{device.serial}</code>
                    </td>
                    <td>{device.vehicleName ?? "—"}</td>
                    <td>{device.routeName ?? "Any"}</td>
                    <td>
                      {device.lastPunchAt
                        ? formatDay(device.lastPunchAt)
                        : "Never"}
                    </td>
                    <td>
                      <span
                        className={`status-pill ${
                          device.status === "active"
                            ? "status-pill--success"
                            : "status-pill--muted"
                        }`}
                      >
                        {device.status}
                      </span>
                    </td>
                    <td>
                      <div className="actions-row" style={{ gap: "0.5rem" }}>
                        <button
                          type="button"
                          className="table-action"
                          disabled={busy}
                          onClick={() => {
                            void rotateToken({
                              organizationId,
                              schoolId,
                              deviceId: device.id,
                            })
                              .then((result) => {
                                setIssued({
                                  label: device.label,
                                  token: result.token,
                                });
                                toast.success("Token rotated. Update the device.");
                              })
                              .catch((error) =>
                                toast.error(
                                  errorText(error, "The token was not rotated."),
                                ),
                              );
                          }}
                        >
                          New token
                        </button>
                        <ConfirmButton
                          label={
                            device.status === "active" ? "Disable" : "Enable"
                          }
                          confirmLabel="Confirm"
                          description="A disabled device can no longer push punches."
                          busy={busy}
                          onConfirm={async () => {
                            try {
                              await setStatus({
                                organizationId,
                                schoolId,
                                deviceId: device.id,
                                status:
                                  device.status === "active"
                                    ? "disabled"
                                    : "active",
                              });
                              toast.success("Device updated.");
                            } catch (error) {
                              toast.error(
                                errorText(
                                  error,
                                  "The device status was not changed.",
                                ),
                              );
                            }
                          }}
                        />
                      </div>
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
