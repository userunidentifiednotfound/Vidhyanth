import { api } from "@/convex/_generated/api";
import { Id } from "@/convex/_generated/dataModel";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useSearchParams } from "react-router";

export type WorkspaceList = FunctionReturnType<typeof api.tenancy.myWorkspaces>;
export type WorkspaceView = WorkspaceList["workspaces"][number];
export type ResolvedWorkspace = FunctionReturnType<
  typeof api.tenancy.resolveWorkspace
>;

export interface AppOutletContext {
  workspace: WorkspaceView;
  access: ResolvedWorkspace;
  buildHref: (workspace: WorkspaceView) => string;
}

/** Canonical URL for a workspace. The server revalidates every parameter. */
export function workspaceHref(workspace: WorkspaceView): string {
  if (workspace.scope === "platform") return "/app?context=platform";
  const params = new URLSearchParams();
  if (workspace.organizationId) params.set("org", workspace.organizationId);
  if (workspace.schoolId) params.set("school", workspace.schoolId);
  if (workspace.branchId) params.set("branch", workspace.branchId);
  return `/app?${params.toString()}`;
}

export function useWorkspace() {
  const [searchParams] = useSearchParams();
  const data = useQuery(api.tenancy.myWorkspaces);

  const requestedOrg = searchParams.get("org");
  const requestedSchool = searchParams.get("school");
  const requestedBranch = searchParams.get("branch");
  const isPlatform = searchParams.get("context") === "platform";
  const hasSelection = Boolean(
    requestedOrg || requestedSchool || requestedBranch || isPlatform,
  );

  const active = data?.workspaces.find((workspace) => {
    if (isPlatform) return workspace.scope === "platform";
    if (!requestedOrg) return false;
    if (workspace.organizationId !== requestedOrg) return false;
    if (requestedSchool && workspace.schoolId !== requestedSchool) return false;
    if (requestedBranch && workspace.branchId !== requestedBranch) return false;
    if (!requestedSchool) return workspace.schoolId === null || !requestedOrg;
    return true;
  });

  const shouldResolve = Boolean(active) && hasSelection;

  const access = useQuery(
    api.tenancy.resolveWorkspace,
    shouldResolve && active
      ? {
          ...(active.organizationId
            ? { organizationId: active.organizationId as Id<"organizations"> }
            : {}),
          ...(active.schoolId
            ? { schoolId: active.schoolId as Id<"schools"> }
            : {}),
          ...(active.branchId
            ? { branchId: active.branchId as Id<"branches"> }
            : {}),
        }
      : "skip",
  );

  return {
    data,
    workspaces: data?.workspaces ?? [],
    active: active ?? null,
    access,
    hasSelection,
    selectionValid: Boolean(active),
    isLoading: data === undefined || (shouldResolve && access === undefined),
    buildHref: workspaceHref,
  };
}
