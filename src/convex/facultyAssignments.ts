import { Doc, Id } from "./_generated/dataModel";
import { schoolContext } from "./lib/school";

/**
 * Faculty assignment CRUD is intentionally separate from staff employment and role
 * grants. Creating an assignment does NOT grant the `hod` role — that is done
 * through RBAC only.
 */

// TODO(ACADEMIC): faculty assignment CRUD is still missing (B-02). Build it on the
// shared academics helpers — requireClassOfYear, requireSectionOfClass,
// requireSubjectMappedToClass, requireTermOfYear and requireYearOfSchool — once
// they are exported from ./academics.

export async function computeWorkloadForAssignment(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  _assignmentId: Id<"facultyAssignments">,
  year: Doc<"academicYears">,
  term: Doc<"terms">,
  cls: Doc<"classes">,
  sectionId: Id<"sections"> | null,
  subjectId: Id<"subjects">,
): Promise<{
  totalPeriods: number;
  activeCount: number;
  scopes: Array<{
    classId: Id<"classes">;
    className: string;
    sectionId: Id<"sections"> | null;
    sectionName: string | null;
    subjectId: Id<"subjects">;
    subjectName: string;
  }>;
}> {
  const sectionName =
    sectionId != null
      ? (await ctx.db.get(sectionId))?.name ?? null
      : null;
  const subject = await ctx.db.get(subjectId);
  return {
    totalPeriods: 0,
    activeCount: 0,
    scopes: [
      {
        classId: cls._id,
        className: cls.name,
        sectionId,
        sectionName,
        subjectId,
        subjectName: subject?.name ?? "",
      },
    ],
  };
}
