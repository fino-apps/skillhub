export type DemoSkillVersion = {
  id: string;
  skillId: string;
  digest: string;
  contentDigest: string;
  available: boolean;
  createdAt: string;
  commitSha?: string;
  sourceRef?: string;
  description: string;
  files: Record<string, string>;
};

export type DemoSkill = {
  id: string;
  name: string;
  description: string;
  purpose: string;
  category: string;
  tags: string[];
  notes: string;
  importKind: string;
  upstreamName?: string;
  upstreamUrl?: string;
  repositoryUrl?: string;
  repositoryPath?: string;
  defaultVersionId: string;
  versions: DemoSkillVersion[];
  githubUpdate?: {
    skillId: string;
    policy: string;
    sourceRef: string;
    state: string;
    commitSha: string;
    latestCommitSha?: string;
    checkedAt?: string;
  };
};

export type DemoWorkspaceEntry = {
  directory: string;
  name: string;
  skillId?: string;
  versionId?: string;
  baseDigest?: string;
  workspaceDigest: string;
  state: "equal" | "library_changed" | "workspace_changed" | "both_changed" | "unlinked";
  libraryMatch?: "exact" | "name" | "";
  files: Record<string, string>;
  description: string;
};

export type DemoWorkspace = {
  id: string;
  name: string;
  scope: "user" | "project";
  path: string;
  entries: DemoWorkspaceEntry[];
};

export type DemoUpdateRecord = {
  id: string;
  directory: string;
  updatedAt: string;
  restored: boolean;
  previousFiles: Record<string, string>;
  previousVersionId: string;
};

export type DemoTrashItem = {
  path: string;
  name: string;
  originalPath: string;
  deletedAt: string;
  state: string;
  snapshotPath: string;
  files: Record<string, string>;
  description: string;
};

export type DemoState = {
  skills: DemoSkill[];
  workspaces: DemoWorkspace[];
  updates: DemoUpdateRecord[];
  trash: DemoTrashItem[];
};

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

const SKILLS_SEED: DemoSkill[] = [
  {
    id: "sk-pptx",
    name: "pptx",
    description: "创建、编辑和美化 PowerPoint 演示文稿，支持主题模板、版式检查与备注生成。",
    purpose: "制作 PPT、路演幻灯片与汇报材料",
    category: "办公效率",
    tags: ["演示文稿", "办公"],
    notes: "适合快速搭建结构清晰的汇报 Deck，并自动校验标题层级。",
    importKind: "github",
    upstreamName: "anthropics/skills",
    upstreamUrl: "https://github.com/anthropics/skills/tree/main/skills/pptx",
    repositoryUrl: "https://github.com/anthropics/skills",
    repositoryPath: "skills/pptx",
    defaultVersionId: "v-pptx-2",
    versions: [
      {
        id: "v-pptx-2",
        skillId: "sk-pptx",
        digest: "sha256:pptx2a91c0e8f4b2",
        contentDigest: "sha256:pptx2a91c0e8f4b2",
        available: true,
        createdAt: daysAgo(5),
        commitSha: "a91c0e8f4b2113d7",
        sourceRef: "main",
        description: "创建、编辑和美化 PowerPoint 演示文稿，支持主题模板、版式检查与备注生成。",
        files: {
          "SKILL.md": `---\nname: pptx\ndescription: 创建、编辑和美化 PowerPoint 演示文稿，支持主题模板、版式检查与备注生成。\n---\n\n# PPTX 演示文稿制作\n\n## 工作流\n1. 明确受众、页数与核心结论，先确认大纲。\n2. 统一配色、字号与留白（正文字号 ≥ 14pt）。\n3. 每页一个核心信息点，交付前检查边界溢出与备注。\n\n## 参考文件\n- \`templates/outline.md\`：10 页标准汇报大纲\n- \`scripts/check_slides.py\`：文本密度检查脚本\n`,
          "templates/outline.md": "# 10 页标准汇报大纲\n\n1. 封面\n2. 背景与目标\n3. 核心结论\n4. 现状数据\n5. 方案架构\n6. 执行计划\n7. 风险与预案\n8. 资源需求\n9. 下一步\n10. Q&A\n",
          "scripts/check_slides.py": "def check_word_count(slides: list[str], limit: int = 120) -> list[int]:\n    return [i + 1 for i, text in enumerate(slides) if len(text) > limit]\n",
        },
      },
      {
        id: "v-pptx-1",
        skillId: "sk-pptx",
        digest: "sha256:pptx103f7d22a1b0",
        contentDigest: "sha256:pptx103f7d22a1b0",
        available: true,
        createdAt: daysAgo(28),
        commitSha: "03f7d22a1b09c841",
        sourceRef: "main",
        description: "创建和编辑 PowerPoint 演示文稿的基础技能。",
        files: {
          "SKILL.md": "---\nname: pptx\ndescription: 创建和编辑 PowerPoint 演示文稿的基础技能。\n---\n\n# PPTX 演示文稿制作\n\n1. 输出大纲并确认页数。\n2. 生成演示文稿并保留清晰标题层级。\n",
        },
      },
    ],
  },
  {
    id: "sk-code-review",
    name: "code-review",
    description: "按风险等级审查代码改动，聚焦正确性、边界条件、性能隐患与可维护性。",
    purpose: "PR 代码审查与上线前风险排查",
    category: "开发工程",
    tags: ["代码审查", "PR"],
    notes: "Codex 工作区中的副本为旧版，可在「已安装」体验差异预览与一键更新。",
    importKind: "github",
    upstreamName: "vercel-labs/agent-skills",
    upstreamUrl: "https://github.com/vercel-labs/agent-skills/tree/main/skills/code-review",
    repositoryUrl: "https://github.com/vercel-labs/agent-skills",
    repositoryPath: "skills/code-review",
    defaultVersionId: "v-review-2",
    versions: [
      {
        id: "v-review-2",
        skillId: "sk-code-review",
        digest: "sha256:rev2f8e4c1d9a2b7",
        contentDigest: "sha256:rev2f8e4c1d9a2b7",
        available: true,
        createdAt: daysAgo(2),
        commitSha: "f8e4c1d9a2b76e11",
        sourceRef: "main",
        description: "按风险等级审查代码改动，聚焦正确性、边界条件、性能隐患与可维护性。",
        files: {
          "SKILL.md": "---\nname: code-review\ndescription: 按风险等级审查代码改动，聚焦正确性、边界条件、性能隐患与可维护性。\n---\n\n# Code Review\n\n1. **Blocker**：逻辑错误、并发竞态、数据丢失、权限越界。\n2. **Warning**：未处理的空值/错误、N+1 查询、兼容性破坏。\n3. **Suggestion**：命名清晰度、重复逻辑收敛、测试补全。\n",
        },
      },
      {
        id: "v-review-1",
        skillId: "sk-code-review",
        digest: "sha256:rev1b7a2c0e11d3f",
        contentDigest: "sha256:rev1b7a2c0e11d3f",
        available: true,
        createdAt: daysAgo(21),
        commitSha: "b7a2c0e11d3f9042",
        sourceRef: "main",
        description: "审查代码改动，聚焦逻辑正确性与代码风格。",
        files: {
          "SKILL.md": "---\nname: code-review\ndescription: 审查代码改动，聚焦逻辑正确性与代码风格。\n---\n\n# Code Review\n\n检查改动中的 bug、边界情况与代码可读性。\n",
        },
      },
    ],
    githubUpdate: {
      skillId: "sk-code-review",
      policy: "follow",
      sourceRef: "main",
      state: "available",
      commitSha: "f8e4c1d9a2b76e11",
      latestCommitSha: "c9d0a1e72b34f561",
      checkedAt: daysAgo(0),
    },
  },
  {
    id: "sk-pdf",
    name: "pdf",
    description: "提取 PDF 文本与表格、合并拆分页面、生成目录摘要并保留引用页码。",
    purpose: "整理 PDF、提取表格与批量合并",
    category: "办公效率",
    tags: ["PDF", "办公"],
    notes: "Codex 工作区中的 pdf 包含模拟本地修改，方便体验冲突保护。",
    importKind: "github",
    upstreamName: "anthropics/skills",
    upstreamUrl: "https://github.com/anthropics/skills/tree/main/skills/pdf",
    repositoryUrl: "https://github.com/anthropics/skills",
    repositoryPath: "skills/pdf",
    defaultVersionId: "v-pdf-1",
    versions: [
      {
        id: "v-pdf-1",
        skillId: "sk-pdf",
        digest: "sha256:pdf1c3d9e2f0a112",
        contentDigest: "sha256:pdf1c3d9e2f0a112",
        available: true,
        createdAt: daysAgo(14),
        commitSha: "c3d9e2f0a11284bb",
        sourceRef: "main",
        description: "提取 PDF 文本与表格、合并拆分页面、生成目录摘要并保留引用页码。",
        files: {
          "SKILL.md": "---\nname: pdf\ndescription: 提取 PDF 文本与表格、合并拆分页面、生成目录摘要并保留引用页码。\n---\n\n# PDF 文档处理\n\n- 引用原文数据时标注页码。\n- 表格提取优先保持行列对齐，扫描件提示先 OCR。\n",
        },
      },
    ],
  },
  {
    id: "sk-xlsx",
    name: "xlsx",
    description: "创建和分析电子表格，设计公式、数据透视汇总、异常值排查与图表。",
    purpose: "处理表格、编写公式与数据清洗",
    category: "办公效率",
    tags: ["Excel", "办公"],
    notes: "适合财务核对与报表自动化。",
    importKind: "github",
    upstreamName: "anthropics/skills",
    upstreamUrl: "https://github.com/anthropics/skills/tree/main/skills/xlsx",
    repositoryUrl: "https://github.com/anthropics/skills",
    repositoryPath: "skills/xlsx",
    defaultVersionId: "v-xlsx-1",
    versions: [
      {
        id: "v-xlsx-1",
        skillId: "sk-xlsx",
        digest: "sha256:xlsx19e0f2a1d3c4",
        contentDigest: "sha256:xlsx19e0f2a1d3c4",
        available: true,
        createdAt: daysAgo(12),
        commitSha: "9e0f2a1d3c4b7721",
        sourceRef: "main",
        description: "创建和分析电子表格，设计公式、数据透视汇总、异常值排查与图表。",
        files: {
          "SKILL.md": "---\nname: xlsx\ndescription: 创建和分析电子表格，设计公式、数据透视汇总、异常值排查与图表。\n---\n\n# XLSX 电子表格分析\n\n- 优先使用公式而非硬编码结果。\n- 交付前检查 `#REF!`、`#DIV/0!`、`#VALUE!` 错误。\n",
        },
      },
    ],
  },
  {
    id: "sk-frontend-design",
    name: "frontend-design",
    description: "设计兼具辨识度与可用性的 Web 界面，覆盖信息层级、配色排版与交互细节。",
    purpose: "设计网页、落地页与后台工作台界面",
    category: "设计与创意",
    tags: ["UI", "前端"],
    notes: "强调语义化颜色变量与紧凑清晰的布局。",
    importKind: "github",
    upstreamName: "anthropics/skills",
    upstreamUrl: "https://github.com/anthropics/skills/tree/main/skills/frontend-design",
    repositoryUrl: "https://github.com/anthropics/skills",
    repositoryPath: "skills/frontend-design",
    defaultVersionId: "v-fe-1",
    versions: [
      {
        id: "v-fe-1",
        skillId: "sk-frontend-design",
        digest: "sha256:fe1a4b2c9d8e7f60",
        contentDigest: "sha256:fe1a4b2c9d8e7f60",
        available: true,
        createdAt: daysAgo(9),
        commitSha: "a4b2c9d8e7f60123",
        sourceRef: "main",
        description: "设计兼具辨识度与可用性的 Web 界面，覆盖信息层级、配色排版与交互细节。",
        files: {
          "SKILL.md": "---\nname: frontend-design\ndescription: 设计兼具辨识度与可用性的 Web 界面，覆盖信息层级、配色排版与交互细节。\n---\n\n# Frontend Design\n\n- 先确定视觉层级与核心路径，再设计组件。\n- 使用 CSS 变量兼顾浅色与深色主题，保持留白节制。\n",
        },
      },
    ],
  },
  {
    id: "sk-prototype",
    name: "prototype",
    description: "快速构建可交互的功能原型，验证核心流程与状态切换再投入正式开发。",
    purpose: "产品原型验证与交互草图搭建",
    category: "设计与创意",
    tags: ["原型", "产品"],
    notes: "适合需求评审前验证主流程。",
    importKind: "github",
    upstreamName: "mattpocock/skills",
    upstreamUrl: "https://github.com/mattpocock/skills/tree/main/prototype",
    repositoryUrl: "https://github.com/mattpocock/skills",
    repositoryPath: "prototype",
    defaultVersionId: "v-proto-1",
    versions: [
      {
        id: "v-proto-1",
        skillId: "sk-prototype",
        digest: "sha256:pro1d2e3f4a5b6c7",
        contentDigest: "sha256:pro1d2e3f4a5b6c7",
        available: true,
        createdAt: daysAgo(6),
        commitSha: "d2e3f4a5b6c78901",
        sourceRef: "main",
        description: "快速构建可交互的功能原型，验证核心流程与状态切换再投入正式开发。",
        files: {
          "SKILL.md": "---\nname: prototype\ndescription: 快速构建可交互的功能原型，验证核心流程与状态切换再投入正式开发。\n---\n\n# Prototype\n\n聚焦最小可验证交互，优先跑通主路径、空状态与错误反馈。\n",
        },
      },
    ],
  },
  {
    id: "sk-weekly-report",
    name: "weekly-report",
    description: "根据提交记录、待办清单与会议纪要整理结构化工作周报和下周计划。",
    purpose: "写工作汇报、周报与月度总结",
    category: "写作与沟通",
    tags: ["周报", "办公"],
    notes: "支持按管理层/团队内部两种详略程度输出。",
    importKind: "folder",
    defaultVersionId: "v-weekly-1",
    versions: [
      {
        id: "v-weekly-1",
        skillId: "sk-weekly-report",
        digest: "sha256:wk1f0e9d8c7b6a54",
        contentDigest: "sha256:wk1f0e9d8c7b6a54",
        available: true,
        createdAt: daysAgo(18),
        description: "根据提交记录、待办清单与会议纪要整理结构化工作周报和下周计划。",
        files: {
          "SKILL.md": "---\nname: weekly-report\ndescription: 根据提交记录、待办清单与会议纪要整理结构化工作周报和下周计划。\n---\n\n# 工作周报整理\n\n1. **本周核心成果**（量化指标 + 影响）\n2. **进行中事项与风险**\n3. **下周计划**（按优先级排序）\n",
        },
      },
    ],
  },
  {
    id: "sk-sql-optimizer",
    name: "sql-optimizer",
    description: "分析慢查询执行计划，给出索引设计、SQL 改写与分页优化建议。",
    purpose: "数据库慢查询排查与索引优化",
    category: "开发工程",
    tags: ["SQL", "性能"],
    notes: "兼容 PostgreSQL、MySQL 与 SQLite。",
    importKind: "zip",
    defaultVersionId: "v-sql-1",
    versions: [
      {
        id: "v-sql-1",
        skillId: "sk-sql-optimizer",
        digest: "sha256:sql1c8b7a6f5e4d3",
        contentDigest: "sha256:sql1c8b7a6f5e4d3",
        available: true,
        createdAt: daysAgo(11),
        description: "分析慢查询执行计划，给出索引设计、SQL 改写与分页优化建议。",
        files: {
          "SKILL.md": "---\nname: sql-optimizer\ndescription: 分析慢查询执行计划，给出索引设计、SQL 改写与分页优化建议。\n---\n\n# SQL 优化助手\n\n1. 检查执行计划与全表扫描。\n2. 优先设计联合索引与覆盖索引。\n3. 深分页改用游标分页。\n",
        },
      },
    ],
  },
];

export const DISCOVERY_BOARD = [
  { id: "anthropics/skills/pptx", name: "pptx", source: "anthropics/skills", installs: 48200 },
  { id: "anthropics/skills/pdf", name: "pdf", source: "anthropics/skills", installs: 44150 },
  { id: "anthropics/skills/xlsx", name: "xlsx", source: "anthropics/skills", installs: 39800 },
  { id: "anthropics/skills/frontend-design", name: "frontend-design", source: "anthropics/skills", installs: 36400 },
  { id: "vercel-labs/agent-skills/code-review", name: "code-review", source: "vercel-labs/agent-skills", installs: 31900 },
  { id: "mattpocock/skills/prototype", name: "prototype", source: "mattpocock/skills", installs: 28750 },
  { id: "vercel-labs/agent-skills/react-best-practices", name: "react-best-practices", source: "vercel-labs/agent-skills", installs: 26300 },
  { id: "anthropics/skills/webapp-testing", name: "webapp-testing", source: "anthropics/skills", installs: 22910 },
];

export const DISCOVERY_TOPICS = [
  { id: "office", title: "办公效率", description: "演示文稿、电子表格、PDF 处理与周报生成。", detail: "包含 PPTX、XLSX、PDF 等高频办公技能", count: "24" },
  { id: "engineering", title: "开发工程", description: "代码审查、系统调试、性能优化与测试编写。", detail: "覆盖 React、Go、SQL 与安全检查", count: "48" },
  { id: "design", title: "设计与原型", description: "界面设计、交互原型与可用性评审。", detail: "帮助 AI 助手输出更有秩序的界面", count: "19" },
  { id: "writing", title: "写作与沟通", description: "技术文档、周报总结、营销文案与翻译润色。", detail: "让输出更贴近真实团队语境", count: "16" },
];

export const DISCOVERY_OFFICIAL = [
  { id: "anthropics", title: "anthropics", description: "skills", detail: "18", count: "605" },
  { id: "vercel-labs", title: "vercel-labs", description: "agent-skills", detail: "12", count: "148" },
  { id: "openai", title: "openai", description: "skills", detail: "15", count: "96" },
  { id: "mattpocock", title: "mattpocock", description: "skills", detail: "9", count: "42" },
];

export function createInitialDemoState(): DemoState {
  const skills: DemoSkill[] = structuredClone(SKILLS_SEED);
  const byId = new Map(skills.map((s) => [s.id, s]));
  const link = (wsPath: string, skillId: string, versionIdx = 0, state: DemoWorkspaceEntry["state"] = "equal", extraFiles?: Record<string, string>): DemoWorkspaceEntry => {
    const skill = byId.get(skillId)!;
    const ver = skill.versions[versionIdx];
    return {
      directory: `${wsPath}/${skill.name}`,
      name: skill.name,
      skillId: skill.id,
      versionId: ver.id,
      baseDigest: ver.digest,
      workspaceDigest: extraFiles ? "sha256:local-modified" : ver.digest,
      state,
      files: extraFiles ?? { ...ver.files },
      description: ver.description,
    };
  };

  const pdfSkill = byId.get("sk-pdf")!;
  const reviewOld = byId.get("sk-code-review")!.versions[1];
  const proto = byId.get("sk-prototype")!;

  return {
    skills,
    workspaces: [
      {
        id: "user-agents",
        name: "共享技能",
        scope: "user",
        path: "/demo-home/.agents/skills",
        entries: [
          link("/demo-home/.agents/skills", "sk-pptx"),
          link("/demo-home/.agents/skills", "sk-xlsx"),
        ],
      },
      {
        id: "codex",
        name: "Codex",
        scope: "user",
        path: "/demo-home/.codex/skills",
        entries: [
          link("/demo-home/.codex/skills", "sk-code-review", 1, "library_changed"),
          link("/demo-home/.codex/skills", "sk-pdf", 0, "workspace_changed", {
            "SKILL.md": `${pdfSkill.versions[0].files["SKILL.md"]}\n## 本地补充约定\n\n- 合同类 PDF 默认额外提取签字页与日期。\n`,
          }),
          link("/demo-home/.codex/skills", "sk-pptx"),
        ],
      },
      {
        id: "claude",
        name: "Claude Code",
        scope: "user",
        path: "/demo-home/.claude/skills",
        entries: [
          link("/demo-home/.claude/skills", "sk-frontend-design"),
          link("/demo-home/.claude/skills", "sk-weekly-report"),
          {
            directory: "/demo-home/.claude/skills/prototype",
            name: "prototype",
            workspaceDigest: proto.versions[0].digest,
            state: "unlinked",
            libraryMatch: "exact",
            files: { ...proto.versions[0].files },
            description: proto.description,
          },
        ],
      },
      {
        id: "demo-acme-web",
        name: "acme-web",
        scope: "project",
        path: "/demo-projects/acme-web",
        entries: [
          link("/demo-projects/acme-web", "sk-code-review"),
          link("/demo-projects/acme-web", "sk-frontend-design"),
        ],
      },
      {
        id: "demo-docs-site",
        name: "docs-site",
        scope: "project",
        path: "/demo-projects/docs-site",
        entries: [
          link("/demo-projects/docs-site", "sk-weekly-report"),
        ],
      },
    ],
    updates: [
      {
        id: "upd-demo-1",
        directory: "/demo-home/.codex/skills/code-review",
        updatedAt: daysAgo(3),
        restored: false,
        previousFiles: { ...reviewOld.files },
        previousVersionId: reviewOld.id,
      },
    ],
    trash: [
      {
        path: "/demo-home/.claude/skills/.trash/meeting-notes",
        name: "meeting-notes",
        originalPath: "/demo-home/.claude/skills/meeting-notes",
        deletedAt: daysAgo(4),
        state: "restorable",
        snapshotPath: "/demo-home/.claude/skills/.trash/meeting-notes",
        description: "整理会议纪要并提取行动项与负责人。",
        files: { "SKILL.md": "# 会议纪要整理\n\n提取关键决议、待办事项与截止时间。\n" },
      },
    ],
  };
}
