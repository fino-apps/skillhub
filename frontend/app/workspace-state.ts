import type { Dispatch, SetStateAction } from "react";

export type Workspace = { id: string; name: string; scope: "user" | "project"; path: string };
export type WorkspaceState = { items: Workspace[]; selected: string };
export type WorkspaceContext = { state: WorkspaceState; setState: Dispatch<SetStateAction<WorkspaceState>>; storageError: boolean };
export const storageKey = "skillhub-workspaces-v1";
export const workspaceNavigation: { workspaceId: string; scroll: number } = { workspaceId: "", scroll: 0 };
export const defaults: Workspace[] = [
  { id: "user-agents", name: "共享技能", scope: "user", path: "" },
  { id: "user-codex", name: "Codex 用户技能", scope: "user", path: "" },
  { id: "user-claude", name: "Claude 用户技能", scope: "user", path: "" },
];

export function readWorkspaces(): WorkspaceState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (saved && Array.isArray(saved.items)) {
      const items: Workspace[] = saved.items.filter((item: Workspace) => item && typeof item.id === "string" && typeof item.name === "string" && typeof item.path === "string" && (item.scope === "user" || item.scope === "project"));
      const legacy = items.find((item) => item.id === "user");
      const preserved = items.filter((item) => !defaults.some((entry) => entry.id === item.id) && item.id !== "user");
      if (legacy?.path) preserved.unshift({ ...legacy, name: "原用户目录" });
      const all = [...defaults.map((entry) => entry.id === "user-claude" ? { ...entry, path: items.find((item) => item.id === entry.id)?.path || "" } : entry), ...preserved];
      return { items: all, selected: all.some((item) => item.id === saved.selected) ? saved.selected : defaults[0].id };
    }
    const previous = JSON.parse(localStorage.getItem("skillhub-workspace-directories") || "{}");
    const items: Workspace[] = [...defaults];
    if (typeof previous.user === "string" && previous.user) items.push({ id: "user", name: "原用户目录", scope: "user", path: previous.user });
    if (typeof previous.project === "string" && previous.project) items.push({ id: "legacy-project", name: "项目工作区", scope: "project", path: previous.project });
    return { items, selected: defaults[0].id };
  } catch {
    return { items: defaults, selected: defaults[0].id };
  }
}

