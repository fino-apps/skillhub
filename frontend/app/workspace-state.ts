import type { Dispatch, SetStateAction } from "react";
import { isDemo } from "@/lib/config";

export type Workspace = { id: string; name: string; scope: "user" | "project"; path: string; extraDirectories?: string[]; projectRoot?: string; icon?: string; iconColor?: string };
export function workspaceDirectories(workspace: Workspace): string[] {
  return [workspace.path, ...(Array.isArray(workspace.extraDirectories) ? workspace.extraDirectories : [])].filter((path): path is string => typeof path === "string" && Boolean(path));
}
export function applyDetectedDirectory(workspace: Workspace | null, id: string, requestedPath: string, detectedPath: string): Workspace | null {
  if (!workspace || workspace.id !== id || (workspace.path.trim().replace(/\/+$/, "") || "/") !== requestedPath) return workspace;
  return { ...workspace, path: detectedPath };
}
export function workspaceRecoveryURL(workspace: Workspace, kind: "history" | "trash"): string {
  return `/workspace?${new URLSearchParams({ recover: kind, workspace: workspace.id, root: workspace.path })}`;
}
export type WorkspaceState = { items: Workspace[]; selected: string; presetsScanned?: boolean };
export type WorkspaceContext = { state: WorkspaceState; setState: Dispatch<SetStateAction<WorkspaceState>>; storageError: boolean; libraryRevision: number };
export const storageKey = isDemo ? "skillhub-demo-workspaces-v1" : "skillhub-workspaces-v1";
export const workspaceNavigation: { workspaceId: string; scroll: number; directory: string } = { workspaceId: "", scroll: 0, directory: "" };
export const defaults: Workspace[] = [
  { id: "user-agents", name: "共享技能", scope: "user", path: "" },
];

export type UserWorkspaceResult = { id: string; name: string; path: string; missing?: boolean; error?: string };

export function syncUserWorkspaces(state: WorkspaceState, results: UserWorkspaceResult[]): WorkspaceState {
  if (state.presetsScanned) return state;
  const paths = new Set(state.items.filter((item) => item.scope === "user").map((item) => item.path.replace(/\/+$/, "")));
  const ids = new Set(state.items.map((item) => item.id));
  const discovered: Workspace[] = results.filter((item) => item.id !== "user-agents" && !item.missing && !item.error && !paths.has(item.path.replace(/\/+$/, "")) && !ids.has(`auto-${item.id}`))
    .map((item) => ({ id: `auto-${item.id}`, name: item.name, scope: "user", path: item.path }));
  return { ...state, items: [...state.items, ...discovered], presetsScanned: true };
}

export function readWorkspaces(): WorkspaceState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (saved && Array.isArray(saved.items)) {
      const items: Workspace[] = saved.items.filter((item: Workspace) => item && typeof item.id === "string" && typeof item.name === "string" && typeof item.path === "string" && (item.scope === "user" || item.scope === "project"));
      const legacy = items.find((item) => item.id === "user");
      const preserved = items.filter((item) => !defaults.some((entry) => entry.id === item.id) && item.id !== "user" && (!["user-claude", "user-codex"].includes(item.id) || !!item.path));
      if (legacy?.path) preserved.unshift({ ...legacy, name: "原用户目录" });
      const all = [...defaults, ...preserved];
      return { items: all, selected: all.some((item) => item.id === saved.selected) ? saved.selected : defaults[0].id, presetsScanned: saved.presetsScanned === true };
    }
    if (isDemo) return { items: defaults, selected: defaults[0].id };
    const previous = JSON.parse(localStorage.getItem("skillhub-workspace-directories") || "{}");
    const items: Workspace[] = [...defaults];
    if (typeof previous.user === "string" && previous.user) items.push({ id: "user", name: "原用户目录", scope: "user", path: previous.user });
    if (typeof previous.project === "string" && previous.project) items.push({ id: "legacy-project", name: "项目工作区", scope: "project", path: previous.project });
    return { items, selected: defaults[0].id };
  } catch {
    return { items: defaults, selected: defaults[0].id };
  }
}

