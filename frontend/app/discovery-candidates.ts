export function matchDiscoveryCandidates<T extends { name: string; path?: string }>(items: T[], skillId: string): T[] {
  const target = skillId.trim().toLowerCase();
  if (!target) return [];
  return items.filter((item) => {
    const directory = (item.path ?? "").split("/").filter(Boolean).pop()?.toLowerCase();
    return directory === target || item.name.trim().toLowerCase() === target;
  });
}
