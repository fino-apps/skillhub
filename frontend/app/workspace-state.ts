import type { Dispatch, SetStateAction } from "react";
import { createWorkspace, deleteWorkspace, listWorkspaces, replaceWorkspaces, updateWorkspace } from "@/generated/api-client";
import { isDemo } from "@/lib/config";

export type Workspace = {
  id: string;
  name: string;
  scope: "user" | "project";
  path: string;
  extraDirectories?: string[];
  projectRoot?: string;
  icon?: string;
  iconColor?: string;
};

type WorkspaceViewDTO = {
  id?: string;
  name?: string;
  scope?: string;
  path?: string;
  extraDirectories?: string[];
  projectRoot?: string;
  icon?: string;
  iconColor?: string;
  sortOrder?: number;
};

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
const selectedWorkspaceKey = "skillhub-selected-workspace";
export const storageKey = "skillhub-demo-workspaces-v1";
export const workspaceNavigation: { workspaceId: string; scroll: number; directory: string } = { workspaceId: "", scroll: 0, directory: "" };
export const defaults: Workspace[] = [
  { id: "user-agents", name: "共享技能", scope: "user", path: "" },
];

export type UserWorkspaceResult = { id: string; name: string; path: string; missing?: boolean; error?: string };

export function discoverPresetWorkspaces(results: UserWorkspaceResult[]): Workspace[] {
  const discovered: Workspace[] = results
    .filter((item) => item.id !== "user-agents" && !item.missing && !item.error && item.path)
    .map((item) => ({ id: `auto-${item.id}`, name: item.name, scope: "user", path: item.path }));
  return [...defaults, ...discovered];
}

export function readSelectedWorkspace(): string {
  try {
    return localStorage.getItem(selectedWorkspaceKey) || defaults[0].id;
  } catch {
    return defaults[0].id;
  }
}

export function writeSelectedWorkspace(id: string): void {
  try {
    localStorage.setItem(selectedWorkspaceKey, id);
  } catch {
    /* Storage may be unavailable. */
  }
}

export function readWorkspaces(): WorkspaceState {
  if (!isDemo) {
    return { items: defaults, selected: readSelectedWorkspace(), presetsScanned: true };
  }
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (saved && Array.isArray(saved.items)) {
      const items: Workspace[] = saved.items.filter((item: Workspace) => item && typeof item.id === "string" && typeof item.name === "string" && typeof item.path === "string" && (item.scope === "user" || item.scope === "project"));
      const preserved = items.filter((item) => !defaults.some((entry) => entry.id === item.id));
      const all = [...defaults, ...preserved];
      return { items: all, selected: all.some((item) => item.id === saved.selected) ? saved.selected : defaults[0].id, presetsScanned: saved.presetsScanned === true };
    }
  } catch {
    /* Fall back to defaults. */
  }
  return { items: defaults, selected: defaults[0].id, presetsScanned: true };
}

function fromWorkspaceView(view: WorkspaceViewDTO): Workspace | null {
  if (!view.id || !view.name || (view.scope !== "user" && view.scope !== "project")) return null;
  const workspace: Workspace = {
    id: view.id,
    name: view.name,
    scope: view.scope,
    path: view.path ?? "",
  };
  if (Array.isArray(view.extraDirectories) && view.extraDirectories.length > 0) workspace.extraDirectories = view.extraDirectories;
  if (view.projectRoot) workspace.projectRoot = view.projectRoot;
  if (view.icon) workspace.icon = view.icon;
  if (view.iconColor) workspace.iconColor = view.iconColor;
  return workspace;
}

function toWorkspacePayload(workspace: Workspace, sortOrder?: number) {
  return {
    id: workspace.id,
    name: workspace.name,
    scope: workspace.scope,
    path: workspace.path,
    extraDirectories: workspace.extraDirectories ?? [],
    projectRoot: workspace.projectRoot ?? "",
    icon: workspace.icon ?? "",
    iconColor: workspace.iconColor ?? "",
    sortOrder: sortOrder ?? 0,
  };
}

export async function fetchWorkspaces(options?: { signal?: AbortSignal }): Promise<Workspace[]> {
  if (isDemo) return readWorkspaces().items;
  const response = await listWorkspaces<{ items?: WorkspaceViewDTO[] }>({}, options);
  return (response.items ?? []).map(fromWorkspaceView).filter((item): item is Workspace => item !== null);
}

export async function persistCreateWorkspace(workspace: Workspace, sortOrder = 0): Promise<Workspace> {
  if (isDemo) return workspace;
  const saved = await createWorkspace<WorkspaceViewDTO>(toWorkspacePayload(workspace, sortOrder));
  return fromWorkspaceView(saved) ?? workspace;
}

export async function persistUpdateWorkspace(workspace: Workspace, sortOrder = 0): Promise<Workspace> {
  if (isDemo) return workspace;
  const saved = await updateWorkspace<WorkspaceViewDTO>(toWorkspacePayload(workspace, sortOrder));
  return fromWorkspaceView(saved) ?? workspace;
}

export async function persistDeleteWorkspace(id: string): Promise<void> {
  if (isDemo) return;
  await deleteWorkspace({ id });
}

export async function persistReplaceWorkspaces(items: Workspace[]): Promise<Workspace[]> {
  if (isDemo) return items;
  const response = await replaceWorkspaces<{ items?: WorkspaceViewDTO[] }>({
    items: items.map((item, index) => toWorkspacePayload(item, index)),
  });
  return (response.items ?? []).map(fromWorkspaceView).filter((item): item is Workspace => item !== null);
}
