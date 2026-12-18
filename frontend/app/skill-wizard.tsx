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
  const description = fields.description.trim() || "自定义工作流技能";
  const sections: string[] = [
    "---",
    `name: ${yamlScalar(name)}`,
    `description: ${yamlScalar(description)}`,
    "---",
    "",
    `# ${name}`,
    "",
    "## 适用场景",
    description,
  ];

  const blocks: Array<[string, string]> = [
    ["输入要求", fields.inputs],
    ["执行步骤", fields.steps],
    ["输出格式", fields.outputs],
    ["禁忌与注意事项", fields.constraints],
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
    const tpl = wizardTemplates.find((item) => item.id === nextId);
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
      setError("请填写技能名称。");
      return;
    }
    if (!trimmedDesc) {
      setError("请填写适用场景与触发描述。");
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
        <span className="field-label">快速选择模板</span>
        <div className="mcp-client-picker" role="group" aria-label="技能模板">
          {wizardTemplates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              disabled={busy}
              className={templateId === tpl.id ? "is-active" : undefined}
              onClick={() => applyTemplate(tpl.id)}
            >
              {tpl.label}
            </button>
          ))}
        </div>
      </div>

      <Failure error={error} />

      <div className={showPreview ? "wizard-grid" : "form-stack"}>
        <div className="form-stack">
          <label>
            技能名称 *
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：周报提炼助手、合同风险审查"
              maxLength={128}
              disabled={busy}
              required
            />
          </label>
          <label>
            适用场景 / 触发描述 *
            <textarea
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="描述什么时候调用这个技能、要解决什么问题"
              maxLength={1024}
              disabled={busy}
              required
            />
          </label>
          <label>
            输入要求
            <textarea
              rows={2}
              value={inputs}
              onChange={(event) => setInputs(event.target.value)}
              placeholder="需要用户提供哪些背景材料、文件或参数"
              disabled={busy}
            />
          </label>
          <label>
            执行步骤
            <textarea
              rows={4}
              value={steps}
              onChange={(event) => setSteps(event.target.value)}
              placeholder="1. 先做什么&#10;2. 再做什么&#10;3. 最后如何校验"
              disabled={busy}
            />
          </label>
          <label>
            输出格式
            <textarea
              rows={2}
              value={outputs}
              onChange={(event) => setOutputs(event.target.value)}
              placeholder="期望的结果结构（如表格、摘要+清单、Markdown 报告）"
              disabled={busy}
            />
          </label>
          <label>
            禁忌与注意事项
            <textarea
              rows={2}
              value={constraints}
              onChange={(event) => setConstraints(event.target.value)}
              placeholder="禁止编造数据、必须保留原术语等边界要求"
              disabled={busy}
            />
          </label>
          <label>
            分类
            <input
              value={categoryText}
              onChange={(event) => setCategoryText(event.target.value)}
              placeholder="选择或输入分类"
              disabled={busy}
            />
          </label>
          <CategorySuggestions categories={categories} value={categoryText} disabled={busy} onSelect={setCategoryText} />
          <label>
            标签
            <input
              value={tagsText}
              onChange={(event) => setTagsText(event.target.value)}
              placeholder="逗号分隔，例如：办公效率, 周报"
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
          <div className="compare-content" tabIndex={0} role="region" aria-label="SKILL.md 实时预览">
            <div className="compare-content-toolbar">
              <span className="hint">SKILL.md 实时预览</span>
            </div>
            <pre className="copy-command mcp-snippet-code"><code>{markdown}</code></pre>
          </div>
        )}
      </div>

      <div className="dialog-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => setShowPreview((open) => !open)}>
          {showPreview ? "隐藏预览" : "显示预览"}
        </button>
        <button type="submit" disabled={busy || !name.trim() || !description.trim()}>
          {busy ? <Loading>创建中…</Loading> : "创建并入库"}
        </button>
      </div>
    </form>
  );
}
