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

export function itemStatus(group: BatchGroup, item: BatchItem): BatchStatus {
  if (item.done) return "done";
  if (!group.commit) return group.error ? "scan_failed" : "scan_pending";
  if (item.error) return "failed";
  if (item.choice) return duplicateChoices(group) ? "duplicate" : "ready";
  const matches = matchDiscoveryCandidates(group.candidates ?? [], item.skill.id.slice(group.source.length + 1));
  return matches.length === 0 ? "unmatched" : matches.length > 1 ? "ambiguous" : "needs_choice";
}

export function statusCounts(groups: BatchGroup[]): Record<BatchStatus, number> {
  const counts: Record<BatchStatus, number> = { done: 0, scan_failed: 0, scan_pending: 0, failed: 0, duplicate: 0, ready: 0, unmatched: 0, ambiguous: 0, needs_choice: 0 };
  for (const group of groups) for (const item of group.items) counts[itemStatus(group, item)]++;
  return counts;
}

const sourceKey = (url: string, path: string) => `${url.replace(/\.git\/?$/i, "").replace(/\/$/, "").toLowerCase()}\n${path || "."}`;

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
