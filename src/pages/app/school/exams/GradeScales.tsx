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
  StatusPill,
  useSchoolContext,
} from "../shared";
import { percentText } from "./exam-shared";

interface BandRow {
  grade: string;
  minPercent: string;
  maxPercent: string;
}

const DEFAULT_BANDS: BandRow[] = [
  { grade: "A", minPercent: "90", maxPercent: "100" },
  { grade: "B", minPercent: "75", maxPercent: "90" },
  { grade: "C", minPercent: "60", maxPercent: "75" },
  { grade: "D", minPercent: "33", maxPercent: "60" },
  { grade: "F", minPercent: "0", maxPercent: "33" },
];

export default function GradeScales() {
  const { organizationId, schoolId, can, href } = useSchoolContext();
  const data = useQuery(
    api.examinations.gradeScales,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );
  const create = useMutation(api.examinations.createGradeScale);
  const update = useMutation(api.examinations.updateGradeScale);

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("Standard scale");
  const [bands, setBands] = useState<BandRow[]>(DEFAULT_BANDS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [fields, setFields] = useState<Record<string, string>>({});

  if (!can("exam.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Examinations</p>
            <h1 className="page-title">Grade scales.</h1>
          </div>
        </header>
        <PermissionNotice action="view grade scales" />
      </>
    );
  }
  if (data === undefined) return <PageLoading label="Loading grade scales…" />;

  function setBand(index: number, patch: Partial<BandRow>) {
    setBands((current) =>
      current.map((row, position) =>
        position === index ? { ...row, ...patch } : row,
      ),
    );
  }

  async function submit() {
    if (!organizationId || !schoolId) return;
    setBusy(true);
    setError(undefined);
    setFields({});
    try {
      await create({
        organizationId,
        schoolId,
        name,
        isDefault: data?.items.length === 0,
        bands: bands.map((row) => ({
          grade: row.grade,
          minPercent: Math.round(Number(row.minPercent) * 100),
          maxPercent: Math.round(Number(row.maxPercent) * 100),
        })),
      });
      toast.success("Grade scale created.");
      setOpen(false);
    } catch (caught) {
      const next = (caught as { data?: { fields?: Record<string, string> } }).data
        ?.fields;
      if (next) setFields(next);
      setError(errorText(caught, "The grade scale was not saved."));
    } finally {
      setBusy(false);
    }
  }

  async function makeDefault(scaleId: Id<"gradeScales">) {
    if (!organizationId || !schoolId) return;
    try {
      await update({
        organizationId,
        schoolId,
        scaleId,
        isDefault: true,
        status: "active",
      });
      toast.success("Default grade scale updated.");
    } catch (caught) {
      toast.error(errorText(caught, "The scale was not updated."));
    }
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Examinations</p>
          <h1 className="page-title">Grade scales.</h1>
          <p className="page-lead">
            Bands must cover 0–100% with no gaps or overlaps. Results and report
            cards are graded with the default scale at the moment they are
            computed, so later changes never rewrite history.
          </p>
        </div>
        <div className="actions-row">
          <Link className="btn btn--secondary btn--sm" to={href("/app/school/examinations/types")}>
            Examination types
          </Link>
          {data.canManage ? (
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => setOpen((value) => !value)}
            >
              {open ? "Cancel" : "New scale"}
            </button>
          ) : null}
        </div>
      </header>

      {open && data.canManage ? (
        <section className="panel" aria-label="New grade scale" style={{ marginBottom: "1.5rem" }}>
          <h2 className="panel-title">New grade scale</h2>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="scale-name">Name</label>
              <input
                id="scale-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
              <FieldError message={fields.name} />
            </div>
          </div>
          <div className="table-wrap" style={{ marginTop: "1rem" }}>
            <table className="data-table">
              <caption className="sr-only">Grade bands</caption>
              <thead>
                <tr>
                  <th scope="col">Grade</th>
                  <th scope="col">From %</th>
                  <th scope="col">To %</th>
                </tr>
              </thead>
              <tbody>
                {bands.map((band, index) => (
                  <tr key={index}>
                    <td>
                      <input
                        aria-label={`Grade ${index + 1}`}
                        value={band.grade}
                        onChange={(event) => setBand(index, { grade: event.target.value })}
                        style={{ maxWidth: "6rem" }}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`Minimum percent for ${band.grade || index + 1}`}
                        type="number"
                        min={0}
                        max={100}
                        value={band.minPercent}
                        onChange={(event) =>
                          setBand(index, { minPercent: event.target.value })
                        }
                        style={{ maxWidth: "7rem" }}
                      />
                    </td>
                    <td>
                      <input
                        aria-label={`Maximum percent for ${band.grade || index + 1}`}
                        type="number"
                        min={0}
                        max={100}
                        value={band.maxPercent}
                        onChange={(event) =>
                          setBand(index, { maxPercent: event.target.value })
                        }
                        style={{ maxWidth: "7rem" }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="actions-row">
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() =>
                setBands((current) => [
                  ...current,
                  { grade: "", minPercent: "", maxPercent: "" },
                ])
              }
            >
              Add band
            </button>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              disabled={busy}
              onClick={submit}
            >
              {busy ? "Saving…" : "Save scale"}
            </button>
          </div>
          {fields.bands ? <p className="field-error">{fields.bands}</p> : null}
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
        </section>
      ) : null}

      {data.items.length === 0 ? (
        <div className="empty-state">
          <h2>No grade scales</h2>
          <p>
            Results cannot be computed until a default grade scale exists.
          </p>
        </div>
      ) : (
        <div className="overview-grid">
          {data.items.map((scale) => (
            <section key={scale.id} className="panel" aria-label={scale.name}>
              <div className="panel-head">
                <div>
                  <h2 className="panel-title">{scale.name}</h2>
                  <p className="panel-sub">
                    {scale.isDefault ? "Default scale" : "Alternate scale"} ·{" "}
                    <StatusPill status={scale.status} />
                  </p>
                </div>
                {data.canManage && !scale.isDefault && scale.status === "active" ? (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => makeDefault(scale.id)}
                  >
                    Make default
                  </button>
                ) : null}
              </div>
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">Bands for {scale.name}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Grade</th>
                      <th scope="col">Range</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scale.bands.map((band) => (
                      <tr key={band.grade}>
                        <td>{band.grade}</td>
                        <td>
                          {percentText(band.minPercent)} –{" "}
                          {percentText(band.maxPercent)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
