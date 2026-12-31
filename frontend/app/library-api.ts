import { listSkills, listVersions, listWorkspaceStatuses, manageWorkspaceSkill, selectLocalDirectory, uploadZip } from "@/generated/api-client";
import { t } from "@/i18n";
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
  archiveUrl?: string;
  archiveEtag?: string;
  archiveLastModified?: string;
  localPath?: string;
  contributionProjects?: { name: string; path: string }[];
  defaultVersion?: SkillVersion;
};

export type Facets = { categories?: string[]; sourceOptions?: { key: string; label: string }[]; tags?: string[] };
export type LibraryPage = { skills?: Skill[]; totalCount?: number; nextPageToken?: string };
export type SecurityFinding = {
  rule: string;
  severity: "high" | "medium" | "low" | string;
  path: string;
  line: number;
  summary: string;
  excerpt?: string;
};
export type Candidate = {
  path?: string;
  name: string;
  description?: string;
  problem?: string;
  treeId?: string;
  contentDigest?: string;
  disabled?: boolean;
  disabledReason?: string;
  readOnly?: boolean;
  source?: string;
  securityFindings?: SecurityFinding[];
};
export type ImportResult = { addedCount?: number; existingCount?: number; failures?: { path?: string; message: string }[] };

export const sourceNames: Record<string, string> = { folder: "本机目录", directory_upload: "本机目录", github: "GitHub", zip: "ZIP", zip_url: "ZIP 直链" };

export function isWebURL(value: string) {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    return Boolean(new URL(value).hostname);
  } catch {
    return false;
  }
}

export function sourceURL(skill: Skill) {
  return [skill.upstreamUrl, skill.repositoryUrl, skill.archiveUrl].map((value) => value?.trim() ?? "").find(isWebURL) || "";
}

export function sourceLabel(skill: Skill) {
  return skill.upstreamName?.trim()
    || skill.repositoryUrl?.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\/$/, "")
    || skill.upstreamUrl?.trim().replace(/^https?:\/\//i, "")
    || (skill.importKind ? sourceNames[skill.importKind] : "")
    || "未标注";
}

export function localizedSourceName(name: string) {
  if (name === "本机目录") return t("common.localDirectory");
  if (name === "ZIP 直链") return t("library.dialog.sourceArchiveUrl");
  if (name === "ZIP 文件") return t("source.zipFile");
  if (name === "未标注") return t("intake.unspecifiedSource");
  return name;
}

export function repositorySourceKey(repositoryUrl?: string): string | undefined {
  const trimmed = repositoryUrl?.trim();
  if (!trimmed) return undefined;
  const normalized = trimmed.toLowerCase().replace(/\/+$/, "").replace(/\.git$/, "");
  return `repo:${normalized}`;
}

export function isTimeoutError(error: unknown) {
  if (error instanceof Error) {
    if (error.name === "TimeoutError") return true;
    return /^HTTP (408|504)\b/.test(error.message.trim()) || /(timeout|timed out|deadline exceeded|检查超时|请求超时)/i.test(error.message);
  }
  if (typeof error === "string") {
    return /^HTTP (408|504)\b/.test(error.trim()) || /(timeout|timed out|deadline exceeded|检查超时|请求超时)/i.test(error);
  }
  return false;
}

export function isUsageRebuildRequiredError(error: unknown) {
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return /(usage_rebuild_required|rebuild.*history|手动重建历史统计)/i.test(text);
}

export function message(error: unknown) {
  if (!(error instanceof Error)) return t("error.generic");
  const text = error.message.trim();
  if (error.name === "TimeoutError" || /^HTTP (408|504)\b/.test(text)) return t("error.timeout");
  if (/^(?:HTTP 500(?: Internal Server Error)?|Internal Server Error)$/i.test(text)) return t("error.server");
  if (/^HTTP 50[23]\b/i.test(text) || (error instanceof TypeError && /fetch|network/i.test(text))) {
    return t("error.unreachable");
  }
  return text || t("error.generic");
}

export async function withRequestTimeout<T>(
  request: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 10_000,
  parent?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort(parent?.reason);
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException("The operation timed out.", "TimeoutError"));
  }, timeoutMs);
  if (parent?.aborted) {
    abort();
  } else {
    parent?.addEventListener("abort", abort, { once: true });
  }
  try {
    return await request(controller.signal);
  } catch (err) {
    if (timedOut && !parent?.aborted) {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    parent?.removeEventListener("abort", abort);
  }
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

export async function installWorkspaceSkill(directory: string, skill: Skill) {
  const { id: skillId, name: skillName, defaultVersion } = skill;
  if (!defaultVersion?.available || !defaultVersion.id) throw new Error(t("operation.defaultVersionUnavailable"));
  const versionId = defaultVersion.id;
  try {
    const result = await manageWorkspaceSkill<{ directory?: string }>({ action: "install", directory, skillId, versionId });
    const path = result.directory?.split("/").pop() || skillName;
    return { name: skillName, path, skill, existing: false };
  } catch (error) {
    // 忽略后端错误文案语言差异：直接探测目标目录是否存在；
    // 同名目录可能来自其他来源，只有关联、版本和文件内容全部一致才算已安装。
    if (skillName && !/[\\/]/.test(skillName) && !/^\.{1,2}$/.test(skillName)) {
      const result = await listWorkspaceStatuses<{ statuses?: { linked?: boolean; skillId?: string; targetVersionId?: string; state?: string; error?: string }[] }>({
        directories: [localCandidate(directory, skillName)],
      }).catch(() => undefined);
      const current = result?.statuses?.[0];
      if (current && !current.error) {
        if (current.linked && current.skillId === skillId && current.targetVersionId === versionId && current.state === "equal") {
          return { name: skillName, path: skillName, skill, existing: true };
        }
        throw new Error(t("operation.folderConflict", { name: skillName }));
      }
    }
    throw error;
  }
}

export function localCandidate(root: string, relative?: string) {
  if (!relative || relative === ".") return root;
  if (/^[/\\]/.test(relative) || /^[a-zA-Z]:[/\\]/.test(relative)) return relative;
  return root.replace(/[/\\]+$/, "") + "/" + relative;
}

export function tagsFrom(value: string) {
  return [...new Set(value.split(/[,，\n]/).map((tag) => tag.trim()).filter(Boolean))];
}

export function invalidateLibraryCache() {
  libraryNavigation.revision += 1;
  invalidateCache("skills:all");
  invalidateCache("facets:all");
}

export async function fetchAllSkills(signal?: AbortSignal, force = false) {
  const skills = await cachedFetch(
    "skills:all",
    async () => {
      const items: Skill[] = [];
      let pageToken = "";
      const seenTokens = new Set<string>();
      do {
        const result = await listSkills<LibraryPage>({ pageSize: 100, pageToken });
        items.push(...(result.skills ?? []));
        pageToken = result.nextPageToken ?? "";
        if (pageToken && seenTokens.has(pageToken)) {
          throw new Error(t("operation.skillListInterrupted"));
        }
        if (pageToken) seenTokens.add(pageToken);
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
  const seenTokens = new Set<string>();
  do {
    const result = await listVersions<{ versions?: SkillVersion[]; nextPageToken?: string }>({ skillId, pageSize: 100, pageToken }, { signal });
    versions.push(...(result.versions ?? []));
    pageToken = result.nextPageToken ?? "";
    if (pageToken && seenTokens.has(pageToken)) {
      throw new Error(t("operation.versionListInterrupted"));
    }
    if (pageToken) seenTokens.add(pageToken);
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
