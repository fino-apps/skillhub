import { t } from "@/i18n";
import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { batchUpdateSkillMetadata, updateSkill } from "@/generated/api-client";
import { isWebURL, message, localizedSourceName, sourceLabel, tagsFrom, type Skill } from "./library-api";
import { applyTagSuggestion, CURATED_TAG_GROUPS, matchTagSuggestions, mergeCategorySuggestions, toggleTagText, trailingTagQuery } from "./library-filter";
import { Loading } from "./loading";
import { Failure } from "./skill-ui";

const categoryKeys = {
  "软件开发": "metadata.category0",
  "前端与UI": "metadata.category1",
  "后端与数据": "metadata.category2",
  "AI与Agent": "metadata.category3",
  "云原生与运维": "metadata.category4",
  "浏览器与抓取": "metadata.category5",
  "多媒体与创作": "metadata.category6",
  "增长与营销": "metadata.category7",
  "办公与协作": "metadata.category8",
} as const;

function categoryLabel(value: string) {
  const key = categoryKeys[value as keyof typeof categoryKeys];
  return key ? t(key) : value;
}

const tagKeys = {
  "工程规范": "metadata.tag.engineeringStandards",
  "代码审查": "metadata.tag.codeReview",
  "质量门禁": "metadata.tag.qualityGate",
  "架构设计": "metadata.tag.architecture",
  "故障排查": "metadata.tag.troubleshooting",
  "项目管理": "metadata.tag.projectManagement",
  "Skill开发": "metadata.tag.skillDev",
  "测试": "metadata.tag.testing",
  "代码重构": "metadata.tag.refactoring",
  "安全审计": "metadata.tag.securityAudit",
  "精简开发": "metadata.tag.leanDev",
  "全栈开发": "metadata.tag.fullStack",
  "版本迁移": "metadata.tag.migration",
  "动效": "metadata.tag.motion",
  "性能优化": "metadata.tag.performance",
  "前端开发": "metadata.tag.frontendDev",
  "无障碍": "metadata.tag.accessibility",
  "网站构建": "metadata.tag.websiteBuilder",
  "移动开发": "metadata.tag.mobileDev",
  "数据库": "metadata.tag.database",
  "后端开发": "metadata.tag.backendDev",
  "支付集成": "metadata.tag.payments",
  "连接池": "metadata.tag.connectionPool",
  "沙箱测试": "metadata.tag.sandboxTesting",
  "多Agent": "metadata.tag.multiAgent",
  "深度学习": "metadata.tag.deepLearning",
  "科研复现": "metadata.tag.researchRepro",
  "AI工具箱": "metadata.tag.aiToolkit",
  "Python沙箱": "metadata.tag.pythonSandbox",
  "代码执行": "metadata.tag.codeExecution",
  "多模态": "metadata.tag.multimodal",
  "Skill路由": "metadata.tag.skillRouting",
  "上下文工程": "metadata.tag.contextEngineering",
  "可观测性": "metadata.tag.observability",
  "成本管理": "metadata.tag.costManagement",
  "Agent评测": "metadata.tag.agentEval",
  "身份认证": "metadata.tag.authentication",
  "浏览器自动化": "metadata.tag.browserAutomation",
  "网页抓取": "metadata.tag.webScraping",
  "联网检索": "metadata.tag.webSearch",
  "截图": "metadata.tag.screenshots",
  "指纹反检测": "metadata.tag.antiDetect",
  "元素定位": "metadata.tag.elementLocator",
  "多账号": "metadata.tag.multiAccount",
  "开发调试": "metadata.tag.debugging",
  "图像生成": "metadata.tag.imageGen",
  "图像编辑": "metadata.tag.imageEdit",
  "视频生成": "metadata.tag.videoGen",
  "视频编辑": "metadata.tag.videoEdit",
  "视频渲染": "metadata.tag.videoRender",
  "音频音乐": "metadata.tag.audioMusic",
  "换脸与口型": "metadata.tag.faceLipSync",
  "数字人": "metadata.tag.digitalHuman",
  "智能路由": "metadata.tag.smartRouting",
  "转化优化": "metadata.tag.cro",
  "着陆页": "metadata.tag.landingPage",
  "内容营销": "metadata.tag.contentMarketing",
  "文案撰写": "metadata.tag.copywriting",
  "GTM策略": "metadata.tag.gtm",
  "产品变现": "metadata.tag.monetization",
  "定价策略": "metadata.tag.pricing",
  "留资转化": "metadata.tag.leadGen",
  "冷启动": "metadata.tag.coldStart",
  "获客推广": "metadata.tag.userAcquisition",
  "社区运营": "metadata.tag.communityOps",
  "数据分析": "metadata.tag.dataAnalysis",
  "邮件营销": "metadata.tag.emailMarketing",
  "A/B测试": "metadata.tag.abTesting",
  "飞书": "metadata.tag.feishu",
  "文档处理": "metadata.tag.docProcessing",
  "知识库": "metadata.tag.knowledgeBase",
  "写作": "metadata.tag.writing",
  "可视化图表": "metadata.tag.charts",
  "办公套件": "metadata.tag.officeSuite",
  "会议纪要": "metadata.tag.meetingNotes",
  "文件管理": "metadata.tag.fileManagement",
  "邮件管理": "metadata.tag.emailManagement",
  "幻灯片": "metadata.tag.slides",
  "电子表格": "metadata.tag.spreadsheets",
} as const;

function tagLabel(value: string) {
  const key = tagKeys[value as keyof typeof tagKeys];
  return key ? t(key) : value;
}

const ALL_TAB = "全部";
const OTHER_TAB = "其他已有";

export function CategorySuggestions({
  categories,
  value,
  disabled,
  onSelect,
}: {
  categories: string[];
  value: string;
  disabled?: boolean;
  onSelect: (category: string) => void;
}) {
  const allCategories = useMemo(() => mergeCategorySuggestions(categories), [categories]);
  const allCategorySet = useMemo(() => new Set(allCategories), [allCategories]);
  const trimmed = value.trim();
  const isFiltering = Boolean(trimmed && !allCategorySet.has(trimmed));
  const visible = useMemo(
    () => (isFiltering ? matchTagSuggestions(trimmed, allCategories, allCategories.length) : allCategories),
    [isFiltering, trimmed, allCategories],
  );

  return (
    <div className="tag-picker-panel">
      {isFiltering && (
        <span className="tag-picker-label">
          {visible.length > 0 ? t("metadata.match", { query: trimmed }) : t("metadata.newCategory", { query: trimmed })}
        </span>
      )}
      {visible.length > 0 && (
        <div className="tag-picker" role="group" aria-label={t("metadata.categories")}>
          {visible.map((name) => (
            <button
              key={name}
              type="button"
              className="tag-picker-pill"
              disabled={disabled}
              aria-pressed={trimmed === name}
              onClick={() => onSelect(trimmed === name ? "" : name)}
            >
              {categoryLabel(name)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function TagSuggestions({
  tags,
  selected,
  query = "",
  preferredCategory = "",
  disabled,
  onToggle,
}: {
  tags: string[];
  selected: string[];
  query?: string;
  preferredCategory?: string;
  disabled?: boolean;
  onToggle: (tag: string, replaceTrailing?: boolean) => void;
}) {
  const curatedAll = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const group of CURATED_TAG_GROUPS) {
      for (const tag of group.tags) {
        if (!seen.has(tag)) {
          seen.add(tag);
          list.push(tag);
        }
      }
    }
    return list;
  }, []);

  const otherTags = useMemo(() => {
    const curatedSet = new Set(curatedAll);
    return tags.filter((tag) => tag && !curatedSet.has(tag));
  }, [curatedAll, tags]);

  const allCandidateTags = useMemo(() => [...curatedAll, ...otherTags], [curatedAll, otherTags]);
  const allCandidateSet = useMemo(() => new Set(allCandidateTags), [allCandidateTags]);

  const curatedCategorySet = useMemo(() => new Set(CURATED_TAG_GROUPS.map((g) => g.category)), []);
  const initialCategory = curatedCategorySet.has(preferredCategory) ? preferredCategory : ALL_TAB;
  const [activeTab, setActiveTab] = useState(initialCategory);
  const [manualTab, setManualTab] = useState(false);

  useEffect(() => {
    if (!manualTab) {
      setActiveTab(curatedCategorySet.has(preferredCategory) ? preferredCategory : ALL_TAB);
    }
  }, [preferredCategory, manualTab, curatedCategorySet]);

  const trimmedQuery = query.trim();
  const showMatches = Boolean(trimmedQuery && !allCandidateSet.has(trimmedQuery));
  const matchedTags = useMemo(
    () => (showMatches ? matchTagSuggestions(trimmedQuery, allCandidateTags, 24) : []),
    [showMatches, trimmedQuery, allCandidateTags],
  );

  const visibleTags = useMemo(() => {
    if (activeTab === ALL_TAB) return allCandidateTags;
    if (activeTab === OTHER_TAB) return otherTags;
    return CURATED_TAG_GROUPS.find((g) => g.category === activeTab)?.tags ?? [];
  }, [activeTab, allCandidateTags, otherTags]);

  const active = new Set(selected);
  const tabs = [
    ALL_TAB,
    ...CURATED_TAG_GROUPS.map((g) => g.category),
    ...(otherTags.length > 0 ? [OTHER_TAB] : []),
  ];

  return (
    <div className="tag-picker-panel">
      {showMatches && (
        <div className="tag-picker-matches" role="region" aria-label={t("metadata.matchedTags")}>
          <span className="tag-picker-label">
            {matchedTags.length > 0 ? t("metadata.match", { query: trimmedQuery }) : t("metadata.noTags", { query: trimmedQuery })}
          </span>
          {matchedTags.length > 0 && (
            <div className="tag-picker" role="group" aria-label={t("metadata.matchList")}>
              {matchedTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="tag-picker-pill"
                  disabled={disabled}
                  aria-pressed={active.has(tag)}
                  onClick={() => onToggle(tag, true)}
                >
                  {tagLabel(tag)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="tag-picker-tabs" role="group" aria-label={t("metadata.tagCategories")}>
        {tabs.map((tab) => (
          <button
            key={tab}
            type="button"
            className="tag-picker-tab"
            disabled={disabled}
            aria-pressed={activeTab === tab}
            onClick={() => {
              setManualTab(true);
              setActiveTab(tab);
            }}
          >
            {tab === ALL_TAB ? t("metadata.all") : tab === OTHER_TAB ? t("metadata.other") : categoryLabel(tab)}
          </button>
        ))}
      </div>
      <div className="tag-picker" role="group" aria-label={t("metadata.tagList", { category: activeTab === ALL_TAB ? t("metadata.all") : activeTab === OTHER_TAB ? t("metadata.other") : categoryLabel(activeTab) })}>
        {visibleTags.map((tag) => (
          <button
            key={tag}
            type="button"
            className="tag-picker-pill"
            disabled={disabled}
            aria-pressed={active.has(tag)}
            onClick={() => onToggle(tag)}
          >
            {tagLabel(tag)}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function SkillMetadata({
  skill,
  categories,
  existingTags = [],
  onSaved,
  onCancel,
  onBusyChange,
}: {
  skill: Skill;
  categories: string[];
  existingTags?: string[];
  onSaved: () => void;
  onCancel?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [categoryText, setCategoryText] = useState(() => skill.category ?? "");
  const [tagsText, setTagsText] = useState(() => skill.tags?.join(", ") ?? "");

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const url = String(values.upstreamUrl ?? "").trim();
    if (url && !isWebURL(url)) {
      setError(t("intake.enter.a.source.url.starting.with"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await updateSkill({ skillId: skill.id, skill: { ...values, tags: tagsFrom(String(values.tags ?? "")) } });
      onSaved();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form-stack" onSubmit={save}>
      <fieldset disabled={busy} className="field-group">
        <label>{t("intake.short.purpose")}<input name="purpose" defaultValue={skill.purpose} maxLength={240} /></label>
        <label>
          {t("intake.source.name")}
          <input name="upstreamName" defaultValue={skill.upstreamName} placeholder={localizedSourceName(sourceLabel({ ...skill, upstreamName: "" }))} maxLength={120} />
        </label>
        <label>{t("intake.source.url")}<input name="upstreamUrl" defaultValue={skill.upstreamUrl} type="url" maxLength={2048} /></label>
        <label>{t("library.table.colCategory")}<input name="category" value={categoryText} onChange={(event) => setCategoryText(event.target.value)} placeholder={t("intake.choose.a.category.below.or.enter")} maxLength={128} /></label>
        <CategorySuggestions categories={categories} value={categoryText} disabled={busy} onSelect={setCategoryText} />
        <label>{t("library.filter.tag")}<input name="tags" value={tagsText} onChange={(event) => setTagsText(event.target.value)} placeholder={t("intake.search.or.select.tags.by.category")} /></label>
        <TagSuggestions
          tags={existingTags}
          selected={tagsFrom(tagsText)}
          query={trailingTagQuery(tagsText)}
          preferredCategory={categoryText.trim()}
          disabled={busy}
          onToggle={(tag, replaceTrailing) => setTagsText((current) => (replaceTrailing ? applyTagSuggestion(current, tag) : toggleTagText(current, tag)))}
        />
        <label>{t("detail.notes")}<textarea className="metadata-notes" name="notes" defaultValue={skill.notes} rows={1} maxLength={4096} /></label>
      </fieldset>
      <Failure error={error} />
      <div className="dialog-actions">
        {onCancel && <button type="button" className="secondary" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>}
        <button type="submit" disabled={busy}>{busy ? <Loading>{t("common.saving")}</Loading> : t("mcpc.service.save")}</button>
      </div>
    </form>
  );
}

function tagLimitError(tags: string[]) {
  return tags.length > 100 || tags.some((tag) => [...tag].length > 128)
    ? t("intake.enter.up.to.100.tags.each")
    : "";
}

export function BatchMetadata({
  skills,
  categories,
  existingTags: libraryTags = [],
  onSaved,
  onCancel,
  onBusyChange,
}: {
  skills: Skill[];
  categories: string[];
  existingTags?: string[];
  onSaved: () => void;
  onCancel?: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [categoryMode, setCategoryMode] = useState("keep");
  const [categoryName, setCategoryName] = useState("");
  const [addText, setAddText] = useState("");
  const [removeText, setRemoveText] = useState("");
  const addErrorId = useId();
  const removeErrorId = useId();

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  const category = categoryMode === "keep" ? undefined : categoryMode === "clear" ? "" : categoryName.trim();
  const addTags = tagsFrom(addText);
  const removeTags = tagsFrom(removeText);
  const conflicts = removeTags.filter((tag) => addTags.includes(tag));
  const addError = tagLimitError(addTags);
  const removeError = tagLimitError(removeTags) || (conflicts.length ? t("metadata.conflicts", { tags: conflicts.join(", ") }) : "");
  const hasChanges = category !== undefined || addTags.length > 0 || removeTags.length > 0;
  const canSave = skills.length > 0 && hasChanges && (categoryMode !== "set" || !!category) && !addError && !removeError;
  const existingTags = [...new Set(skills.flatMap((skill) => skill.tags ?? []))]
    .filter((tag) => !/[,，\n]/.test(tag))
    .sort((a, b) => a.localeCompare(b));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canSave) return;
    setBusy(true);
    setError("");
    try {
      await batchUpdateSkillMetadata({ changes: skills.map(({ id }) => ({ skillId: id, category, addTags, removeTags })) });
      onSaved();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form-stack" onSubmit={save} onChange={() => setError("")}>
      <details className="disclosure batch-scope">
        <summary>{t("metadata.selected", { count: skills.length })}</summary>
        <ul>{skills.map(({ id, name }) => <li key={id}>{name}</li>)}</ul>
      </details>
      <fieldset disabled={busy} className="field-group">
        <label>
          {t("library.table.colCategory")}
          <select value={categoryMode} onChange={(event) => setCategoryMode(event.target.value)}>
            <option value="keep">{t("intake.keep.existing.value")}</option>
            <option value="set">{t("intake.set.a.category")}</option>
            <option value="clear">{t("intake.set.as.uncategorized")}</option>
          </select>
        </label>
        {categoryMode === "set" && (
          <>
            <label>
              {t("intake.category.name")}
              <input value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder={t("intake.choose.a.category.below.or.enter")} maxLength={128} required />
            </label>
            <CategorySuggestions categories={categories} value={categoryName} disabled={busy} onSelect={setCategoryName} />
          </>
        )}
        <label>
          {t("ui.add.tag")}
          <input value={addText} onChange={(event) => setAddText(event.target.value)} placeholder={t("intake.search.or.select.tags.by.category")} aria-invalid={!!addError} aria-describedby={addError ? addErrorId : undefined} />
        </label>
        <TagSuggestions
          tags={libraryTags}
          selected={addTags}
          query={trailingTagQuery(addText)}
          preferredCategory={categoryMode === "set" ? categoryName.trim() : ""}
          disabled={busy}
          onToggle={(tag, replaceTrailing) => setAddText((current) => (replaceTrailing ? applyTagSuggestion(current, tag) : toggleTagText(current, tag)))}
        />
        {addError && <p id={addErrorId} className="error-text" role="alert">{addError}</p>}
        <label>
          {t("intake.remove.tags")}
          <input
            value={removeText}
            onChange={(event) => setRemoveText(event.target.value)}
            placeholder={t("intake.enter.tags.or.select.existing.tags")}
            aria-invalid={!!removeError}
            aria-describedby={removeError ? removeErrorId : undefined}
          />
        </label>
        {existingTags.length > 0 && (
          <div className="tag-picker-panel">
            <div className="tag-picker" role="group" aria-label={t("intake.existing.tags.on.selected.skills")}>
              {existingTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="tag-picker-pill"
                  disabled={busy}
                  aria-pressed={removeTags.includes(tag)}
                  onClick={() => setRemoveText((current) => applyTagSuggestion(current, tag))}
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>
        )}
        {removeError && <p id={removeErrorId} className="error-text" role="alert">{removeError}</p>}
      </fieldset>
      <Failure error={error} />
      <div className="dialog-actions">
        {onCancel && <button type="button" className="secondary" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>}
        <button type="submit" disabled={busy || !canSave}>{busy ? <Loading>{t("common.saving")}</Loading> : t("metadata.apply", { count: skills.length })}</button>
      </div>
    </form>
  );
}
