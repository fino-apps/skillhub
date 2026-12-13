import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { exportLibrary, getGitHubUpdateSettings } from "@/generated/api-client";
import { normalizeGitHubSettings, type GitHubSettings } from "./github-update-types";
import { readWorkspaces, type WorkspaceState } from "./workspace-state";

const limit = 256 * 1024 * 1024;
export type AppPalette = "original" | "chatgpt" | "goland" | "absolutely" | "ayu" | "catppuccin" | "dracula" | "everforest" | "github" | "gruvbox" | "linear" | "lobster" | "oscurange" | "raycast" | "rose-pine" | "sentry" | "solarized" | "temple" | "tokyo-night" | "vercel" | "vscode-plus" | "xcode";
export const VALID_PALETTES: readonly AppPalette[] = ["original", "chatgpt", "goland", "absolutely", "ayu", "catppuccin", "dracula", "everforest", "github", "gruvbox", "linear", "lobster", "oscurange", "raycast", "rose-pine", "sentry", "solarized", "temple", "tokyo-night", "vercel", "vscode-plus", "xcode"];
export type AppSettings = { workspaces: WorkspaceState; theme: "light" | "dark" | null; palette?: AppPalette; githubUpdate?: GitHubSettings };

export async function downloadAppBackup() {
  const library = new Uint8Array(await (await exportLibrary({ includeWorkspaceLinks: true })).arrayBuffer());
  const savedTheme = localStorage.getItem("fino-theme");
  const rawPalette = localStorage.getItem("skillhub-palette");
  const savedPalette = rawPalette === "codex" ? "chatgpt" : rawPalette;
  const palette: AppPalette = savedPalette && (VALID_PALETTES as readonly string[]).includes(savedPalette) ? (savedPalette as AppPalette) : "original";
  const settings: AppSettings = { workspaces: readWorkspaces(), theme: savedTheme === "light" || savedTheme === "dark" ? savedTheme : null, palette, githubUpdate: normalizeGitHubSettings(await getGitHubUpdateSettings<GitHubSettings>()) };
  const archive = zipSync({ "library.zip": library, "settings.json": strToU8(JSON.stringify({ format: 1, ...settings })) }, { level: 0 });
  if (archive.length > limit) throw new Error("应用备份超过 256 MiB。");
  const url = URL.createObjectURL(new Blob([archive], { type: "application/zip" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `skillhub-app-backup-${new Date().toISOString().slice(0, 10)}.zip`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readAppBackup(file: File): Promise<{ library: File; settings: AppSettings }> {
  if (!file.size || file.size > limit) throw new Error("请选择不超过 256 MiB 的应用备份。");
  const names = new Set<string>();
  let total = 0;
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: (entry) => {
    if (!['library.zip', 'settings.json'].includes(entry.name) || names.has(entry.name) || entry.compression !== 0 || entry.size !== entry.originalSize) throw new Error("应用备份格式无效。");
    names.add(entry.name);
    total += entry.originalSize;
    if (total > limit || (entry.name === 'settings.json' && entry.originalSize > 1024 * 1024)) throw new Error("应用备份内容过大。");
    return true;
  } });
  if (names.size !== 2 || !entries['library.zip'] || !entries['settings.json']) throw new Error("请选择完整的 skillhub 应用备份。");
  const data = JSON.parse(strFromU8(entries['settings.json']));
  const workspaces = data?.workspaces;
  if (data?.format !== 1 || !workspaces || !Array.isArray(workspaces.items) || typeof workspaces.selected !== "string" ||
    !workspaces.items.every((item: any) => item && typeof item.id === "string" && typeof item.name === "string" && typeof item.path === "string" && (item.scope === "user" || item.scope === "project")) ||
    (data.theme !== null && data.theme !== "light" && data.theme !== "dark") ||
    (data.palette !== undefined && data.palette !== "codex" && !(VALID_PALETTES as readonly string[]).includes(data.palette))) throw new Error("应用备份中的设置无效。");
  const githubUpdate = data.githubUpdate;
  if (githubUpdate !== undefined && (!githubUpdate || typeof githubUpdate.enabled !== "boolean" || typeof githubUpdate.autoSave !== "boolean" || ![1, 24, 168].includes(githubUpdate.intervalHours))) throw new Error("应用备份中的更新设置无效。");
  return { library: new File([entries['library.zip']], "library.zip", { type: "application/zip" }), settings: { workspaces, theme: data.theme, palette: data.palette === "codex" ? "chatgpt" : data.palette, githubUpdate } };
}
