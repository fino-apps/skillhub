import { getLocale, t } from "@/i18n";
import { strToU8, zipSync } from "fflate";
import { useState, type FormEvent } from "react";
import { commitUpload } from "@/generated/api-client";
import { message, stageZip, tagsFrom, type ImportResult } from "./library-api";
import { applyTagSuggestion, toggleTagText, trailingTagQuery } from "./library-filter";
import { Loading } from "./loading";
import { CategorySuggestions, TagSuggestions } from "./skill-metadata";
import { Failure } from "./skill-ui";

type WizardTemplate = {
  id: string;
  label: string;
  category: string;
  description: string;
  inputs: string;
  steps: string;
  outputs: string;
  constraints: string;
};

const wizardTemplates: readonly WizardTemplate[] = [
  {
    id: "blank",
    label: "空白模板",
    category: "",
    description: "",
    inputs: "",
    steps: "",
    outputs: "",
    constraints: "",
  },
  {
    id: "review",
    label: "内容审校与改写",
    category: "内容创作",
    description: "对文章、汇报或对外文案进行结构梳理、语气对齐与错别字/逻辑审校。",
    inputs: "待审校文本、目标受众、期望语气（如专业克制/通俗易懂）。",
    steps: "1. 通读全文，识别结构断层、冗余表述和事实口径不一致处。\n2. 列出关键修改建议与理由。\n3. 保持原意输出润色后的完整版本。",
    outputs: "先输出 3–5 条核心修改摘要，再给出可直接使用的完整改写稿。",
    constraints: "不得凭空编造数据或引用；保留原有专有名词与关键数字。",
  },
  {
    id: "research",
    label: "调研分析框架",
    category: "分析调研",
    description: "围绕指定课题或竞品做结构化调研，提炼核心结论与可执行建议。",
    inputs: "调研主题、分析维度（如定位/定价/优劣势）及已知背景资料。",
    steps: "1. 明确调研边界与核心问题。\n2. 按维度整理事实证据与关键差异。\n3. 归纳机会点、风险点并给出优先级建议。",
    outputs: "使用「执行摘要 + 对比表格 + 分维度洞察 + 下一步行动」结构输出。",
    constraints: "明确区分已证实事实与推断；缺少数据时直接标明待补充。",
  },
  {
    id: "extract",
    label: "文档与数据提取",
    category: "办公效率",
    description: "从会议纪要、合同、财报或长文档中提取关键字段并结构化汇总。",
    inputs: "原始文本或资料片段、需要提取的目标字段清单。",
    steps: "1. 逐段扫描原文，定位与目标字段对应的关键信息。\n2. 统一日期、金额、责任人等格式。\n3. 对缺失或存在歧义的字段单独标注。",
    outputs: "输出标准 Markdown 表格（字段 / 提取结果 / 原文依据或备注）。",
    constraints: "严禁脑补未出现的字段值；未提及项统一填“未提及”。",
  },
  {
    id: "sop",
    label: "项目规范与SOP约束",
    category: "规范流程",
    description: "在特定项目或业务场景下执行统一标准作业程序与合规检查。",
    inputs: "待检查的方案、文档或代码片段，以及适用的业务背景。",
    steps: "1. 逐条对照内置检查清单核验必选项与禁忌项。\n2. 对不合规项给出具体位置与修改示例。\n3. 总结整体通过情况。",
    outputs: "输出「检查结论（通过/需修改）+ 问题清单 + 修正建议」。",
    constraints: "严格遵循项目既定口径，禁止擅自放宽或跳过检查项。",
  },
];

const englishTemplates: Record<string, Omit<WizardTemplate, "id">> = {
  blank: { label: "Blank template", category: "", description: "", inputs: "", steps: "", outputs: "", constraints: "" },
  review: { label: "Content review and rewriting", category: "Content creation", description: "Review the structure, tone, spelling, and logic of an article, report, or public-facing copy.", inputs: "Text to review, target audience, and desired tone.", steps: "1. Read the text and identify structural gaps, redundancy, and inconsistencies.\n2. List key recommendations and reasons.\n3. Produce a polished version that preserves the original meaning.", outputs: "Summarize 3–5 key changes, then provide the complete revised text.", constraints: "Do not invent data or citations; preserve proper names and key numbers." },
  research: { label: "Research and analysis", category: "Research", description: "Research a topic or competitors and derive conclusions and actionable recommendations.", inputs: "Research topic, dimensions, and available background material.", steps: "1. Define the scope and key questions.\n2. Organize evidence and differences by dimension.\n3. Summarize opportunities, risks, and priorities.", outputs: "Use an executive summary, comparison table, insights, and next steps.", constraints: "Distinguish verified facts from inferences; identify missing data." },
  extract: { label: "Document and data extraction", category: "Productivity", description: "Extract and organize key fields from meeting notes, contracts, reports, or long documents.", inputs: "Source text or excerpts and the fields to extract.", steps: "1. Locate evidence for each field.\n2. Normalize dates, amounts, and owners.\n3. Flag missing or ambiguous fields.", outputs: "Provide a Markdown table with field, extracted value, and source or notes.", constraints: "Never invent values; mark unmentioned fields as not mentioned." },
  sop: { label: "Project standards and SOPs", category: "Standards", description: "Apply consistent procedures and checks to a project or business task.", inputs: "The proposal, document, or code to review and relevant context.", steps: "1. Check requirements and prohibitions against the checklist.\n2. Identify issues and provide examples of fixes.\n3. Summarize the result.", outputs: "Provide a pass or revise conclusion, issues, and recommendations.", constraints: "Follow established project standards; do not skip or relax checks." },
};

function slugifyName(name: string) {
  const ascii = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return ascii || "custom-skill";
}

function yamlScalar(value: string) {
  return JSON.stringify(value.trim());
}

function buildSkillMarkdown(fields: {
  name: string;
  description: string;
  inputs: string;
  steps: string;
  outputs: string;
  constraints: string;
}) {
  const name = fields.name.trim() || "custom-skill";
  const description = fields.description.trim() || t("wizard.description");
  const sections: string[] = [
    "---",
    `name: ${yamlScalar(name)}`,
    `description: ${yamlScalar(description)}`,
    "---",
    "",
    `# ${name}`,
    "",
    `## ${t("wizard.scenario")}`,
    description,
  ];

  const blocks: Array<[string, string]> = [
    [t("ui.required.inputs"), fields.inputs],
    [t("ui.steps"), fields.steps],
    [t("ui.output.format"), fields.outputs],
    [t("ui.constraints.and.precautions"), fields.constraints],
  ];
  for (const [heading, content] of blocks) {
    const trimmed = content.trim();
    if (!trimmed) continue;
    sections.push("", `## ${heading}`, trimmed);
  }
  return `${sections.join("\n")}\n`;
}

export default function SkillWizard({
  categories,
  existingTags,
  onBusyChange,
  onComplete,
}: {
  categories: string[];
  existingTags: string[];
  onBusyChange?: (busy: boolean) => void;
  onComplete: (result: ImportResult, keepOpen?: boolean) => void;
}) {
  const [templateId, setTemplateId] = useState("blank");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [inputs, setInputs] = useState("");
  const [steps, setSteps] = useState("");
  const [outputs, setOutputs] = useState("");
  const [constraints, setConstraints] = useState("");
  const [categoryText, setCategoryText] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [showPreview, setShowPreview] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function applyTemplate(nextId: string) {
    const base = wizardTemplates.find((item) => item.id === nextId);
    const tpl = base && (getLocale() === "en-US" ? { ...base, ...englishTemplates[nextId] } : base);
    if (!tpl) return;
    setTemplateId(nextId);
    setDescription(tpl.description);
    setInputs(tpl.inputs);
    setSteps(tpl.steps);
    setOutputs(tpl.outputs);
    setConstraints(tpl.constraints);
    if (tpl.category) setCategoryText(tpl.category);
  }

  const markdown = buildSkillMarkdown({
    name,
    description,
    inputs,
    steps,
    outputs,
    constraints,
  });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmedName = name.trim();
    const trimmedDesc = description.trim();
    if (!trimmedName) {
      setError(t("wizard.nameRequired"));
      return;
    }
    if (!trimmedDesc) {
      setError(t("wizard.descriptionRequired"));
      return;
    }

    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      const slug = slugifyName(trimmedName);
      const zipped = zipSync({ [`${slug}/SKILL.md`]: strToU8(markdown) });
      const file = new File([new Uint8Array(zipped)], `${slug}.zip`, { type: "application/zip" });
      const staged = await stageZip(file);
      const candidatePath = staged.skills?.[0]?.path ?? slug;
      const result = await commitUpload<ImportResult>({
        uploadId: staged.uploadId,
        skillPaths: [candidatePath],
        createSeparate: true,
        metadata: {
          category: categoryText.trim(),
          tags: tagsFrom(tagsText),
          purpose: trimmedDesc,
          upstreamName: "自定义创建",
        },
      });
      onComplete(result, false);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  return (
    <form className="form-stack" onSubmit={handleSubmit}>
      <div className="field-stack">
        <span className="field-label">{t("ui.choose.a.template")}</span>
        <div className="mcp-client-picker" role="group" aria-label={t("ui.skill.templates")}>
          {wizardTemplates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              disabled={busy}
              className={templateId === tpl.id ? "is-active" : undefined}
              onClick={() => applyTemplate(tpl.id)}
            >
              {getLocale() === "en-US" ? englishTemplates[tpl.id]?.label ?? tpl.label : tpl.label}
            </button>
          ))}
        </div>
      </div>

      <Failure error={error} />

      <div className={showPreview ? "wizard-grid" : "form-stack"}>
        <div className="form-stack">
          <label>
            {t("ui.skill.name")}
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("ui.for.example.weekly.report.summarizer.contract")}
              maxLength={128}
              disabled={busy}
              required
            />
          </label>
          <label>
            {t("ui.use.case.trigger.description")}
            <textarea
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t("ui.describe.when.to.use.this.skill")}
              maxLength={1024}
              disabled={busy}
              required
            />
          </label>
          <label>
            {t("ui.required.inputs")}
            <textarea
              rows={2}
              value={inputs}
              onChange={(event) => setInputs(event.target.value)}
              placeholder={t("ui.what.context.files.or.parameters.are")}
              disabled={busy}
            />
          </label>
          <label>
            {t("ui.steps")}
            <textarea
              rows={4}
              value={steps}
              onChange={(event) => setSteps(event.target.value)}
              placeholder={t("wizard.stepsPlaceholder")}
              disabled={busy}
            />
          </label>
          <label>
            {t("ui.output.format")}
            <textarea
              rows={2}
              value={outputs}
              onChange={(event) => setOutputs(event.target.value)}
              placeholder={t("ui.expected.result.structure.such.as.a")}
              disabled={busy}
            />
          </label>
          <label>
            {t("ui.constraints.and.precautions")}
            <textarea
              rows={2}
              value={constraints}
              onChange={(event) => setConstraints(event.target.value)}
              placeholder={t("ui.constraints.such.as.preserving.terminology.and")}
              disabled={busy}
            />
          </label>
          <label>
            {t("library.table.colCategory")}
            <input
              value={categoryText}
              onChange={(event) => setCategoryText(event.target.value)}
              placeholder={t("ui.select.or.enter.a.category")}
              disabled={busy}
            />
          </label>
          <CategorySuggestions categories={categories} value={categoryText} disabled={busy} onSelect={setCategoryText} />
          <label>
            {t("library.filter.tag")}
            <input
              value={tagsText}
              onChange={(event) => setTagsText(event.target.value)}
              placeholder={t("ui.comma.separated.for.example.productivity.reports")}
              disabled={busy}
            />
          </label>
          <TagSuggestions
            tags={existingTags}
            selected={tagsFrom(tagsText)}
            query={trailingTagQuery(tagsText)}
            preferredCategory={categoryText.trim()}
            disabled={busy}
            onToggle={(tag, replaceTrailing) => {
              setTagsText((current) => (replaceTrailing ? applyTagSuggestion(current, tag) : toggleTagText(current, tag)));
            }}
          />
        </div>

        {showPreview && (
          <div className="compare-content" tabIndex={0} role="region" aria-label={t("ui.skill.md.live.preview")}>
            <div className="compare-content-toolbar">
              <span className="hint">{t("ui.skill.md.live.preview")}</span>
            </div>
            <pre className="copy-command mcp-snippet-code"><code>{markdown}</code></pre>
          </div>
        )}
      </div>

      <div className="dialog-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => setShowPreview((open) => !open)}>
          {showPreview ? t("ui.hide.preview") : t("ui.show.preview")}
        </button>
        <button type="submit" disabled={busy || !name.trim() || !description.trim()}>
          {busy ? <Loading>{t("ui.creating")}</Loading> : t("ui.create.and.save.to.library")}
        </button>
      </div>
    </form>
  );
}
