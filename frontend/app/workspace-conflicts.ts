import { t } from "@/i18n";
import { listUserWorkspaces, scanProject } from "@/generated/api-client";
import { directoriesOverlap, projectRootOf } from "./recommendation-prompt";
import { workspaceDirectories, type Workspace } from "./workspace-state";

export async function findWorkspaceConflict(item: Workspace, workspaces: Workspace[]) {
  const ownPaths = workspaceDirectories(item);
  let others = workspaces.filter((other) => other.id !== item.id);
  if (others.some((other) => other.id === "user-agents" && !other.path)) {
    const response = await listUserWorkspaces<{ workspaces?: { id: string; path?: string }[] }>({ sharedOnly: true });
    const shared = response.workspaces?.find((other) => other.id === "user-agents")?.path;
    if (shared) others = others.map((other) => other.id === "user-agents" ? { ...other, path: shared } : other);
  }
  const otherPaths = others.map(workspaceDirectories);
  const projectWorkspaces = others.filter((other) => other.scope === "project");
  const paths = [...ownPaths, ...otherPaths.flat()];
  const roots = item.scope === "project" ? [projectRootOf(item), ...projectWorkspaces.map(projectRootOf)] : [];
  const response = await scanProject<{ resolvedDirectories?: string[] }>({ projectPath: item.path, resolveDirectories: [...paths, ...roots] });
  const resolved = response.resolvedDirectories;
  if (!resolved || resolved.length !== paths.length + roots.length) throw new Error(t("workspace.directoryResolutionIncomplete"));

  const own = resolved.slice(0, ownPaths.length);
  if (own.some((dir, index) => own.slice(0, index).some((other) => directoriesOverlap(dir, other)))) {
    return { kind: "internal" as const };
  }
  let offset = ownPaths.length;
  for (let i = 0; i < others.length; i++) {
    const matches = resolved.slice(offset, offset + otherPaths[i].length);
    offset += matches.length;
    const rootIndex = projectWorkspaces.indexOf(others[i]);
    const matchIndex = matches.findIndex((path) => own.some((dir) => directoriesOverlap(path, dir)));
    if (matchIndex >= 0 || (item.scope === "project" && rootIndex >= 0 && resolved[paths.length] === resolved[paths.length + 1 + rootIndex])) {
      const exactIndex = matches.findIndex((path) => own.includes(path));
      return { kind: "workspace" as const, workspace: others[i], directory: exactIndex < 0 ? "" : otherPaths[i][exactIndex] };
    }
  }
  return null;
}
