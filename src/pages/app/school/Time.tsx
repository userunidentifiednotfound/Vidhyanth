import { PermissionNotice, useSchoolContext } from "./shared";

export default function SchoolTimetable() {
  const { organizationId, schoolId, can } = useSchoolContext();
  if (!organizationId || !schoolId) return null;

  if (!can("timetable.read")) {
    return (
      <>
        <header className="page-head">
          <div>
            <p className="page-eyebrow">Academic planning</p>
            <h1 className="page-title">Timetable.</h1>
          </div>
        </header>
        <PermissionNotice action="view the timetable" />
      </>
    );
  }

  return (
    <>
      <header className="page-head">
        <div>
          <p className="page-eyebrow">Academic planning</p>
          <h1 className="page-title">Timetable.</h1>
          <p className="page-lead">
            Timetable building, validation and publication belong to the
            academic planning workspace.
          </p>
        </div>
      </header>
      <div className="empty-state">
        <h2>The timetable editor is not wired up yet</h2>
        <p>
          Drafting, validation and publication are available on the server.
          The editor that drives them has not been built into this workspace,
          so there is nothing to show on this page yet.
        </p>
      </div>
    </>
  );
}
