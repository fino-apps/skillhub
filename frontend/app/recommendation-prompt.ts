export type CustomSkillProposal = {
  suggestedName?: string;
  purpose?: string;
  keyRules?: string[];
  reason?: string;
  dismissed?: boolean;
};

export type ExistingSkillAssessment = {
  name: string;
  directory: string;
  verdict: "keep" | "remove" | "replace" | string;
  reason?: string;
  replacementSkillId?: string;
  replacementName?: string;
  dismissed?: boolean;
};

export function existingSkillKey(directory?: string, name?: string): string {
  const dir = (directory || "").trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const skill = (name || "").trim();
  if (!dir) return skill;
  if (!skill) return dir;
  return `${dir}/${skill}`;
}

export function relativeSkillDirectory(projectPath: string, directory: string): string {
  const root = workspaceProjectRoot(projectPath);
  const dir = normalizeProjectPath(directory);
  if (!root || !dir) return "";
  if (dir === root) return ".";
  const prefix = root === "/" ? "/" : `${root}/`;
  if (dir.startsWith(prefix)) return dir.slice(prefix.length);
  return dir;
}

const PROJECT_SKILL_SUBDIRS = [
  ".agents/skills",
  ".claude/skills",
  ".codex/skills",
  ".github/skills",
] as const;

const PROJECT_SKILL_SUFFIX = /\/\.(?:agents|claude|codex|github)\/skills$/;

export function normalizeProjectPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed === "/") return "/";
  return trimmed.replace(/\/+$/, "");
}

export function workspaceProjectRoot(workspacePath: string): string {
  const normalized = normalizeProjectPath(workspacePath);
  if (!normalized) return "";
  return normalized.replace(PROJECT_SKILL_SUFFIX, "") || "/";
}

export function projectRootOf(workspace: { path: string; projectRoot?: string }): string {
  return normalizeProjectPath(workspace.projectRoot || "") || workspaceProjectRoot(workspace.path);
}

export function directoriesOverlap(first: string, second: string): boolean {
  const normalize = (path: string) => {
    const parts: string[] = [];
    for (const part of path.trim().split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") parts.pop();
      else parts.push(part);
    }
    return `/${parts.join("/")}`;
  };
  if (!first.trim() || !second.trim()) return false;
  const a = normalize(first);
  const b = normalize(second);
  return a === b || a === "/" || b === "/" || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

export function projectSkillsSubdir(workspacePath?: string): string {
  const normalized = normalizeProjectPath(workspacePath || "");
  const matched = normalized.match(/\/(\.(?:agents|claude|codex|github)\/skills)$/);
  return matched?.[1] || ".agents/skills";
}

export function projectSkillDirectories(projectPath: string, extraDirectories: string[] = []): string[] {
  const root = workspaceProjectRoot(projectPath);
  if (!root) return [];
  const seen = new Set<string>();
  const dirs: string[] = [];
  const add = (dir: string) => {
    const normalized = normalizeProjectPath(dir);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    dirs.push(normalized);
  };
  for (const extra of extraDirectories) {
    add(extra);
  }
  const prefix = root === "/" ? "" : root;
  for (const subdir of PROJECT_SKILL_SUBDIRS) {
    add(`${prefix}/${subdir}`);
  }
  return dirs;
}

export function compactProjectPath(projectPath: string): string {
  const normalized = normalizeProjectPath(projectPath);
  if (!normalized) return "";
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length <= 3) return normalized;
  return `…/${parts.slice(-3).join("/")}`;
}

const PROMPT_PROJECT_PLACEHOLDER = "{{PROJECT_PATH}}";

export function formatRecommendationPrompt(template: string, projectPath?: string): string {
  if (!template) return "";
  const target = normalizeProjectPath(projectPath || "") || "当前工作区根目录（请填写绝对路径）";
  return template.split(PROMPT_PROJECT_PLACEHOLDER).join(target);
}

export function buildCustomSkillPrompt(projectPath: string, proposal: CustomSkillProposal, skillsSubdir = ".agents/skills"): string {
  const name = proposal.suggestedName?.trim() || "project-skill";
  const rules = (proposal.keyRules ?? []).filter(Boolean);
  const subdir = skillsSubdir.replace(/^\/+|\/+$/g, "") || ".agents/skills";
  const lines = [
    `请为项目 ${normalizeProjectPath(projectPath) || "当前项目"} 创建一份定制技能「${name}」，并写入该项目的 ${subdir}/${name}/SKILL.md：`,
  ];
  if (proposal.purpose) lines.push(`- 适用场景：${proposal.purpose}`);
  if (proposal.reason) lines.push(`- 定制背景：${proposal.reason}`);
  if (rules.length > 0) {
    lines.push("- 需包含的核心规范：");
    for (const rule of rules) {
      lines.push(`  - ${rule}`);
    }
  }
  lines.push("请遵循 SKILL.md 的 YAML front matter（含 name 与 description）规范，保持内容简洁可执行。");
  return lines.join("\n");
}
