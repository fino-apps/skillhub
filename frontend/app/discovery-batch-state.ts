import { matchDiscoveryCandidates } from "./discovery-candidates";
import type { Candidate, Skill } from "./library-api";

export type DiscoverySkill = { id: string; name: string; source: string; installs: string | number };
export type BatchItem = { skill: DiscoverySkill; choice: string; done?: boolean; error?: string };
export type BatchGroup = { source: string; items: BatchItem[]; commit?: string; candidates?: Candidate[]; error?: string; added?: number; existing?: number; scanMs?: number; importMs?: number };
export type BatchStatus = "done" | "scan_failed" | "scan_pending" | "failed" | "duplicate" | "ready" | "unmatched" | "ambiguous" | "needs_choice";

export function duplicateChoices(group: BatchGroup): boolean {
  const choices = group.items.filter((item) => item.choice).map((item) => group.candidates?.[Number(item.choice) - 1]?.path ?? "");
  return group.items.some((item) => !item.done && item.choice) && new Set(choices).size !== choices.length;
}

export function itemStatus(group: BatchGroup, item: BatchItem, hasDuplicates?: boolean): BatchStatus {
  if (item.done) return "done";
  if (!group.commit) return group.error ? "scan_failed" : "scan_pending";
  if (item.error) return "failed";
  if (item.choice) return (hasDuplicates ?? duplicateChoices(group)) ? "duplicate" : "ready";
  const matches = matchDiscoveryCandidates(group.candidates ?? [], item.skill.id.slice(group.source.length + 1));
  return matches.length === 0 ? "unmatched" : matches.length > 1 ? "ambiguous" : "needs_choice";
}

export function statusCounts(groups: BatchGroup[]): Record<BatchStatus, number> {
  const counts: Record<BatchStatus, number> = { done: 0, scan_failed: 0, scan_pending: 0, failed: 0, duplicate: 0, ready: 0, unmatched: 0, ambiguous: 0, needs_choice: 0 };
  for (const group of groups) {
    const hasDuplicates = duplicateChoices(group);
    for (const item of group.items) counts[itemStatus(group, item, hasDuplicates)]++;
  }
  return counts;
}

export function isBatchComplete(groups: BatchGroup[]): boolean {
  let total = 0;
  for (const group of groups) {
    for (const item of group.items) {
      total++;
      if (!item.done) return false;
    }
  }
  return total > 0;
}

const normalizeGitHubRepo = (url: string) => {
  const match = url.trim().match(/^https?:\/\/github\.com\/([^/]+\/[^/?#]+)/i);
  return match ? match[1].replace(/\.git$/i, "").toLowerCase() : "";
};

export type InstalledDiscoveryIndex = {
  repos: Set<string>;
  skills: Map<string, string>;
};

export type DiscoveryInstalledMatch =
  | { kind: "skill"; skillId: string }
  | { kind: "repo" }
  | null;

export function buildInstalledDiscoveryIndex(skills: Skill[]): InstalledDiscoveryIndex {
  const repos = new Set<string>();
  const keys = new Map<string, string>();
  for (const skill of skills) {
    if (!skill.repositoryUrl) continue;
    const repo = normalizeGitHubRepo(skill.repositoryUrl);
    if (!repo) continue;
    repos.add(repo);
    const dir = (skill.repositoryPath ?? "").split("/").filter(Boolean).pop()?.toLowerCase();
    if (dir && !keys.has(`${repo}\n${dir}`)) keys.set(`${repo}\n${dir}`, skill.id);
    const name = skill.name.trim().toLowerCase();
    if (name && !keys.has(`${repo}\n${name}`)) keys.set(`${repo}\n${name}`, skill.id);
  }
  return { repos, skills: keys };
}

export function discoveryInstalledMatch(skill: DiscoverySkill, index: InstalledDiscoveryIndex): DiscoveryInstalledMatch {
  const repo = skill.source.trim().toLowerCase();
  if (!index.repos.has(repo)) return null;
  const slug = skill.id.startsWith(`${skill.source}/`) ? skill.id.slice(skill.source.length + 1).trim().toLowerCase() : "";
  if (slug) {
    const matched = index.skills.get(`${repo}\n${slug}`);
    if (matched) return { kind: "skill", skillId: matched };
  }
  const name = skill.name.trim().toLowerCase();
  if (name) {
    const matched = index.skills.get(`${repo}\n${name}`);
    if (matched) return { kind: "skill", skillId: matched };
  }
  return { kind: "repo" };
}

export function discoveryInstalledKind(skill: DiscoverySkill, index: InstalledDiscoveryIndex): "skill" | "repo" | null {
  return discoveryInstalledMatch(skill, index)?.kind ?? null;
}

const sourceKey = (url: string, path: string) => `${url.replace(/\.git\/?$/i, "").replace(/\/$/, "").toLowerCase()}\n${path || "."}`;

export function formatInstalls(value: number | string | undefined, locale = "zh-CN"): { label: string; exact?: string } {
  if (typeof value === "number" && Number.isFinite(value)) {
    const count = Math.max(0, value);
    const formatted = Math.round(count).toLocaleString(locale);
    const exact = locale === "en-US" ? `${formatted} installs` : `${formatted} 次安装`;
    if (count >= 1_000_000) return { label: `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`, exact };
    if (count >= 1_000) return { label: `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}K`, exact };
    return { label: String(Math.round(count)), exact };
  }
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return { label: "" };
  if (/^\d[\d,]*$/.test(raw)) {
    const parsed = Number(raw.replaceAll(",", ""));
    if (Number.isFinite(parsed)) return formatInstalls(parsed, locale);
  }
  return { label: raw };
}

export function reconcileGroups(groups: BatchGroup[], skills: Skill[]): BatchGroup[] {
  const found = new Set(skills.filter((skill) => skill.repositoryUrl).map((skill) => sourceKey(skill.repositoryUrl!, skill.repositoryPath ?? "")));
  return groups.map((group) => ({ ...group, items: group.items.map((item) => {
    if (!item.choice || !group.commit) return item;
    const candidate = group.candidates?.[Number(item.choice) - 1];
    if (!candidate) return item;
    const done = found.has(sourceKey(`https://github.com/${group.source}`, candidate.path ?? "")) && !item.error;
    return { ...item, done, error: done ? undefined : item.error };
  }) }));
}
