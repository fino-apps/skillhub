import { listSkills, listVersions, selectLocalDirectory, uploadZip } from "@/generated/api-client";
import { cachedFetch, invalidateCache } from "./request-cache";
import { apiRoutes } from "@/generated/api-routes";
import { config } from "@/lib/config";
import type { SkillVersion } from "./skill-version";

export type Skill = {
  id: string;
  name: string;
  description?: string;
  purpose?: string;
  category?: string;
  tags?: string[];
  notes?: string;
  importKind?: string;
  upstreamName?: string;
  upstreamUrl?: string;
  repositoryUrl?: string;
  repositoryPath?: string;
  localPath?: string;
  contributionProjects?: { name: string; path: string }[];
  defaultVersion?: SkillVersion;
};

export type Facets = { categories?: string[]; sourceOptions?: { key: string; label: string }[]; tags?: string[] };
export type LibraryPage = { skills?: Skill[]; totalCount?: number; nextPageToken?: string };
export type Candidate = { path?: string; name: string; description?: string; problem?: string; treeId?: string; contentDigest?: string };
export type ImportResult = { addedCount?: number; existingCount?: number; failures?: { path?: string; message: string }[] };

export const sourceNames: Record<string, string> = { folder: "本机目录", directory_upload: "本机目录", github: "GitHub", zip: "ZIP" };

export function isWebURL(value: string) {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    return Boolean(new URL(value).hostname);
  } catch {
    return false;
  }
}

export function sourceURL(skill: Skill) {
  return [skill.upstreamUrl, skill.repositoryUrl].map((value) => value?.trim() ?? "").find(isWebURL) || "";
}

export function sourceLabel(skill: Skill) {
  return skill.upstreamName?.trim()
    || skill.repositoryUrl?.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\/$/, "")
    || skill.upstreamUrl?.trim().replace(/^https?:\/\//i, "")
    || (skill.importKind ? sourceNames[skill.importKind] : "")
    || "未标注";
}

export function message(error: unknown) {
  if (!(error instanceof Error)) return "操作失败，请重试";
  const text = error.message.trim();
  if (error.name === "TimeoutError" || /^HTTP (408|504)\b/.test(text)) return "请求超时，请先刷新确认最新状态。";
  if (/^HTTP 50[23]\b/i.test(text) || (error instanceof TypeError && /fetch|network/i.test(text))) {
    return "暂时无法连接 skillhub，请确认应用正在运行后重试。";
  }
  return text || "操作失败，请重试";
}

const desktopPicker = import.meta.env.VITE_DESKTOP_DIRECTORY_PICKER;
const loopbackHosts = ["localhost", "127.0.0.1", "[::1]"];

export const canPickDirectory = desktopPicker === undefined
  ? import.meta.env.DEV && loopbackHosts.includes(window.location.hostname)
    && loopbackHosts.includes(new URL(config.apiBase || "/", window.location.href).hostname)
  : desktopPicker === "true";

export const backendDirectoryLabel = canPickDirectory ? "本机目录" : "后端目录（绝对路径）";

export async function pickDirectory() {
  const result = await selectLocalDirectory<{ path?: string }>();
  return result.path ?? "";
}

export function localCandidate(root: string, relative?: string) {
  return !relative || relative === "." ? root : root.replace(/[/\\]+$/, "") + "/" + relative;
}

export function tagsFrom(value: string) {
  return [...new Set(value.split(/[,，\n]/).map((tag) => tag.trim()).filter(Boolean))];
}

export function invalidateLibraryCache() {
  invalidateCache("skills:all");
  invalidateCache("facets:all");
}

export async function fetchAllSkills(signal?: AbortSignal, force = false) {
  const skills = await cachedFetch(
    "skills:all",
    async () => {
      const items: Skill[] = [];
      let pageToken = "";
      do {
        const result = await listSkills<LibraryPage>({ pageSize: 100, pageToken });
        items.push(...(result.skills ?? []));
        pageToken = result.nextPageToken ?? "";
      } while (pageToken);
      return items;
    },
    { ttlMs: 30_000, force },
  );
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  return skills;
}

export async function fetchAllVersions(skillId: string, signal?: AbortSignal) {
  const versions: SkillVersion[] = [];
  let pageToken = "";
  do {
    const result = await listVersions<{ versions?: SkillVersion[]; nextPageToken?: string }>({ skillId, pageSize: 100, pageToken }, { signal });
    versions.push(...(result.versions ?? []));
    pageToken = result.nextPageToken ?? "";
  } while (pageToken);
  return versions;
}

export function archiveURL(skillId: string, versionId: string) {
  const path = apiRoutes.downloadZip.path
    .replace("{skill_id}", encodeURIComponent(skillId))
    .replace("{version_id}", encodeURIComponent(versionId));
  const url = new URL(path, config.apiBase || window.location.origin);
  url.searchParams.set("includeRootDirectory", "true");
  return url.href;
}

export function stageZip(file: File) {
  return uploadZip<{ uploadId: string; skills?: Candidate[] }>({ file });
}

type ListSnapshot = { scope: string; skills: Skill[]; total: number; token: string; scroll: number; skillId: string; revision: number };
export const libraryNavigation: { returning: ListSnapshot | null; revision: number } = { returning: null, revision: 0 };
