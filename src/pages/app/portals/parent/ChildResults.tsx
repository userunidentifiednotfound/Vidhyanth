import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useParams, useSearchParams } from "react-router";
import { PageLoading, formatDay, useSchoolContext } from "../../school/shared";
import { PortalEmpty, PortalHead, TabsNav, formatPercent } from "../shared";
import { childTabItems } from "./childNav";

export default function ParentChildResults() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const { studentId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const yearId = searchParams.get("year") ?? "";

  const data = useQuery(
    api.portals.parentChildResults,
    organizationId && schoolId && studentId
      ? {
          organizationId,
          schoolId,
          studentId: studentId as Id<"students">,
          ...(yearId ? { academicYearId: yearId as Id<"academicYears"> } : {}),
        }
      : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading results…" />;
  }

  return (
    <>
      <PortalHead
        eyebrow="Parent workspace"
        title="Examination results"
        lead="Published results only. Draft marks, review notes and unpublished results are never shown here."
      />

      <TabsNav items={childTabItems(href, studentId ?? "")} />

      {data.academicYears.length > 1 ? (
        <div className="field" style={{ maxWidth: "22rem" }}>
          <label htmlFor="parent-year-filter">Academic year</label>
          <select
            id="parent-year-filter"
            value={yearId}
            onChange={(event) =>
              setSearchParams((current) => {
                const next = new URLSearchParams(current);
                if (event.target.value) next.set("year", event.target.value);
                else next.delete("year");
                return next;
              })
            }
          >
            <option value="">All years</option>
            {data.academicYears.map((year) => (
              <option key={year.id} value={year.id}>
                {year.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      {data.items.length === 0 ? (
        <PortalEmpty
          title="No published results"
          body="Results appear here after your school publishes them for an examination."
        />
      ) : (
        data.items.map((result) => (
          <section key={result.examId}>
            <h2>
              {result.examName}{" "}
              <span className="muted-small">
                ({result.examCode} · {result.academicYearName})
              </span>
            </h2>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Subject</th>
                    <th scope="col">Marks</th>
                    <th scope="col">%</th>
                    <th scope="col">Grade</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {result.subjectResults.map((subject) => (
                    <tr key={subject.subjectName}>
                      <td>{subject.subjectName}</td>
                      <td>
                        {subject.marks} / {subject.maxMarks}
                      </td>
                      <td>{formatPercent(subject.percentage)}</td>
                      <td>{subject.grade}</td>
                      <td>
                        <span
                          className={`status-pill ${subject.passed ? "pass" : "fail"}`}
                        >
                          {subject.passed ? "pass" : "fail"}
                        </span>
                      </td>
                    </tr>
                  ))}
                  <tr>
                    <td>
                      <strong>Overall</strong>
                    </td>
                    <td>
                      <strong>
                        {result.totalMarks} / {result.totalMax}
                      </strong>
                    </td>
                    <td>
                      <strong>{formatPercent(result.percentage)}</strong>
                    </td>
                    <td>
                      <strong>{result.grade}</strong>
                    </td>
                    <td>
                      <span className={`status-pill ${result.resultStatus}`}>
                        {result.resultStatus}
                        {result.rank ? ` · rank ${result.rank}` : ""}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="muted-small">
              Examination window from {formatDay(result.examStartDate)}.
            </p>
          </section>
        ))
      )}
    </>
  );
}
