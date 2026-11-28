import { Link, useParams } from "react-router";
import SchoolExamMarksDetail from "../../school/exams/MarksDetail";
import { useSchoolContext } from "../../school/shared";
import { PortalEmpty } from "../shared";

/**
 * Faculty marks entry reuses the school examination workflow instead of a
 * second marks editor. That page validates exam.marks.entry, roster
 * enrollment and marks limits on the server for every save and transition.
 */
export default function FacultyMarksDetail() {
  const { id } = useParams();
  const { href, can } = useSchoolContext();

  if (!id) {
    return (
      <PortalEmpty
        title="Paper not selected"
        body="Open a paper from your marks-entry task list."
      />
    );
  }

  if (!can("exam.marks.entry")) {
    return (
      <>
        <PortalEmpty
          title="Marks entry is not available for your roles"
          body="Your school has not granted you marks-entry permission. Ask an administrator if you need it."
        />
        <div className="actions-row">
          <Link
            className="btn btn--secondary btn--sm"
            to={href("/app/faculty/marks")}
          >
            Back to my tasks
          </Link>
        </div>
      </>
    );
  }

  return <SchoolExamMarksDetail />;
}
