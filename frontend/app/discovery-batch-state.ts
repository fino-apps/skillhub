import { matchDiscoveryCandidates } from "./discovery-candidates";
import type { Candidate, Skill } from "./library-api";
import type { SkillVersion } from "./skill-version";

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

export async function reconcileGroups(groups: BatchGroup[], skills: Skill[], versions: (id: string, signal: AbortSignal) => Promise<SkillVersion[]>, signal: AbortSignal): Promise<BatchGroup[]> {
  const wanted = new Map<string, Set<string>>();
  for (const group of groups) for (const item of group.items) {
    if (!item.choice || !group.commit) continue;
    const candidate = group.candidates?.[Number(item.choice) - 1];
    if (!candidate) continue;
    const key = sourceKey(`https://github.com/${group.source}`, candidate.path ?? "");
    if (!wanted.has(key)) wanted.set(key, new Set());
    wanted.get(key)!.add(group.commit);
  }
  const found = new Set<string>();
  const checks = skills.filter((skill) => skill.repositoryUrl && wanted.has(sourceKey(skill.repositoryUrl, skill.repositoryPath ?? "")));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(3, checks.length) }, async () => {
    while (!signal.aborted && next < checks.length) {
      const skill = checks[next++];
      const key = sourceKey(skill.repositoryUrl!, skill.repositoryPath ?? "");
      const commits = wanted.get(key)!;
      const known = skill.defaultVersion?.commitSha;
      if (known && commits.has(known)) found.add(`${key}\n${known}`);
      if ([...commits].some((commit) => commit !== known)) {
        for (const version of await versions(skill.id, signal)) if (version.commitSha) found.add(`${key}\n${version.commitSha}`);
      }
    }
  }));
  if (signal.aborted) throw new DOMException("Aborted", "AbortError");
  return groups.map((group) => ({ ...group, items: group.items.map((item) => {
    if (!item.choice || !group.commit) return item;
    const candidate = group.candidates?.[Number(item.choice) - 1];
    if (!candidate) return item;
    const done = found.has(`${sourceKey(`https://github.com/${group.source}`, candidate.path ?? "")}\n${group.commit}`);
    return { ...item, done, error: done ? undefined : item.error };
  }) }));
}
