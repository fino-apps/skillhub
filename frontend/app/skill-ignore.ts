export const ignoredSkillDirs = new Set([
  ".git",
  "node_modules",
  ".venv",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
]);

export const ignoredSkillFiles = new Set([
  ".DS_Store",
  "Thumbs.db",
]);

export function ignoredSkillDirOf(filePath: string) {
  const parts = filePath.replace(/\\/g, "/").split("/");
  for (let i = 0; i < parts.length - 1; i++) {
    if (ignoredSkillDirs.has(parts[i])) return parts[i];
  }
  return "";
}
