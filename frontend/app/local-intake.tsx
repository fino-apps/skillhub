import { FileArchive, FolderPlus } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { commitUpload } from "@/generated/api-client";
import { fetchAllSkills, fetchAllVersions, isWebURL, message, sourceLabel, sourceNames, stageZip, tagsFrom, type Candidate, type ImportResult, type Skill } from "./library-api";
import { applyTagSuggestion, toggleTagText, trailingTagQuery } from "./library-filter";
import { Loading } from "./loading";
import { CategorySuggestions, TagSuggestions } from "./skill-metadata";
import { Failure } from "./skill-ui";
import { shortVersion, versionLabel } from "./skill-version";

const importLimit = 100;

export function CandidatePicker({
  items,
  selected,
  onChange,
  disabled,
  single,
  showPath,
  detail,
}: {
  items: Candidate[];
  selected: string[];
  onChange: (selection: string[]) => void;
  disabled?: boolean;
  single?: boolean;
  showPath?: boolean;
  detail?: (item: Candidate) => ReactNode;
}) {
  const group = useId();
  const selectAllRef = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const available = items.filter((item) => !item.problem);
  const limitCount = Math.min(available.length, importLimit);
  const allSelected = available.length > 0 && selected.length === limitCount;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selected.length > 0 && !allSelected;
    }
  }, [selected.length, allSelected]);

  return (
    <fieldset className="candidate-picker">
      <legend className="sr-only">选择要收录的技能</legend>
      {!single && (
        <label className="checkbox-row candidate-selection">
          <input
            ref={selectAllRef}
            type="checkbox"
            checked={allSelected}
            disabled={disabled || !available.length}
            aria-label={available.length > importLimit ? `选择前 ${importLimit} 项` : "全选"}
            onChange={() => onChange(allSelected ? [] : available.slice(0, importLimit).map(({ path }) => path ?? ""))}
          />
          <span role="status">
            全选（已选 <span className="candidate-selection-count">{selected.length}</span> / {available.length} 项
            {available.length > importLimit && "，每次最多 100 项"}）
          </span>
        </label>
      )}
      <ul className="candidate-list">
        {items.map((item) => {
          const path = item.path ?? "";
          const checked = selected.includes(path);
          const description = item.problem || item.description || "";
          const isExpanded = !!expanded[path];
          const canExpand = !item.problem && (description.length > 48 || description.includes("\n"));
          return (
            <li key={path}>
              <div className="candidate-item-row">
                <label className="checkbox-row">
                  <input
                    type={single ? "radio" : "checkbox"}
                    name={group}
                    checked={checked}
                    disabled={disabled || !!item.problem || (!checked && selected.length >= importLimit)}
                    onChange={() => onChange(single ? [path] : checked ? selected.filter((value) => value !== path) : [...selected, path])}
                  />
                  <span className="candidate-item-content">
                    <span className="candidate-item-header">
                      <strong>{item.name}</strong>
                      {(showPath || item.problem) && <small>{path || "仓库根目录"}</small>}
                    </span>
                    {description && (
                      <span
                        className={`candidate-description${!item.problem && !isExpanded ? " is-clamped" : ""}`}
                        title={!item.problem && !isExpanded ? description : undefined}
                      >
                        {description}
                      </span>
                    )}
                  </span>
                </label>
                {canExpand && (
                  <button
                    type="button"
                    className="text-button candidate-description-toggle"
                    aria-expanded={isExpanded}
                    onClick={() => setExpanded((current) => ({ ...current, [path]: !current[path] }))}
                  >
                    {isExpanded ? "收起" : "展开"}
                  </button>
                )}
              </div>
              {checked && detail?.(item)}
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

export function ImportFeedback({ result }: { result: ImportResult | null }) {
  if (!result) return null;
  return (
    <div className="import-feedback">
      <p role="status">
        新增 {result.addedCount ?? 0} 项，已有 {result.existingCount ?? 0} 项
        {result.failures?.length ? `，失败 ${result.failures.length} 项` : ""}。
      </p>
      {result.failures && result.failures.length > 0 && (
        <ul>
          {result.failures.map((failure) => (
            <li key={failure.path}>{failure.path} · {failure.message}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ImportMetadataFields({
  categories,
  existingTags,
  defaultSource,
  initialSource,
  defaultUrl,
  disabled,
  initiallyOpen = false,
}: {
  categories: string[];
  existingTags: string[];
  defaultSource: string;
  initialSource?: string;
  defaultUrl?: string;
  disabled: boolean;
  initiallyOpen?: boolean;
}) {
  const hintId = useId();
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [summary, setSummary] = useState("");
  const [open, setOpen] = useState(initiallyOpen);
  const [categoryText, setCategoryText] = useState("");
  const [tagsText, setTagsText] = useState("");

  function refreshSummary(nextCategory = categoryText, nextTags = tagsText) {
    const form = detailsRef.current?.closest("form");
    const values = form ? importMetadataValues(form) : { purpose: "", upstreamName: "", upstreamUrl: "", notes: "" };
    const category = nextCategory.trim();
    const tags = tagsFrom(nextTags);
    const classification = [category, tags.length ? `${tags.length} 个标签` : ""].filter(Boolean).join(" · ");
    setSummary(classification || (values.purpose || values.upstreamName || values.upstreamUrl || values.notes ? "已填写" : ""));
  }

  return (
    <details
      ref={detailsRef}
      className="disclosure file-import-metadata"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onChange={() => refreshSummary()}
    >
      <summary>整理信息{summary ? <span title={summary}>{summary}</span> : "（选填）"}</summary>
      <fieldset className="field-group" disabled={disabled} aria-describedby={hintId}>
        <legend className="sr-only">整理信息</legend>
        <span className="hint" id={hintId}>应用到本批新收录的 Skill</span>
        <label>短用途<input name="purpose" maxLength={240} /></label>
        <label>来源名称<input name="upstreamName" maxLength={120} placeholder={defaultSource} defaultValue={initialSource} /></label>
        <label>来源链接<input name="upstreamUrl" type="url" maxLength={2048} defaultValue={defaultUrl} /></label>
        <label>分类<input name="category" value={categoryText} onChange={(event) => setCategoryText(event.target.value)} placeholder="选择下方分类，或输入新分类" maxLength={128} /></label>
        <CategorySuggestions
          categories={categories}
          value={categoryText}
          disabled={disabled}
          onSelect={(next) => {
            setCategoryText(next);
            refreshSummary(next, tagsText);
          }}
        />
        <label>
          标签
          <input
            name="tags"
            value={tagsText}
            onChange={(event) => setTagsText(event.target.value)}
            placeholder="输入关键词匹配，或按下方分类点选标签（逗号分隔）"
          />
        </label>
        <TagSuggestions
          tags={existingTags}
          selected={tagsFrom(tagsText)}
          query={trailingTagQuery(tagsText)}
          preferredCategory={categoryText.trim()}
          disabled={disabled}
          onToggle={(tag, replaceTrailing) => {
            setTagsText((current) => {
              const next = replaceTrailing ? applyTagSuggestion(current, tag) : toggleTagText(current, tag);
              refreshSummary(categoryText, next);
              return next;
            });
          }}
        />
        <label>备注<textarea name="notes" rows={3} maxLength={4096} /></label>
      </fieldset>
    </details>
  );
}

function importMetadataValues(form: HTMLFormElement) {
  const values = new FormData(form);
  return {
    category: String(values.get("category") ?? "").trim(),
    tags: tagsFrom(String(values.get("tags") ?? "")),
    purpose: String(values.get("purpose") ?? "").trim(),
    upstreamName: String(values.get("upstreamName") ?? "").trim(),
    upstreamUrl: String(values.get("upstreamUrl") ?? "").trim(),
    notes: String(values.get("notes") ?? ""),
  };
}

export function readImportMetadata(form: HTMLFormElement) {
  const metadata = importMetadataValues(form);
  const { tags, upstreamUrl } = metadata;
  let error = "";
  if (tags.length > 100 || tags.some((tag) => [...tag].length > 128)) {
    error = "最多填写 100 个标签，每个标签最多 128 个字符";
  } else if (upstreamUrl && !isWebURL(upstreamUrl)) {
    error = "请输入以 http:// 或 https:// 开头的来源链接";
  }
  if (error) {
    const details = form.querySelector<HTMLDetailsElement>(".file-import-metadata");
    if (details) details.open = true;
    throw new Error(error);
  }
  return metadata;
}

function directoryInput(input: HTMLInputElement | null) {
  input?.setAttribute("webkitdirectory", "");
}

async function archiveDirectory(files: FileList) {
  const entries = Array.from(files).filter((file) => !file.webkitRelativePath.split("/").slice(1).includes(".git"));
  if (!entries.some((file) => file.name === "SKILL.md")) {
    throw new Error("所选目录中没有找到 SKILL.md");
  }
  const sizeLimit = 64 * 1024 * 1024;
  if (entries.length > 10000 || entries.reduce((total, file) => total + file.size, 0) > sizeLimit) {
    throw new Error("所选目录最多支持 10000 个文件，文件总大小不能超过 64 MiB");
  }

  const { zip } = await import("fflate");
  const contents = Object.fromEntries(await Promise.all(entries.map(async (file) => (
    [file.webkitRelativePath, new Uint8Array(await file.arrayBuffer())] as const
  ))));
  const archive = await new Promise<Uint8Array>((resolve, reject) => {
    zip(contents, (error, data) => error ? reject(error) : resolve(data));
  });
  if (archive.byteLength > sizeLimit) {
    throw new Error("打包后超过 64 MiB，请选择更小的目录");
  }
  const root = entries[0].webkitRelativePath.split("/")[0];
  return new File([archive], `${root}.zip`, { type: "application/zip" });
}

export function UploadIntake({
  skillId,
  directory: initialDirectory = false,
  categories = [],
  existingTags = [],
  onComplete,
  onBusyChange,
}: {
  skillId?: string;
  directory?: boolean;
  categories?: string[];
  existingTags?: string[];
  onComplete: (result: ImportResult, pending?: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const [directory, setDirectory] = useState(initialDirectory);
  const [sourceName, setSourceName] = useState("");
  const [uploadId, setUploadId] = useState("");
  const [items, setItems] = useState<Candidate[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImportResult | null>(null);
  const [existingSkills, setExistingSkills] = useState<Skill[]>([]);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [digests, setDigests] = useState<Record<string, string[]>>({});
  const [makeDefault, setMakeDefault] = useState(true);

  async function read(input: HTMLInputElement, isDirectory: boolean) {
    const files = input.files;
    if (!files?.length) return;
    setDirectory(isDirectory);
    setSourceName(isDirectory ? files[0].webkitRelativePath.split("/")[0] : files[0].name);
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    setResult(null);
    setItems([]);
    setUploadId("");
    setTargets({});
    try {
      const file = isDirectory ? await archiveDirectory(files) : files[0];
      const reply = await stageZip(file);
      const skills = skillId ? [] : await fetchAllSkills(undefined, true);
      const candidates = reply.skills ?? [];
      const matches = skills.filter((skill) => candidates.some((item) => skill.name.trim().toLocaleLowerCase() === item.name.trim().toLocaleLowerCase()));
      const versionIds = skillId ? [skillId] : matches.map((skill) => skill.id);
      const versions = await Promise.all(versionIds.map(async (id) => [
        id,
        (await fetchAllVersions(id)).flatMap((version) => version.contentDigest ? [version.contentDigest] : []),
      ] as const));
      const existingDigests = Object.fromEntries(versions);
      const checkedCandidates = skillId
        ? candidates.map((item) => item.contentDigest && existingDigests[skillId]?.includes(item.contentDigest)
          ? { ...item, problem: "版本一致，内容已存在，无法重复导入。" }
          : item)
        : candidates;
      setDigests(existingDigests);
      setExistingSkills(skills);
      setUploadId(reply.uploadId);
      setItems(checkedCandidates);
      setSelected(checkedCandidates.filter((item) => !item.problem).slice(0, skillId ? 1 : importLimit).map((item) => item.path ?? ""));
    } catch (err) {
      setError(message(err));
      setSourceName("");
    } finally {
      input.value = "";
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  async function commit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !uploadId || !selected.length) return;
    const form = event.currentTarget;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    try {
      const metadata = skillId ? {} : readImportMetadata(form);
      const reply = { addedCount: 0, existingCount: 0, failures: [] as NonNullable<ImportResult["failures"]> };
      for (const path of selected) {
        try {
          const item = items.find((candidate) => (candidate.path ?? "") === path);
          const hasMatch = item && existingSkills.some((skill) => skill.name.trim().toLocaleLowerCase() === item.name.trim().toLocaleLowerCase());
          const part = await commitUpload<ImportResult>({
            uploadId,
            skillPaths: [path],
            targetSkillId: skillId || targets[path] || undefined,
            makeDefault: !!skillId && makeDefault,
            createSeparate: !!hasMatch && !skillId && !targets[path],
            directoryUpload: directory,
            metadata,
          });
          reply.addedCount += part.addedCount ?? 0;
          reply.existingCount += part.existingCount ?? 0;
          reply.failures.push(...(part.failures ?? []));
        } catch (err) {
          reply.failures.push({ path, message: message(err) });
        }
      }
      const failed = new Set(reply.failures.map(({ path }) => path ?? ""));
      const remaining = items.filter((item) => !selected.includes(item.path ?? "") || failed.has(item.path ?? ""));
      setItems(remaining);
      setSelected(remaining.filter((item) => !item.problem).slice(0, skillId ? 1 : importLimit).map((item) => item.path ?? ""));
      const total = {
        ...reply,
        addedCount: (result?.addedCount ?? 0) + (reply.addedCount ?? 0),
        existingCount: (result?.existingCount ?? 0) + (reply.existingCount ?? 0),
      };
      setResult(total);
      onComplete(total, remaining.length > 0);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  return (
    <div className="form-stack">
      <div className="field-stack">
        <span className="field-label">来源文件</span>
        <div className="field-card">
          <div className="field-card-heading">
            {directory ? <FolderPlus size={19} strokeWidth={1.7} aria-hidden="true" /> : <FileArchive size={19} strokeWidth={1.7} aria-hidden="true" />}
            <span>{directory ? "本机文件夹" : "ZIP 文件"}</span>
            <button type="button" className="secondary" disabled={busy} onClick={() => (directory ? fileInput : zipInput).current?.click()}>
              {sourceName ? "更换" : directory ? "添加文件夹" : "选择 ZIP 文件"}
            </button>
            {initialDirectory && (
              <button type="button" className="secondary" disabled={busy} onClick={() => (directory ? zipInput : fileInput).current?.click()}>
                {directory ? "导入 ZIP 文件" : "导入本机文件夹"}
              </button>
            )}
          </div>
          <div className="field-card-value" title={sourceName || undefined}>
            {sourceName || (directory ? "选择包含 SKILL.md 的文件夹" : "选择包含 Skill 的 ZIP 文件")}
          </div>
          <input
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            disabled={busy}
            ref={(input) => { fileInput.current = input; directoryInput(input); }}
            onChange={(event) => void read(event.currentTarget, true)}
          />
          <input
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            accept=".zip,application/zip"
            disabled={busy}
            ref={zipInput}
            onChange={(event) => void read(event.currentTarget, false)}
          />
        </div>
      </div>
      <Failure error={error} />
      <ImportFeedback result={result} />
      {busy && !uploadId && <p role="status"><Loading>正在读取{directory ? "目录" : "ZIP 文件"}…</Loading></p>}
      {uploadId && items.length === 0 && !result && <p className="hint" role="status">未找到 Skill，请检查目录或 ZIP 中是否包含 SKILL.md。</p>}
      {items.length > 0 && (
        <form key={uploadId} className="form-stack intake-preview" onSubmit={commit}>
          <div className="intake-results-heading">
            <h3>{skillId ? "选择要导入的版本内容" : "选择要收录的技能"}</h3>
          </div>
          {directory && <p className="hint">文件夹导入时会在提交后核对文件内容，已有相同内容不会重复创建版本。</p>}
          <CandidatePicker
            items={items}
            selected={selected}
            disabled={busy}
            single={!!skillId}
            onChange={setSelected}
            detail={skillId ? undefined : (item) => {
              const matches = existingSkills.filter((skill) => skill.name.trim().toLocaleLowerCase() === item.name.trim().toLocaleLowerCase());
              if (!matches.length) return null;
              const path = item.path ?? "";
              return (
                <fieldset className="import-matches" disabled={busy}>
                  <legend>发现同名 Skill，选择导入方式</legend>
                  <label className="radio-row">
                    <input type="radio" name={`target-${path}`} checked={!targets[path]} onChange={() => setTargets((current) => ({ ...current, [path]: "" }))} />
                    <span>作为新 Skill 导入</span>
                  </label>
                  {matches.map((skill) => (
                    <label className="radio-row" key={skill.id}>
                      <input
                        type="radio"
                        name={`target-${path}`}
                        checked={targets[path] === skill.id}
                        disabled={!!item.contentDigest && digests[skill.id]?.includes(item.contentDigest)}
                        onChange={() => setTargets((current) => ({ ...current, [path]: skill.id }))}
                      />
                      <span>
                        作为新版本导入{" "}
                        {item.contentDigest && digests[skill.id]?.includes(item.contentDigest) && (
                          <span className="import-match-notice">版本一致，内容已存在，无法重复导入。</span>
                        )}
                        <small>
                          来源：{sourceLabel(skill) === "未标注" ? sourceNames[skill.importKind ?? ""] || "未标注" : sourceLabel(skill)}
                          {skill.localPath ? ` · ${skill.localPath}` : skill.repositoryPath ? ` · ${skill.repositoryPath}` : ""}
                        </small>
                        {skill.defaultVersion && (
                          <small>
                            当前版本：{skill.defaultVersion.contentDigest ? "内容摘要 " : ""}
                            {shortVersion(skill.defaultVersion)} · {versionLabel(skill.defaultVersion)}
                          </small>
                        )}
                        {skill.description && <small>{skill.description}</small>}
                      </span>
                    </label>
                  ))}
                </fieldset>
              );
            }}
          />
          {!skillId && (
            <ImportMetadataFields
              categories={categories}
              existingTags={existingTags}
              defaultSource={directory ? "本机目录" : "ZIP 文件"}
              initialSource={directory ? "本机目录" : "ZIP 文件"}
              disabled={busy}
            />
          )}
          {skillId && (
            <label className="checkbox-row">
              <input type="checkbox" checked={makeDefault} disabled={busy} onChange={(event) => setMakeDefault(event.target.checked)} />
              <span>同时将新版本设为默认版本</span>
            </label>
          )}
          <div className="dialog-actions">
            <button type="submit" disabled={busy || !selected.length}>
              {busy ? (skillId ? <Loading>导入中…</Loading> : <Loading>收录中…</Loading>) : skillId ? "导入版本" : `收录 ${selected.length} 项`}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
