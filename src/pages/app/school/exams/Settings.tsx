import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import {
  errorText,
  FieldError,
  PageLoading,
  PermissionNotice,
  useSchoolContext,
} from "../shared";

interface SettingsData {
  passPercent: number;
  reportCardPrefix: string;
  includeRank: boolean;
  defaultGradeScaleId: string | null;
  hasGradeScale: boolean;
  scales: { id: string; name: string; isDefault: boolean }[];
  canManage: boolean;
}

export default function ExaminationSettings() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const data = useQuery(
    api.examinations.examSettings,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Examination settings.</h1>
          </div>
        </header>
        <PermissionNotice action="manage examination settings" />
      </>
    );
  }
  if (data === undefined || !organizationId || !schoolId) {
    return <PageLoading label="Loading examination settings…" />;
  }

  return (
    <SettingsForm
      organizationId={organizationId}
      schoolId={schoolId}
      data={data}
      gradeScalesHref={href("/app/school/examinations/grade-scales")}
    />
  );
}

function SettingsForm({
  organizationId,
  schoolId,
  data,
  gradeScalesHref,
}: {
  organizationId: Id<"organizations">;
  schoolId: Id<"schools">;
  data: SettingsData;
  gradeScalesHref: string;
}) {
  const update = useMutation(api.examinations.updateExamSettings);
  const [passPercent, setPassPercent] = useState(
    (data.passPercent / 100).toString(),
  );
  const [scaleId, setScaleId] = useState(data.defaultGradeScaleId ?? "");
  const [prefix, setPrefix] = useState(data.reportCardPrefix);
  const [includeRank, setIncludeRank] = useState(data.includeRank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fields, setFields] = useState<Record<string, string>>({});

  async function save() {
    setBusy(true);
    setError(undefined);
    setFields({});
    try {
      const value = Math.round(Number(passPercent) * 100);
      if (!Number.isInteger(value) || value < 0 || value > 10_000) {
        setError("Enter a pass percentage between 0 and 100.");
        setBusy(false);
        return;
      }
      await update({
        organizationId,
        schoolId,
        passPercent: value,
        defaultGradeScaleId: scaleId ? (scaleId as Id<"gradeScales">) : null,
        reportCardPrefix: prefix,
        includeRank,
      });
      toast.success("Examination settings saved.");
    } catch (caught) {
      const next = (caught as { data?: { fields?: Record<string, string> } }).data
        ?.fields;
      if (next) setFields(next);
      setError(errorText(caught, "Settings were not saved."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Examination settings.</h1>
          <p className="page-lead">
            Pass percentage applies to computed results. Report card numbers use
            the configured prefix and a concurrency-safe per-school sequence.
          </p>
        </div>
        <Link className="btn btn--secondary btn--sm" to={gradeScalesHref}>
          Grade scales
        </Link>
      </header>

      {!data.hasGradeScale ? (
        <div className="notice" role="status">
          <strong>No default grade scale.</strong> Results cannot be computed
          until a grade scale is created and set as default.
        </div>
      ) : null}

      <section className="panel" aria-label="Examination settings">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="settings-pass">Overall pass percentage</label>
            <input
              id="settings-pass"
              type="number"
              min={0}
              max={100}
              step="0.01"
              value={passPercent}
              onChange={(event) => setPassPercent(event.target.value)}
              disabled={!data.canManage}
              aria-invalid={Boolean(fields.passPercent)}
            />
            <FieldError message={fields.passPercent} />
          </div>
          <div className="field">
            <label htmlFor="settings-scale">Default grade scale</label>
            <select
              id="settings-scale"
              value={scaleId}
              onChange={(event) => setScaleId(event.target.value)}
              disabled={!data.canManage || data.scales.length === 0}
            >
              <option value="">No default</option>
              {data.scales.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                  {row.isDefault ? " (default)" : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="settings-prefix">Report card prefix</label>
            <input
              id="settings-prefix"
              value={prefix}
              onChange={(event) => setPrefix(event.target.value)}
              maxLength={8}
              disabled={!data.canManage}
              aria-invalid={Boolean(fields.reportCardPrefix)}
            />
            <FieldError message={fields.reportCardPrefix} />
          </div>
          <div className="field">
            <label>
              <input
                type="checkbox"
                checked={includeRank}
                onChange={(event) => setIncludeRank(event.target.checked)}
                disabled={!data.canManage}
                style={{ marginRight: "0.5rem" }}
              />
              Print class rank on report cards
            </label>
          </div>
        </div>

        <p className="cell-sub">
          Report card numbers look like <code>{prefix || "RC"}-000001</code>.
          Grades and ranks on issued cards never change when a scale is edited.
        </p>

        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="actions-row">
          {data.canManage ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy}
              onClick={save}
            >
              {busy ? "Saving…" : "Save settings"}
            </button>
          ) : (
            <p className="cell-sub">
              You have read-only access to examination settings.
            </p>
          )}
        </div>
      </section>
    </>
  );
}
