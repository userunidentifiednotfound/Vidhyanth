import { Doc, Id } from "./_generated/dataModel";
import { schoolContext } from "./lib/school";
import { appError } from "./lib/errors";

export async function requireSubjectAllocatedToClass(
  ctx: Parameters<typeof schoolContext>[0],
  school: Doc<"schools">,
  classId: Id<"classes">,
  subjectId: Id<"subjects">,
): Promise<Doc<"subjectAllocations">> {
  const candidates = await ctx.db
    .query("subjectAllocations")
    .withIndex("by_school_subject", (q) => q.eq("schoolId", school._id))
    .collect();
  const alloc = candidates.find(
    (a) => a.classId === classId && a.subjectId === subjectId,
  );
  if (!alloc) {
    throw appError(
      "VALIDATION",
      "That subject is not mapped to that class.",
    );
  }
  return alloc;
}
