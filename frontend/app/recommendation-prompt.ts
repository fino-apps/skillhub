export type CustomSkillProposal = {
  suggestedName?: string;
  purpose?: string;
  keyRules?: string[];
  reason?: string;
  dismissed?: boolean;
};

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

export function buildRecommendationPrompt(projectPath?: string): string {
  const target = normalizeProjectPath(projectPath || "");
  const pathLine = target
    ? `目标项目路径：${target}`
    : "目标项目路径：当前工作区根目录（请填写绝对路径）";

  return [
    "请分析当前项目的技术栈、目录结构与工程规范，并通过 SkillHub MCP 为该项目生成技能推荐方案：",
    pathLine,
    "1. 结合项目技术栈调用 search_skills 按关键词或分类检索本地 SkillHub 技能库（必要时可留空参数分页浏览补充），跳过项目现有技能目录中已安装的技能，挑选最适合本项目的已有技能（按 high/medium/low 标注优先级并说明理由）。",
    "2. 若本地库缺少某项关键能力，调用 search_discovery_skills 在 skills.sh 中检索真实存在的外部技能作为补充建议（不要编造外部链接）。",
    "3. 专属定制建议（可选，宁缺毋滥）：先检查项目现有技能目录（如 .agents/skills、.claude/skills 等）及 AGENTS.md/CLAUDE.md。仅当项目存在现有技能与通用技能均未覆盖、且值得沉淀为独立按场景触发 Skill（而非简单写在 AGENTS.md）的专属规范或流程时，才提出 1-3 个定制技能蓝图（名称、用途、核心规则要点）；若无需定制，请将 customProposals 留空（[]），不要勉强凑数，也不要重复推荐项目已有的技能。",
    "4. 调用 submit_project_recommendations 提交上述推荐方案。请勿在摘要或理由中写入任何密钥、凭据或敏感源码。",
  ].join("\n");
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
