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
    description: "Create, edit, and polish PowerPoint decks with theme templates, layout checks, and speaker notes.",
    purpose: "Build presentations, pitch decks, and status slides",
    category: "Office & Productivity",
    tags: ["Presentations", "Office"],
    notes: "Great for structuring crisp presentation decks and validating heading hierarchy.",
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
        description: "Create, edit, and polish PowerPoint decks with theme templates, layout checks, and speaker notes.",
        files: {
          "SKILL.md": `---\nname: pptx\ndescription: Create, edit, and polish PowerPoint decks with theme templates, layout checks, and speaker notes.\n---\n\n# PPTX Presentations\n\n## Workflow\n1. Confirm audience, slide count, and key takeaway before drafting the outline.\n2. Keep palette, font sizes, and whitespace consistent (body text ≥ 14pt).\n3. One main point per slide; verify overflow and speaker notes before delivery.\n\n## References\n- \`templates/outline.md\`: 10-slide standard report outline\n- \`scripts/check_slides.py\`: Slide text density checker\n`,
          "templates/outline.md": "# 10-Slide Standard Report Outline\n\n1. Cover\n2. Context & Goals\n3. Key Takeaways\n4. Current Data\n5. Architecture\n6. Execution Plan\n7. Risks & Mitigations\n8. Resource Needs\n9. Next Steps\n10. Q&A\n",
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
        description: "Core skill for creating and editing PowerPoint presentations.",
        files: {
          "SKILL.md": "---\nname: pptx\ndescription: Core skill for creating and editing PowerPoint presentations.\n---\n\n# PPTX Presentations\n\n1. Draft an outline and confirm slide count.\n2. Generate slides with clear heading hierarchy.\n",
        },
      },
    ],
  },
  {
    id: "sk-code-review",
    name: "code-review",
    description: "Review code changes by risk level, focusing on correctness, edge cases, performance, and maintainability.",
    purpose: "PR code review and pre-release risk checks",
    category: "Engineering",
    tags: ["Code Review", "PR"],
    notes: "The copy in the Codex workspace is outdated—try diff preview and one-click update under Installed.",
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
        description: "Review code changes by risk level, focusing on correctness, edge cases, performance, and maintainability.",
        files: {
          "SKILL.md": "---\nname: code-review\ndescription: Review code changes by risk level, focusing on correctness, edge cases, performance, and maintainability.\n---\n\n# Code Review\n\n1. **Blocker**: Logic bugs, race conditions, data loss, permission bypasses.\n2. **Warning**: Unhandled nulls/errors, N+1 queries, breaking changes.\n3. **Suggestion**: Naming clarity, deduplication, missing tests.\n",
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
        description: "Review code changes focusing on logic correctness and style.",
        files: {
          "SKILL.md": "---\nname: code-review\ndescription: Review code changes focusing on logic correctness and style.\n---\n\n# Code Review\n\nCheck changes for bugs, edge cases, and readability.\n",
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
    description: "Extract text and tables from PDFs, merge/split pages, summarize outlines, and preserve page citations.",
    purpose: "Process PDFs, extract tables, and batch merge",
    category: "Office & Productivity",
    tags: ["PDF", "Office"],
    notes: "The pdf copy in the Codex workspace includes simulated local edits to showcase conflict protection.",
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
        description: "Extract text and tables from PDFs, merge/split pages, summarize outlines, and preserve page citations.",
        files: {
          "SKILL.md": "---\nname: pdf\ndescription: Extract text and tables from PDFs, merge/split pages, summarize outlines, and preserve page citations.\n---\n\n# PDF Processing\n\n- Cite page numbers when quoting source figures.\n- Preserve column/row alignment for tables; recommend OCR for scanned pages.\n",
        },
      },
    ],
  },
  {
    id: "sk-xlsx",
    name: "xlsx",
    description: "Create and analyze spreadsheets with formulas, pivot summaries, anomaly detection, and charts.",
    purpose: "Work with spreadsheets, formulas, and data cleaning",
    category: "Office & Productivity",
    tags: ["Excel", "Office"],
    notes: "Ideal for financial reconciliation and report automation.",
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
        description: "Create and analyze spreadsheets with formulas, pivot summaries, anomaly detection, and charts.",
        files: {
          "SKILL.md": "---\nname: xlsx\ndescription: Create and analyze spreadsheets with formulas, pivot summaries, anomaly detection, and charts.\n---\n\n# XLSX Spreadsheet Analysis\n\n- Prefer formulas over hardcoded values.\n- Check for `#REF!`, `#DIV/0!`, and `#VALUE!` errors before delivery.\n",
        },
      },
    ],
  },
  {
    id: "sk-frontend-design",
    name: "frontend-design",
    description: "Design distinctive and usable web interfaces covering hierarchy, palettes, typography, and interactions.",
    purpose: "Design web pages, landing pages, and dashboards",
    category: "Design & Creative",
    tags: ["UI", "Frontend"],
    notes: "Emphasizes semantic color tokens and compact, clear layouts.",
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
        description: "Design distinctive and usable web interfaces covering hierarchy, palettes, typography, and interactions.",
        files: {
          "SKILL.md": "---\nname: frontend-design\ndescription: Design distinctive and usable web interfaces covering hierarchy, palettes, typography, and interactions.\n---\n\n# Frontend Design\n\n- Define visual hierarchy and primary user flows before building components.\n- Use CSS variables for light/dark themes and keep whitespace disciplined.\n",
        },
      },
    ],
  },
  {
    id: "sk-prototype",
    name: "prototype",
    description: "Quickly build interactive prototypes to validate core flows and state transitions before full development.",
    purpose: "Product prototyping and interactive mockups",
    category: "Design & Creative",
    tags: ["Prototype", "Product"],
    notes: "Useful for validating primary flows before spec reviews.",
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
        description: "Quickly build interactive prototypes to validate core flows and state transitions before full development.",
        files: {
          "SKILL.md": "---\nname: prototype\ndescription: Quickly build interactive prototypes to validate core flows and state transitions before full development.\n---\n\n# Prototype\n\nFocus on the smallest verifiable interaction: primary path, empty state, and error feedback.\n",
        },
      },
    ],
  },
  {
    id: "sk-weekly-report",
    name: "weekly-report",
    description: "Compile structured weekly status reports and next-week plans from commits, todos, and meeting notes.",
    purpose: "Write status reports, weekly recaps, and summaries",
    category: "Writing & Comms",
    tags: ["Reports", "Office"],
    notes: "Supports concise executive summaries or detailed team updates.",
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
        description: "Compile structured weekly status reports and next-week plans from commits, todos, and meeting notes.",
        files: {
          "SKILL.md": "---\nname: weekly-report\ndescription: Compile structured weekly status reports and next-week plans from commits, todos, and meeting notes.\n---\n\n# Weekly Report\n\n1. **Key Outcomes** (metrics + impact)\n2. **In Progress & Risks**\n3. **Next Week Plan** (prioritized)\n",
        },
      },
    ],
  },
  {
    id: "sk-sql-optimizer",
    name: "sql-optimizer",
    description: "Analyze slow query execution plans and recommend indexes, SQL rewrites, and pagination improvements.",
    purpose: "Diagnose slow SQL queries and optimize indexes",
    category: "Engineering",
    tags: ["SQL", "Performance"],
    notes: "Works with PostgreSQL, MySQL, and SQLite.",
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
        description: "Analyze slow query execution plans and recommend indexes, SQL rewrites, and pagination improvements.",
        files: {
          "SKILL.md": "---\nname: sql-optimizer\ndescription: Analyze slow query execution plans and recommend indexes, SQL rewrites, and pagination improvements.\n---\n\n# SQL Optimizer\n\n1. Inspect execution plans and full table scans.\n2. Prefer composite and covering indexes.\n3. Replace deep offsets with cursor pagination.\n",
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
  { id: "office", title: "Office & Productivity", description: "Presentations, spreadsheets, PDF workflows, and weekly reports.", detail: "Includes PPTX, XLSX, PDF, and more", count: "24" },
  { id: "engineering", title: "Engineering", description: "Code review, debugging, performance tuning, and testing.", detail: "Covers React, Go, SQL, and security checks", count: "48" },
  { id: "design", title: "Design & Prototyping", description: "UI design, interactive prototypes, and usability reviews.", detail: "Helps assistants produce structured interfaces", count: "19" },
  { id: "writing", title: "Writing & Comms", description: "Technical docs, weekly summaries, marketing copy, and editing.", detail: "Tailored to real team workflows", count: "16" },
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
        name: "Shared Skills",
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
            "SKILL.md": `${pdfSkill.versions[0].files["SKILL.md"]}\n## Local Notes\n\n- Always extract signature pages and dates for contract PDFs.\n`,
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
        description: "Summarize meeting notes and extract action items and owners.",
        files: { "SKILL.md": "# Meeting Notes\n\nExtract key decisions, action items, and deadlines.\n" },
      },
    ],
  };
}
