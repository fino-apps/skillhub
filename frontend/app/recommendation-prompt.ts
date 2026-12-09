export type CustomSkillProposal = {
  suggestedName?: string;
  purpose?: string;
  keyRules?: string[];
  reason?: string;
  dismissed?: boolean;
};

export function normalizeProjectPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed === "/") return "/";
  return trimmed.replace(/\/+$/, "");
}

export function workspaceProjectRoot(workspacePath: string): string {
  const normalized = normalizeProjectPath(workspacePath);
  if (!normalized) return "";
  return normalized.replace(/\/\.agents\/skills$/, "") || "/";
}

export function buildRecommendationPrompt(projectPath?: string): string {
  const target = normalizeProjectPath(projectPath || "");
  const pathLine = target
    ? `目标项目路径：${target}`
    : "目标项目路径：当前工作区根目录（请填写绝对路径）";

  return [
    "请分析当前项目的技术栈、目录结构与工程规范，并通过 SkillHub MCP 为该项目生成技能推荐方案：",
    pathLine,
    "1. 调用 search_skills({}) 分页浏览我本地的 SkillHub 技能库，挑选最适合本项目的已有技能（按 high/medium/low 标注优先级并说明理由）。",
    "2. 若本地库缺少某项关键能力，调用 search_discovery_skills 在 skills.sh 中检索真实存在的外部技能作为补充建议（不要编造外部链接）。",
    "3. 若项目存在通用技能无法覆盖的专属规范，提出 1-3 个定制技能蓝图（名称、用途、核心规则要点）。",
    "4. 调用 submit_project_recommendations 提交上述推荐方案。请勿在摘要或理由中写入任何密钥、凭据或敏感源码。",
  ].join("\n");
}

export function buildCustomSkillPrompt(projectPath: string, proposal: CustomSkillProposal): string {
  const name = proposal.suggestedName?.trim() || "project-skill";
  const rules = (proposal.keyRules ?? []).filter(Boolean);
  const lines = [
    `请为项目 ${normalizeProjectPath(projectPath) || "当前项目"} 创建一份定制技能「${name}」，并写入该项目的 .agents/skills/${name}/SKILL.md：`,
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
