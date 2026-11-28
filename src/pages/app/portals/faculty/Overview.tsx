import { api } from "@/convex/_generated/api";
import { useQuery } from "convex/react";
import { Link } from "react-router";
import {
  PageLoading,
  formatDay,
  useSchoolContext,
} from "../../school/shared";
import {
  PortalEmpty,
  PortalHead,
  UnavailableModule,
} from "../shared";

export default function FacultyOverview() {
  const { organizationId, schoolId, href } = useSchoolContext();
  const data = useQuery(
    api.portals.facultyOverview,
    organizationId && schoolId ? { organizationId, schoolId } : "skip",
  );

  if (!organizationId || !schoolId || data === undefined) {
    return <PageLoading label="Loading your faculty workspace…" />;
  }

  const sectionCount = data.classes.reduce(
    (sum, entry) => sum + entry.sections.length,
    0,
  );
  const studentCount = data.classes.reduce(
    (sum, entry) => sum + entry.studentCount,
    0,
  );

  return (
    <>
      <PortalHead
        eyebrow="Faculty workspace"
        title={data.schoolName}
        lead={`Signed in as ${data.roleLabels.join(", ") || "faculty"}${
          data.academicYearName ? ` · Academic year ${data.academicYearName}` : ""
        }.`}
      />

      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Assigned classes</span>
          </div>
          <p className="kpi-value">{data.classes.length}</p>
          <p className="kpi-sub">{sectionCount} section{sectionCount === 1 ? "" : "s"} · {studentCount} students</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Marks pending</span>
          </div>
          <p className="kpi-value">{data.pendingMarksCount}</p>
          <p className="kpi-sub">Papers in your classes not yet published</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Upcoming exams</span>
          </div>
          <p className="kpi-value">{data.upcomingExams.length}</p>
          <p className="kpi-sub">Scheduled in your classes</p>
        </div>
        <div className="kpi-card">
          <div className="kpi-head">
            <span className="kpi-title">Published exams</span>
          </div>
          <p className="kpi-value">{data.publishedExamCount}</p>
          <p className="kpi-sub">Results available for your classes</p>
        </div>
      </div>

      {!data.hasAssignments ? (
        <PortalEmpty
          title="No teaching assignments yet"
          body="Your school has not recorded class-teacher or subject assignments for you yet. Once an academic coordinator records your assignments, your classes, students and marks-entry tasks appear here."
        />
      ) : (
        <>
          <section>
            <div className="section-head">
              <h2>Your classes</h2>
              <Link className="table-action" to={href("/app/faculty/classes")}>
                View all
              </Link>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Class</th>
                    <th scope="col">Sections</th>
                    <th scope="col">Subjects</th>
                    <th scope="col">Students</th>
                  </tr>
                </thead>
                <tbody>
                  {data.classes.map((entry) => (
                    <tr key={entry.classId}>
                      <td>
                        <Link to={href(`/app/faculty/classes/${entry.classId}`)}>
                          {entry.className}
                        </Link>
                      </td>
                      <td>
                        {entry.sections
                          .map((section) => section.sectionName)
                          .join(", ") || "—"}
                      </td>
                      <td>{entry.subjects.join(", ") || "—"}</td>
                      <td>{entry.studentCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <div className="section-head">
              <h2>Marks entry</h2>
              {data.canEnterMarks ? (
                <Link className="table-action" to={href("/app/faculty/marks")}>
                  All tasks
                </Link>
              ) : null}
            </div>
            {data.marksTasks.length === 0 ? (
              <PortalEmpty
                title="Nothing pending"
                body="No papers in your classes are waiting for marks entry right now."
              />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Examination</th>
                      <th scope="col">Class</th>
                      <th scope="col">Subject</th>
                      <th scope="col">Date</th>
                      <th scope="col">Status</th>
                      <th scope="col" aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {data.marksTasks.map((task) => (
                      <tr key={task.examSubjectId}>
                        <td>{task.examName}</td>
                        <td>{task.className}</td>
                        <td>{task.subjectName}</td>
                        <td>{formatDay(task.examDate)}</td>
                        <td>
                          <span className={`status-pill ${task.marksStatus}`}>
                            {task.marksStatus.replace(/_/g, " ")}
                          </span>
                        </td>
                        <td>
                          {data.canEnterMarks ? (
                            <Link
                              className="table-action"
                              to={href(
                                `/app/faculty/marks/${task.examSubjectId}`,
                              )}
                            >
                              Open
                            </Link>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section>
            <h2>Examinations in your classes</h2>
            {data.upcomingExams.length === 0 ? (
              <PortalEmpty
                title="No upcoming examinations"
                body="No examinations are scheduled for your classes at the moment."
              />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Examination</th>
                      <th scope="col">Window</th>
                      <th scope="col">Status</th>
                      <th scope="col" aria-label="Actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {data.upcomingExams.map((exam) => (
                      <tr key={exam.id}>
                        <td>
                          {exam.name}{" "}
                          <span className="muted-small">({exam.code})</span>
                        </td>
                        <td>
                          {formatDay(exam.startDate)} – {formatDay(exam.endDate)}
                        </td>
                        <td>
                          <span className={`status-pill ${exam.status}`}>
                            {exam.status}
                          </span>
                        </td>
                        <td>
                          <Link
                            className="table-action"
                            to={href(`/app/faculty/examinations/${exam.id}`)}
                          >
                            Papers
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      <UnavailableModule name="Timetable and attendance" />
    </>
  );
}
