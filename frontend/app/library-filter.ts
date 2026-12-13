export const LIBRARY_PAGE_SIZE = 100;

export function readFilterSelection(params: URLSearchParams, name: string): string[] {
  return params.getAll(name).filter(Boolean);
}

export function setFilterSelection(
  params: URLSearchParams,
  name: string,
  values: string[],
  options: readonly { value: string }[],
): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete(name);
  const unique = Array.from(new Set(values.filter(Boolean)));
  const allSelected = options.length > 0
    && unique.length === options.length
    && options.every((option) => unique.includes(option.value));
  if (unique.length > 0 && !allSelected) {
    unique.forEach((value) => next.append(name, value));
  }
  return next;
}

export function toggleFilterValue(
  params: URLSearchParams,
  name: string,
  value: string,
  options?: readonly { value: string }[],
): URLSearchParams {
  const current = readFilterSelection(params, name);
  const nextValues = current.includes(value)
    ? current.filter((item) => item !== value)
    : [...current, value];
  return setFilterSelection(params, name, nextValues, options ?? []);
}

export function buildLibraryFilter(params: URLSearchParams) {
  const filter = {
    keyword: params.get("q") ?? "",
    sourceKeys: params.getAll("sourceKey").filter(Boolean),
    categories: params.getAll("category").filter(Boolean).map((value) => value.slice(2)),
    tags: params.getAll("tag").filter(Boolean).map((value) => value.slice(2)),
    hasUpdate: params.get("hasUpdate") === "1",
    pageSize: LIBRARY_PAGE_SIZE,
  };
  return { filter };
}

export interface CuratedTagGroup {
  category: string;
  tags: readonly string[];
}

export const CURATED_TAG_GROUPS: readonly CuratedTagGroup[] = [
  {
    category: "软件开发",
    tags: [
      "工程规范", "代码审查", "质量门禁", "Git", "架构设计", "故障排查",
      "项目管理", "Skill开发", "TDD", "测试", "代码重构", "安全审计",
      "TypeScript", "精简开发", "全栈开发", "Monorepo", "版本迁移",
    ],
  },
  {
    category: "前端与UI",
    tags: [
      "UI/UX", "动效", "React", "性能优化", "React Native", "Expo",
      "前端开发", "Tailwind", "Next.js", "shadcn/ui", "无障碍",
      "网站构建", "移动开发", "Design System", "Design Token",
    ],
  },
  {
    category: "后端与数据",
    tags: [
      "数据库", "PostgreSQL", "Prisma", "后端开发", "REST API",
      "Neon", "Supabase", "Convex", "BaaS", "Serverless",
      "支付集成", "Webhook", "连接池", "沙箱测试",
    ],
  },
  {
    category: "AI与Agent",
    tags: [
      "多Agent", "CLI", "Google ADK", "深度学习", "科研复现",
      "AI工具箱", "Python沙箱", "代码执行", "多模态", "Skill路由",
      "上下文工程", "可观测性", "成本管理", "Agent评测", "MCP",
    ],
  },
  {
    category: "云原生与运维",
    tags: [
      "Azure", "Cloudflare", "Firebase", "Vercel", "Workers",
      "CI/CD", "身份认证", "Zero Trust", "Kubernetes", "AKS",
      "Terraform", "Bicep", "Sandbox", "Firestore", "Entra ID",
    ],
  },
  {
    category: "浏览器与抓取",
    tags: [
      "浏览器自动化", "网页抓取", "联网检索", "Playwright", "CDP",
      "截图", "Firecrawl", "指纹反检测", "元素定位", "多账号",
      "Tavily", "Exa", "开发调试",
    ],
  },
  {
    category: "多媒体与创作",
    tags: [
      "图像生成", "图像编辑", "视频生成", "视频编辑", "视频渲染",
      "音频音乐", "换脸与口型", "数字人", "智能路由", "RunComfy",
      "Remotion", "HyperFrames", "Higgsfield", "FLUX", "Veo", "GPT Image 2",
    ],
  },
  {
    category: "增长与营销",
    tags: [
      "SEO", "CRO", "转化优化", "着陆页", "内容营销", "文案撰写",
      "GTM策略", "产品变现", "定价策略", "留资转化", "冷启动",
      "获客推广", "社区运营", "数据分析", "邮件营销", "A/B测试",
    ],
  },
  {
    category: "办公与协作",
    tags: [
      "Lark", "飞书", "文档处理", "知识库", "写作", "Obsidian",
      "Notion", "Google Workspace", "可视化图表", "Markdown",
      "办公套件", "会议纪要", "文件管理", "邮件管理", "幻灯片", "电子表格",
    ],
  },
];

export const CURATED_CATEGORIES: readonly string[] = CURATED_TAG_GROUPS.map((group) => group.category);

export function mergeCategorySuggestions(existingCategories: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of [...CURATED_CATEGORIES, ...existingCategories]) {
    const clean = name.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
  }
  return result;
}

export function toggleTagText(raw: string, tag: string): string {
  const seen = new Set<string>();
  const current: string[] = [];
  for (const part of raw.split(/[,，\n]/)) {
    const clean = part.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    current.push(clean);
  }
  const next = seen.has(tag) ? current.filter((item) => item !== tag) : [...current, tag];
  return next.join(", ");
}

export function trailingTagQuery(raw: string): string {
  const lastSep = Math.max(raw.lastIndexOf(","), raw.lastIndexOf("，"), raw.lastIndexOf("\n"));
  return (lastSep >= 0 ? raw.slice(lastSep + 1) : raw).trim();
}

export function matchTagSuggestions(query: string, allTags: readonly string[], limit = 24): string[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const exact: string[] = [];
  const prefix: string[] = [];
  const contains: string[] = [];
  const seen = new Set<string>();
  for (const tag of allTags) {
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    const lower = tag.toLowerCase();
    if (lower === needle) exact.push(tag);
    else if (lower.startsWith(needle)) prefix.push(tag);
    else if (lower.includes(needle)) contains.push(tag);
  }
  return [...exact, ...prefix, ...contains].slice(0, limit);
}

export function applyTagSuggestion(raw: string, tag: string): string {
  const lastSep = Math.max(raw.lastIndexOf(","), raw.lastIndexOf("，"), raw.lastIndexOf("\n"));
  const trailing = (lastSep >= 0 ? raw.slice(lastSep + 1) : raw).trim();
  if (!trailing || trailing.toLowerCase() === tag.toLowerCase()) {
    return toggleTagText(raw, tag);
  }
  const prefixRaw = lastSep >= 0 ? raw.slice(0, lastSep) : "";
  const seen = new Set<string>();
  const current: string[] = [];
  for (const part of prefixRaw.split(/[,，\n]/)) {
    const clean = part.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    current.push(clean);
  }
  if (!seen.has(tag)) current.push(tag);
  return current.join(", ");
}
