import { api } from "@/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { toast } from "sonner";

export default function PlatformSettings() {
  const data = useQuery(api.platform.platformSettings);
  const updateSetting = useMutation(api.platform.updatePlatformSetting);

  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  if (data === undefined) {
    return (
      <div className="page-loading">
        <div className="loading-spinner" aria-hidden="true" />
        <p>Loading settings…</p>
      </div>
    );
  }

  async function handleSave(key: string, fallback: string) {
    setBusy(key);
    try {
      await updateSetting({ key, value: drafts[key] ?? fallback });
      toast.success("Setting saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Save failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Platform Settings</p>
          <h1 className="page-title">Configuration</h1>
          <p className="page-lead">
            Safe, human-readable configuration stored in the platform database.
            Each key is whitelisted and every change is audited.
          </p>
        </div>
      </header>

      <div className="stack">
        <section className="panel" aria-labelledby="settings-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="settings-title">
                Platform details
              </h2>
              <p className="panel-sub">
                Leave a field empty to clear it.
              </p>
            </div>
          </div>

          <div className="stack-form">
            {data.settings.map((setting) => (
              <div key={setting.key} className="field">
                <label htmlFor={setting.key}>{setting.label}</label>
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <input
                    id={setting.key}
                    className="input"
                    value={drafts[setting.key] ?? setting.value}
                    maxLength={setting.maxLength}
                    onChange={(event) =>
                      setDrafts({ ...drafts, [setting.key]: event.target.value })
                    }
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    disabled={busy === setting.key}
                    onClick={() => handleSave(setting.key, setting.value)}
                  >
                    {busy === setting.key ? "Saving…" : "Save"}
                  </button>
                </div>
                <p className="field-hint">
                  {setting.description}{" "}
                  {setting.updatedAt
                    ? `Last changed ${new Date(
                        setting.updatedAt,
                      ).toLocaleDateString()}.`
                    : "Not set yet."}
                </p>
              </div>
            ))}
          </div>
        </section>

        <section className="panel panel--flat" aria-labelledby="secrets-title">
          <div className="panel-head">
            <div>
              <h2 className="panel-title" id="secrets-title">
                Secrets
              </h2>
              <p className="panel-sub">
                Signing keys and provider credentials are managed at the
                deployment level and are never readable or editable from the
                browser, including by Super Admins.
              </p>
            </div>
          </div>
          <div className="notice">
            Use <code>convex env</code> to rotate{" "}
            <code>JWT_PRIVATE_KEY</code>, <code>VLY_INTEGRATION_KEY</code> or any
            other provider secret. This page cannot display them.
          </div>
        </section>
      </div>
    </>
  );
}
