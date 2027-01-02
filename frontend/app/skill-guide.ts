type Guide = { repository: string; title: string; task: string; inputHint?: string; aliases?: string[] };

const office = "anthropics/skills";
const lark = "larksuite/cli";
const marketing = "coreyhaines31/marketingskills";

const guides: Record<string, Guide> = {
  pptx: { repository: office, title: "制作 PPT", task: "把这份季度总结整理成 8 页汇报幻灯片，突出业绩、问题和下一步计划。", aliases: ["Create presentations", "做PPT", "做演示", "制作幻灯片"] },
  xlsx: { repository: office, title: "处理 Excel", task: "按部门汇总这份费用表，计算各项支出占比，生成一份新的 Excel 文件。", aliases: ["Work with Excel", "处理表格", "数据汇总"] },
  pdf: { repository: office, title: "整理 PDF", task: "从这份 PDF 中提取表格，保留列名，并标出无法识别的内容。", aliases: ["Organize PDFs", "合并PDF", "提取PDF表格"] },
  docx: { repository: office, title: "编辑 Word", task: "统一这份 Word 文档的标题层级、段落间距和页码，保留原文。" },
  "internal-comms": {
    repository: office,
    title: "写工作汇报",
    task: "请按团队周报模板用中文整理本周进展、下周计划和待解决问题。只根据我提供的记录撰写。",
    inputHint: "发送前，在示例后补上团队名称、日期和工作记录。",
    aliases: ["Write a work report", "周报", "写周报", "工作总结", "工作汇报", "内部通知"],
  },
  "doc-coauthoring": { repository: office, title: "协作撰写方案", task: "和我一起撰写项目方案，先确认读者和目标，再列出大纲。" },
  "lark-workflow-meeting-summary": { repository: lark, title: "整理飞书会议纪要", task: "汇总本周飞书会议纪要，列出决定、负责人和截止日期。", aliases: ["Summarize Lark meetings", "整理会议纪要"] },
  "lark-workflow-standup-report": { repository: lark, title: "生成飞书日报", task: "汇总今天的工作进度，整理成明早站会可以使用的简报。" },
  "lark-doc": { repository: lark, title: "编辑飞书文档", task: "阅读我指定的飞书文档，列出需要补充的内容。" },
  "lark-sheets": { repository: lark, title: "处理飞书表格", task: "检查指定飞书表格中的重复记录，先列出结果供我确认。" },
  "lark-calendar": { repository: lark, title: "查看飞书日程", task: "列出我明天的会议，标出时间冲突。" },
  "lark-task": { repository: lark, title: "整理飞书任务", task: "按截止日期列出本周尚未完成的任务。" },
  "lark-mail": { repository: lark, title: "整理飞书邮件", task: "汇总今天需要回复的邮件，标出紧急事项。" },
  "lark-approval": { repository: lark, title: "查询飞书审批", task: "列出待我处理的审批及提交时间。" },
  "lark-drive": { repository: lark, title: "查找飞书云盘文件", task: "帮我查找最近更新的项目周报。" },
  copywriting: { repository: marketing, title: "写营销文案", task: "根据产品介绍写三个版本的首页标题，分别突出使用场景、收益和差异。" },
  "copy-editing": { repository: marketing, title: "润色营销文案", task: "精简这段宣传文案，保留关键信息并说明修改理由。" },
  "content-strategy": { repository: marketing, title: "规划内容选题", task: "根据目标读者规划下个月的选题，按优先级排序。" },
  "marketing-ideas": { repository: marketing, title: "策划推广活动", task: "为新产品提出五个低预算推广方案，说明如何衡量效果。" },
  "ad-creative": { repository: marketing, title: "撰写广告标题", task: "为这款产品写十条简短广告标题，按卖点分组。" },
  "cold-email": { repository: marketing, title: "起草客户开发信", task: "根据客户背景写一封简短的首次联系邮件。" },
  "customer-research": { repository: marketing, title: "分析客户反馈", task: "归纳这批客户访谈中反复出现的问题，附上原话作为依据。" },
  "sales-enablement": { repository: marketing, title: "准备销售材料", task: "整理一页产品卖点和常见客户问题的答复。" },
  "competitor-profiling": { repository: marketing, title: "调研竞品", task: "对比指定竞品的定位和价格，标注信息来源及日期。" },
  "marketing-plan": { repository: marketing, title: "制定营销计划", task: "根据预算和目标拆解未来四周的推广计划。" },
  social: { repository: marketing, title: "策划社交媒体内容", task: "为本次新品发布拟一周的社交媒体发帖计划。" },
  pricing: { repository: marketing, title: "设计定价方案", task: "比较三种定价方案的适用客户和风险。" },
  "writing-guidelines": { repository: "vercel-labs/agent-skills", title: "检查写作规范", task: "审阅这份文档，指出含糊和重复的句子并建议改写。" },
  "gws-gmail": { repository: "googleworkspace/cli", title: "整理 Gmail 邮件", task: "列出今天需要回复的邮件和建议的回复要点。" },
  "gws-drive": { repository: "googleworkspace/cli", title: "查找 Google 云端文件", task: "查找最近一周更新的项目文件，按更新时间排序。" },
};

export function localizedGuideTitle(guide: Guide | undefined, fallbackName: string, locale?: string) {
  const en = locale ? locale.toLowerCase().startsWith("en") : isEnglish();
  return !en && guide?.title ? guide.title : fallbackName;
}

export function showGuideOriginalName(guide: Guide | undefined, locale?: string) {
  const en = locale ? locale.toLowerCase().startsWith("en") : isEnglish();
  return Boolean(guide && !en);
}

export function skillGuide({ name, repositoryUrl }: { name: string; repositoryUrl?: string }) {
  if (!hasTaskGuide(name)) return;
  const guide = guides[name];
  if (repositoryUrl === `https://github.com/${guide.repository}`) return guide;
}

function isEnglish() {
  return typeof document !== "undefined" && document.documentElement.lang.toLowerCase().startsWith("en");
}

function invokeSkill(name: string, task: string, assistant?: string) {
  if (assistant === "codex" && /^[a-z0-9-]+$/.test(name)) return `$${name} ${task}`;
  return isEnglish() ? `Use the ${name} skill. ${task}` : `请使用「${name}」技能，${task.replace(/^请/, "")}`;
}

export function verificationExample(name: string, assistant?: string) {
  return invokeSkill(name, isEnglish() ? "Briefly explain its purpose and what information you need from me based on its instructions. If you cannot read them, say so. Do not execute tasks or modify files." : "请根据技能说明，简述它的用途和需要我提供的材料。如果无法读取说明，请直接告诉我。不要执行任务或修改文件。", assistant);
}

export function usageExample(name: string, guide?: Guide, assistant?: string) {
  const task = isEnglish() ? "Briefly explain what it can do and what information you need from me. Do not take action yet." : guide?.task ?? "先简要说明它能做什么，以及需要我提供哪些信息。暂时不要执行操作。";
  return invokeSkill(name, task, assistant);
}

export const commonTasks = [guides.pptx, guides.xlsx, guides.pdf, guides["internal-comms"], guides["lark-workflow-meeting-summary"]];

function normalize(text: string) {
  return text.replace(/\s+/g, "").toLowerCase();
}

const taskNames = new Map(Object.entries(guides).flatMap(([name, guide]) =>
  [guide.title, ...(guide.aliases ?? [])].map((label) => [normalize(label), name] as const),
));

export function taskKeyword(query: string) {
  return taskNames.get(normalize(query)) ?? query;
}

export function hasTaskGuide(name: string) {
  return Object.hasOwn(guides, name);
}

function normalizeSearchText(text: string) {
  return text.replace(/[-_\s]+/g, " ").trim().toLowerCase();
}

export function matchesTask(skill: { name: string; description?: string; purpose?: string }, query: string) {
  const raw = query.trim().toLowerCase();
  if (!raw) return true;
  const text = normalizeSearchText(raw);
  const needle = text || raw;
  return skill.name.toLowerCase() === taskKeyword(raw) ||
    [skill.name, skill.purpose, skill.description].some((value) => {
      if (!value) return false;
      const normalized = normalizeSearchText(value);
      return (text ? normalized : value.toLowerCase()).includes(needle);
    });
}
