export function matchDiscoveryCandidates<T extends { name: string; path?: string }>(items: T[], skillId: string): T[] {
  const target = skillId.trim().toLowerCase();
  if (!target) return [];
  return items.filter((item) => {
    const directory = (item.path ?? "").split("/").filter(Boolean).pop()?.toLowerCase();
    return directory === target || item.name.trim().toLowerCase() === target;
  });
}

export function chooseDiscoveryCandidate<T extends { name: string; path?: string; problem?: string; treeId?: string }>(items: T[], skillId: string): T | undefined {
  const matches = matchDiscoveryCandidates(items, skillId);
  if (matches.length === 1) return matches[0].problem ? undefined : matches[0];
  if (!matches.length || matches.some((item) => item.problem || !item.treeId || item.treeId !== matches[0].treeId)) return undefined;
  return [...matches].sort((a, b) => {
    const rank = (path: string) => path.startsWith("skills/") ? 0 : path.startsWith(".agents/skills/") ? 1 : 2;
    return rank(a.path ?? "") - rank(b.path ?? "") || (a.path ?? "").localeCompare(b.path ?? "");
  })[0];
}
