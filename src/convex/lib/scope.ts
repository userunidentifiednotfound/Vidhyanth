import { Doc } from "../_generated/dataModel";
import type { ScopeRequest } from "./authz";

/** The exact scope a membership row is allowed to authorize. */
export function membershipScopeOf(
  membership: Doc<"memberships">,
): ScopeRequest {
  return {
    ...(membership.organizationId
      ? { organizationId: membership.organizationId }
      : {}),
    ...(membership.schoolId ? { schoolId: membership.schoolId } : {}),
    ...(membership.branchId ? { branchId: membership.branchId } : {}),
  };
}
