import { useEffect, useState, type FormEvent } from "react";
import ReactDiffViewer from "react-diff-viewer-continued";
import { compareSkills, scanProject } from "@/generated/api-client";
import { backendDirectoryLabel, canPickDirectory, fetchAllSkills, fetchAllVersions, localCandidate, pickDirectory, type Candidate, type Skill } from "./library-api";
import { Loading } from "./loading";
import { Failure } from "./skill-ui";
import { shortVersion, versionDigest, versionTitle, type SkillVersion } from "./skill-version";

type Source = { skillId: string; versionId: string; path: string };
export type Change = { path: string; kind: string; binary?: boolean; leftText?: string; rightText?: string; detail?: string };

export function CompareSnapshot({
  label,
  digest,
  versions = [],
  loading = false,
}: {
  label: string;
  digest?: string;
  versions?: SkillVersion[];
  loading?: boolean;
}) {
  return (
    <div className="field-stack">
      <span className="field-label">{label}</span>
      <div className="compare-source-readonly is-muted">
        {digest
          ? <code title={digest}>{shortVersion({ id: "", contentDigest: digest }, versions)}</code>
          : <span>{loading ? <Loading>正在比较…</Loading> : "摘要不可用"}</span>}
      </div>
    </div>
  );
}

export function VersionCompare({
  defaultVersion,
  versions,
  initialVersion,
}: {
  defaultVersion: SkillVersion;
  versions: SkillVersion[];
  initialVersion: SkillVersion;
}) {
  const [selected, setSelected] = useState(initialVersion.id);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setChanges(null);
    setError("");
    void compareSkills<{ files?: Change[] }>({ left: { versionId: defaultVersion.id }, right: { versionId: selected } }, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setChanges(result.files ?? []); }, () => {
        if (!controller.signal.aborted) setError("无法比较版本，请重试。");
      });
    return () => controller.abort();
  }, [defaultVersion.id, selected, retry]);

  return (
    <div className="form-stack">
      <div className="compare-sources">
        <div className="field-stack">
          <span className="field-label">默认版本</span>
          <div className="compare-source-readonly" title={versionDigest(defaultVersion)}>{versionTitle(defaultVersion, versions)}</div>
        </div>
        <label className="field-stack">
          <span className="field-label">对比版本</span>
          <select value={selected} onChange={(event) => setSelected(event.target.value)}>
            {versions.filter((version) => version.available && version.id !== defaultVersion.id).map((version) => (
              <option key={version.id} value={version.id} title={versionDigest(version)}>{versionTitle(version, versions)}{version.notes && ` · ${version.notes.slice(0, 40)}`}</option>
            ))}
          </select>
        </label>
      </div>
      <p className="hint">以默认版本为准，查看所选版本增加、修改或删除的内容。</p>
      {error ? (
        <p className="inline-alert" role="alert">
          {error}
          <button type="button" className="text-button" onClick={() => setRetry((value) => value + 1)}>重试</button>
        </p>
      ) : changes ? (
        changes.length ? <CompareResults files={changes} /> : <p role="status">默认版本与所选版本内容一致。</p>
      ) : (
        <p role="status"><Loading>正在比较…</Loading></p>
      )}
    </div>
  );
}

function LocalSource({ path, onChange }: { path: string; onChange: (path: string) => void }) {
  const [found, setFound] = useState<Candidate[]>([]);
  const [base, setBase] = useState("");
  const [scanning, setScanning] = useState(false);
  const [feedback, setFeedback] = useState("");

  async function scan() {
    const projectPath = path.trim();
    if (!projectPath) return;
    setScanning(true);
    setFeedback("");
    setFound([]);
    try {
      const result = await scanProject<{ skills?: Candidate[] }>({ projectPath });
      const skills = result.skills ?? [];
      setFound(skills);
      setBase(projectPath);
      if (!skills.length) setFeedback("这个目录下没有找到技能。");
    } catch {
      setFeedback("无法扫描，请检查目录路径。");
    } finally {
      setScanning(false);
    }
  }

  return (
    <div className="compare-local">
      <label>
        {backendDirectoryLabel}
        <input value={path} onChange={(event) => { onChange(event.target.value); setFound([]); setFeedback(""); }} placeholder="/path/to/project" required disabled={scanning} />
      </label>
      <div className="action-row">
        {canPickDirectory && (
          <button type="button" className="secondary" disabled={scanning} onClick={() => {
            void pickDirectory().then((dir) => { if (dir) { onChange(dir); setFound([]); } }, () => setFeedback("无法打开目录选择器，请输入路径。"));
          }}>选择文件夹</button>
        )}
        <button type="button" className="secondary" disabled={scanning || !path.trim()} onClick={() => void scan()}>
          {scanning ? <Loading>扫描中…</Loading> : "扫描项目"}
        </button>
      </div>
      {found.length > 0 && (
        <label>
          选择技能
          <select defaultValue="" onChange={(event) => {
            const relative = event.target.value;
            if (relative) onChange(localCandidate(base, relative));
          }}>
            <option value="" disabled>选择扫描结果</option>
            {found.map((skill) => (
              <option key={skill.path} value={skill.path} disabled={!!skill.problem}>
                {skill.name}{skill.problem ? ` · ${skill.problem}` : ""}
              </option>
            ))}
          </select>
        </label>
      )}
      {feedback && <p className="hint" role="status">{feedback}</p>}
    </div>
  );
}

function VersionSelect({
  skill,
  versions,
  value,
  onChange,
}: {
  skill: Skill;
  versions: SkillVersion[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label>
      版本
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="" disabled={!skill.defaultVersion?.available}>
          {skill.defaultVersion?.available ? `默认版本 · ${versionTitle(skill.defaultVersion, versions)}` : "默认版本不可用"}
        </option>
        {versions.filter((version) => version.available && version.id !== skill.defaultVersion?.id).map((version) => (
          <option key={version.id} value={version.id} title={versionDigest(version)}>{versionTitle(version, versions)}{version.notes && ` · ${version.notes.slice(0, 40)}`}</option>
        ))}
      </select>
    </label>
  );
}

function OtherSkillVersion({ skill, value, onChange }: { skill: Skill; value: string; onChange: (value: string) => void }) {
  const [versions, setVersions] = useState<SkillVersion[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetchAllVersions(skill.id, controller.signal).then(
      (items) => { if (!controller.signal.aborted) setVersions(items); },
      () => { if (!controller.signal.aborted) setError("版本加载失败，请重新选择技能。"); },
    );
    return () => controller.abort();
  }, [skill.id]);

  return (
    <>
      <VersionSelect skill={skill} versions={versions} value={value} onChange={onChange} />
      <Failure error={error} />
    </>
  );
}

function location(source: Source) {
  if (source.versionId) return { versionId: source.versionId };
  if (source.skillId) return { currentSkillId: source.skillId };
  return { localPath: source.path.trim() };
}

export default function ComparePanel({ skill, versions, candidate }: { skill: Skill; versions: SkillVersion[]; candidate?: string }) {
  const defaultId = skill.defaultVersion?.id;
  const [left, setLeft] = useState(() => skill.defaultVersion?.available ? "" : versions.find((version) => version.available)?.id ?? "");
  const [right, setRight] = useState<Source>(() => {
    const baseId = left || defaultId;
    const alternative = versions.find((item) => item.available && item.id !== baseId);
    return { skillId: skill.id, versionId: candidate && candidate !== baseId ? candidate : alternative?.id ?? left, path: "" };
  });
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loadingSkills, setLoadingSkills] = useState(true);
  const [skillsError, setSkillsError] = useState("");
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void fetchAllSkills(controller.signal).then(
      (items) => { if (!controller.signal.aborted) setSkills(items.filter((item) => item.id !== skill.id)); },
      () => { if (!controller.signal.aborted) setSkillsError("其他技能加载失败，请重新打开对比。"); },
    ).finally(() => { if (!controller.signal.aborted) setLoadingSkills(false); });
    return () => controller.abort();
  }, [skill.id]);

  const target = right.skillId === skill.id ? skill : skills.find((item) => item.id === right.skillId);
  const sameVersion = target === skill && left === right.versionId;
  const canSubmit = right.skillId
    ? !!(right.versionId || target?.defaultVersion?.available) && !sameVersion
    : !!right.path.trim();

  function changeTarget(value: Source) {
    setRight(value);
    setChanges(null);
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canSubmit) return;
    setBusy(true);
    setError("");
    setChanges(null);
    try {
      const result = await compareSkills<{ files?: Change[] }>({ left: location({ skillId: skill.id, versionId: left, path: "" }), right: location(right) });
      setChanges(result.files ?? []);
    } catch (reason) {
      setError(reason instanceof Error && reason.message !== "bad request" ? reason.message : "无法对比，请检查目录及文件大小。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form-stack">
      <form className="form-stack" onSubmit={submit}>
        <div className="compare-sources">
          <fieldset className="compare-source" disabled={busy}>
            <legend>基准版本</legend>
            <div className="compare-source-body">
              <div className="field-stack">
                <span className="field-label">来源</span>
                <div className="compare-source-readonly" title={skill.name}>当前技能 · {skill.name}</div>
              </div>
              <VersionSelect skill={skill} versions={versions} value={left} onChange={(value) => {
                setLeft(value);
                setChanges(null);
                setError("");
              }} />
            </div>
          </fieldset>
          <fieldset className="compare-source" disabled={busy}>
            <legend>对比对象</legend>
            <div className="compare-source-body">
              <label>
                来源
                <select value={right.skillId} onChange={(event) => {
                  const id = event.target.value;
                  changeTarget({ ...right, skillId: id, versionId: id === skill.id && !skill.defaultVersion?.available ? left : "" });
                }}>
                  <option value={skill.id}>当前技能的版本</option>
                  <option value="">{backendDirectoryLabel}</option>
                  {skills.length > 0 && (
                    <optgroup label="其他技能">
                      {skills.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </optgroup>
                  )}
                </select>
              </label>
              {loadingSkills && <p className="hint" role="status"><Loading>正在加载其他技能…</Loading></p>}
              <Failure error={skillsError} />
              {target === skill && <VersionSelect skill={skill} versions={versions} value={right.versionId} onChange={(versionId) => changeTarget({ ...right, versionId })} />}
              {target && target !== skill && <OtherSkillVersion key={target.id} skill={target} value={right.versionId} onChange={(versionId) => changeTarget({ ...right, versionId })} />}
              {!right.skillId && <LocalSource path={right.path} onChange={(path) => changeTarget({ ...right, path })} />}
              {sameVersion && <p className="hint">请选择不同的版本或切换来源。</p>}
            </div>
          </fieldset>
        </div>
        <div className="dialog-actions">
          <button type="submit" disabled={busy || !canSubmit}>{busy ? <Loading>对比中…</Loading> : "开始对比"}</button>
        </div>
      </form>
      <Failure error={error} />
      {changes && (
        <>
          <p className="hint">以基准版本为准，查看对比对象增加、修改或删除的内容。</p>
          <CompareResults files={changes} />
        </>
      )}
    </div>
  );
}

const diffLineRenderLimit = 2000;
const diffCharRenderLimit = 200_000;
const ignoredCompareDirs = new Set([".git", "node_modules", ".venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache"]);

function ignoredDirOf(filePath: string) {
  const parts = filePath.replace(/\\/g, "/").split("/");
  for (let i = 0; i < parts.length - 1; i++) {
    if (ignoredCompareDirs.has(parts[i])) return parts[i];
  }
  return "";
}

function lineCount(text: string) {
  if (!text) return 0;
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

export function TextDiffViewer({
  label,
  oldValue,
  newValue,
}: {
  label: string;
  oldValue: string;
  newValue: string;
}) {
  const [dark, setDark] = useState(document.documentElement.dataset.theme === "dark");
  const [showFullFile, setShowFullFile] = useState(false);
  const [wrapLines, setWrapLines] = useState(true);
  const [forceRender, setForceRender] = useState(false);

  useEffect(() => {
    const observer = new MutationObserver(() => setDark(document.documentElement.dataset.theme === "dark"));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-palette"] });
    return () => observer.disconnect();
  }, []);

  const tooLargeToAutoRender = !forceRender && (
    oldValue.length + newValue.length > diffCharRenderLimit
    || lineCount(oldValue) > diffLineRenderLimit
    || lineCount(newValue) > diffLineRenderLimit
  );

  const themeVars = {
    diffViewerBackground: "var(--surface)",
    diffViewerColor: "var(--text)",
    gutterBackground: "var(--surface-recessed)",
    gutterColor: "var(--muted)",
    emptyLineBackground: "var(--surface-recessed)",
    codeFoldBackground: "var(--surface-muted)",
    codeFoldGutterBackground: "var(--surface-muted)",
    codeFoldContentColor: "var(--muted)",
  };

  if (tooLargeToAutoRender) {
    return (
      <div className="compare-content" tabIndex={0} role="region" aria-label={label}>
        <p className="hint">文件内容较大（超过 {diffLineRenderLimit} 行或 {Math.round(diffCharRenderLimit / 1000)} KB），默认未展开差异以避免界面卡顿。</p>
        <button type="button" className="secondary" onClick={() => setForceRender(true)}>仍然渲染差异</button>
      </div>
    );
  }

  return (
    <div className="compare-content" tabIndex={0} role="region" aria-label={label}>
      <div className="compare-content-toolbar">
        <button type="button" className="text-button" aria-pressed={showFullFile} onClick={() => setShowFullFile((value) => !value)}>{showFullFile ? "只看变化" : "显示完整文件"}</button>
        <button type="button" className="text-button" aria-pressed={wrapLines} onClick={() => setWrapLines((value) => !value)}>自动换行</button>
      </div>
      <ReactDiffViewer
        oldValue={oldValue}
        newValue={newValue}
        splitView={false}
        showDiffOnly={!showFullFile}
        useDarkTheme={dark}
        styles={{
          variables: { light: themeVars, dark: themeVars },
          ...(wrapLines ? { diffContainer: { minWidth: 0, pre: { width: "100%" } } } : {}),
        }}
      />
    </div>
  );
}

function changeLabel(kind: string) {
  if (kind.endsWith("ADDED")) return "新增";
  if (kind.endsWith("DELETED")) return "删除";
  return "修改";
}

export function CompareResults({ files }: { files: Change[] }) {
  const [selectedPath, setSelectedPath] = useState("");

  if (!files.length) return <p className="empty-state">内容一致。</p>;
  const primaryFiles = files.filter((file) => !ignoredDirOf(file.path));
  const ignoredFiles = files.filter((file) => ignoredDirOf(file.path));
  const displayFiles = primaryFiles.length ? primaryFiles : files;
  const selected = files.find((file) => file.path === selectedPath) ?? displayFiles.find((file) => file.path === "SKILL.md") ?? displayFiles[0];
  const counts = { 新增: 0, 修改: 0, 删除: 0 };
  for (const file of files) counts[changeLabel(file.kind)]++;
  const summary = Object.entries(counts).filter(([, count]) => count).map(([label, count]) => `${label} ${count}`).join(" · ");
  const hasTextDiff = !selected.binary && (selected.leftText !== undefined || selected.rightText !== undefined || !selected.detail);

  return (
    <div className="compare-results">
      <div className="compare-summary" role="status">
        <strong>{files.length} 个文件有变化</strong>
        <span>{summary}</span>
      </div>
      {displayFiles.length > 1 && (
        <div className="compare-files" role="group" aria-label="有变化的文件">
          {displayFiles.map((file) => (
            <button
              type="button"
              key={file.path}
              className={selected.path === file.path ? "is-selected" : ""}
              aria-pressed={selected.path === file.path}
              onClick={() => setSelectedPath(file.path)}
            >
              <span>{changeLabel(file.kind)}</span>
              <span title={file.path}>{file.path === "SKILL.md" ? "使用说明" : file.path}</span>
            </button>
          ))}
        </div>
      )}
      {primaryFiles.length > 0 && ignoredFiles.length > 0 && (
        <details className="disclosure">
          <summary>依赖与缓存目录（已折叠 {ignoredFiles.length} 个文件）</summary>
          <div className="compare-files" role="group" aria-label="依赖与缓存目录中的变化文件">
            {ignoredFiles.map((file) => (
              <button
                type="button"
                key={file.path}
                className={selected.path === file.path ? "is-selected" : ""}
                aria-pressed={selected.path === file.path}
                onClick={() => setSelectedPath(file.path)}
              >
                <span>{changeLabel(file.kind)}</span>
                <span title={file.path}>{file.path}</span>
              </button>
            ))}
          </div>
        </details>
      )}
      <div className="compare-reader">
        <p className="hint" title={selected.path}>{selected.path === "SKILL.md" ? "使用说明" : selected.path}</p>
        {hasTextDiff ? (
          <TextDiffViewer
            key={selected.path}
            label={`${selected.path} 的差异`}
            oldValue={selected.leftText ?? ""}
            newValue={selected.rightText ?? ""}
          />
        ) : (
          <div className="compare-content" key={selected.path} tabIndex={0} role="region" aria-label={`${selected.path} 的差异`}>
            {selected.detail && <p>{selected.detail}</p>}
            {selected.binary && <p>该文件无法按文字对比，请导出后查看。</p>}
          </div>
        )}
      </div>
    </div>
  );
}
