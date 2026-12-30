import { t } from "@/i18n";
import { useEffect, useState, type FormEvent } from "react";
import ReactDiffViewer from "react-diff-viewer-continued";
import { compareSkills, scanProject } from "@/generated/api-client";
import { canPickDirectory, fetchAllSkills, fetchAllVersions, localCandidate, pickDirectory, type Candidate, type Skill } from "./library-api";
import { Loading } from "./loading";
import { Failure } from "./skill-ui";
import { ignoredSkillDirOf } from "./skill-ignore";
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
          : <span>{loading ? <Loading>{t("ui.comparing")}</Loading> : t("remaining.digest.unavailable")}</span>}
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
        if (!controller.signal.aborted) setError(t("remaining.unable.to.compare.versions.try.again"));
      });
    return () => controller.abort();
  }, [defaultVersion.id, selected, retry]);

  return (
    <div className="form-stack">
      <div className="compare-sources">
        <div className="field-stack">
          <span className="field-label">{t("ui.default.version")}</span>
          <div className="compare-source-readonly" title={versionDigest(defaultVersion)}>{versionTitle(defaultVersion, versions)}</div>
        </div>
        <label className="field-stack">
          <span className="field-label">{t("remaining.compare.versions")}</span>
          <select value={selected} onChange={(event) => setSelected(event.target.value)}>
            {versions.filter((version) => version.available && version.id !== defaultVersion.id).map((version) => (
              <option key={version.id} value={version.id} title={versionDigest(version)}>{versionTitle(version, versions)}{version.notes && ` · ${version.notes.slice(0, 40)}`}</option>
            ))}
          </select>
        </label>
      </div>
      <p className="hint">{t("remaining.compare.the.selected.version.against.the")}</p>
      {error ? (
        <p className="inline-alert" role="alert">
          {error}
          <button type="button" className="text-button" onClick={() => setRetry((value) => value + 1)}>{t("common.retry")}</button>
        </p>
      ) : changes ? (
        changes.length ? <CompareResults files={changes} /> : <p role="status">{t("remaining.the.selected.version.matches.the.default")}</p>
      ) : (
        <p role="status"><Loading>{t("ui.comparing")}</Loading></p>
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
      if (!skills.length) setFeedback(t("remaining.no.skills.found.in.this.directory"));
    } catch {
      setFeedback(t("remaining.unable.to.scan.check.the.directory"));
    } finally {
      setScanning(false);
    }
  }

  return (
    <div className="compare-local">
      <label>
        {t(canPickDirectory ? "common.localDirectory" : "common.backendDirectory")}
        <input value={path} onChange={(event) => { onChange(event.target.value); setFound([]); setFeedback(""); }} placeholder="/path/to/project" required disabled={scanning} />
      </label>
      <div className="action-row">
        {canPickDirectory && (
          <button type="button" className="secondary" disabled={scanning} onClick={() => {
            void pickDirectory().then((dir) => { if (dir) { onChange(dir); setFound([]); } }, () => setFeedback(t("remaining.unable.to.open.the.folder.picker")));
          }}>{t("review.choose.folder")}</button>
        )}
        <button type="button" className="secondary" disabled={scanning || !path.trim()} onClick={() => void scan()}>
          {scanning ? <Loading>{t("remaining.scanning")}</Loading> : t("remaining.scan.project")}
        </button>
      </div>
      {found.length > 0 && (
        <label>
          {t("remaining.select.skill")}
          <select defaultValue="" onChange={(event) => {
            const relative = event.target.value;
            if (relative) onChange(localCandidate(base, relative));
          }}>
            <option value="" disabled>{t("remaining.select.a.scan.result")}</option>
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
      {t("detail.colVersion")}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="" disabled={!skill.defaultVersion?.available}>
          {skill.defaultVersion?.available ? t("compare.defaultVersion", { version: versionTitle(skill.defaultVersion, versions) }) : t("remaining.default.version.unavailable")}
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
      () => { if (!controller.signal.aborted) setError(t("remaining.unable.to.load.versions.select.the")); },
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
      () => { if (!controller.signal.aborted) setSkillsError(t("remaining.unable.to.load.other.skills.reopen")); },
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
      setError(reason instanceof Error && reason.message !== "bad request" ? reason.message : t("remaining.unable.to.compare.check.the.directory"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form-stack">
      <form className="form-stack" onSubmit={submit}>
        <div className="compare-sources">
          <fieldset className="compare-source" disabled={busy}>
            <legend>{t("remaining.base.version")}</legend>
            <div className="compare-source-body">
              <div className="field-stack">
                <span className="field-label">{t("library.table.colSource")}</span>
                <div className="compare-source-readonly" title={skill.name}>{t("compare.currentSkill", { name: skill.name })}</div>
              </div>
              <VersionSelect skill={skill} versions={versions} value={left} onChange={(value) => {
                setLeft(value);
                setChanges(null);
                setError("");
              }} />
            </div>
          </fieldset>
          <fieldset className="compare-source" disabled={busy}>
            <legend>{t("remaining.compare.against")}</legend>
            <div className="compare-source-body">
              <label>
                {t("library.table.colSource")}
                <select value={right.skillId} onChange={(event) => {
                  const id = event.target.value;
                  changeTarget({ ...right, skillId: id, versionId: id === skill.id && !skill.defaultVersion?.available ? left : "" });
                }}>
                  <option value={skill.id}>{t("remaining.versions.of.this.skill")}</option>
                  <option value="">{t(canPickDirectory ? "common.localDirectory" : "common.backendDirectory")}</option>
                  {skills.length > 0 && (
                    <optgroup label={t("remaining.other.skills")}>
                      {skills.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </optgroup>
                  )}
                </select>
              </label>
              {loadingSkills && <p className="hint" role="status"><Loading>{t("remaining.loading.other.skills")}</Loading></p>}
              <Failure error={skillsError} />
              {target === skill && <VersionSelect skill={skill} versions={versions} value={right.versionId} onChange={(versionId) => changeTarget({ ...right, versionId })} />}
              {target && target !== skill && <OtherSkillVersion key={target.id} skill={target} value={right.versionId} onChange={(versionId) => changeTarget({ ...right, versionId })} />}
              {!right.skillId && <LocalSource path={right.path} onChange={(path) => changeTarget({ ...right, path })} />}
              {sameVersion && <p className="hint">{t("remaining.select.a.different.version.or.source")}</p>}
            </div>
          </fieldset>
        </div>
        <div className="dialog-actions">
          <button type="submit" disabled={busy || !canSubmit}>{busy ? <Loading>{t("remaining.comparing")}</Loading> : t("remaining.compare")}</button>
        </div>
      </form>
      <Failure error={error} />
      {changes && (
        <>
          <p className="hint">{t("remaining.view.additions.modifications.and.deletions.relative")}</p>
          <CompareResults files={changes} />
        </>
      )}
    </div>
  );
}

const diffLineRenderLimit = 2000;
const diffCharRenderLimit = 200_000;

function lineCount(text: string) {
  if (!text) return 0;
  const trimmed = text.endsWith("\n") ? text.slice(0, -1) : text;
  let count = 1;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed.charCodeAt(i) === 10) count++;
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
        <p className="hint">{t("compare.large", { lines: diffLineRenderLimit, kb: Math.round(diffCharRenderLimit / 1000) })}</p>
        <button type="button" className="secondary" onClick={() => setForceRender(true)}>{t("remaining.render.diff.anyway")}</button>
      </div>
    );
  }

  return (
    <div className="compare-content" tabIndex={0} role="region" aria-label={label}>
      <div className="compare-content-toolbar">
        <button type="button" className="text-button" aria-pressed={showFullFile} onClick={() => setShowFullFile((value) => !value)}>{showFullFile ? t("remaining.show.changes.only") : t("remaining.show.entire.file")}</button>
        <button type="button" className="text-button" aria-pressed={wrapLines} onClick={() => setWrapLines((value) => !value)}>{t("remaining.wrap.lines")}</button>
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

const changeKeys = { added: "compare.added", modified: "compare.modified", removed: "compare.removed" } as const;

function changeLabel(kind: string) {
  if (kind.endsWith("ADDED")) return "added";
  if (kind.endsWith("DELETED")) return "removed";
  return "modified";
}

export function CompareResults({ files }: { files: Change[] }) {
  const [selectedPath, setSelectedPath] = useState("");

  if (!files.length) return <p className="empty-state">{t("remaining.contents.match")}</p>;
  const primaryFiles = files.filter((file) => !ignoredSkillDirOf(file.path));
  const ignoredFiles = files.filter((file) => ignoredSkillDirOf(file.path));
  const displayFiles = primaryFiles.length ? primaryFiles : files;
  const selected = files.find((file) => file.path === selectedPath) ?? displayFiles.find((file) => file.path === "SKILL.md") ?? displayFiles[0];
  const counts = { added: 0, modified: 0, removed: 0 };
  for (const file of files) counts[changeLabel(file.kind)]++;
  const summary = Object.entries(counts).filter(([, count]) => count).map(([label, count]) => `${t(changeKeys[label as keyof typeof changeKeys])} ${count}`).join(" · ");
  const hasTextDiff = !selected.binary && (selected.leftText !== undefined || selected.rightText !== undefined || !selected.detail);

  return (
    <div className="compare-results">
      <div className="compare-summary" role="status">
        <strong>{t("compare.changedCount", { count: files.length })}</strong>
        <span>{summary}</span>
      </div>
      {displayFiles.length > 1 && (
        <div className="compare-files" role="group" aria-label={t("remaining.changed.files")}>
          {displayFiles.map((file) => (
            <button
              type="button"
              key={file.path}
              className={selected.path === file.path ? "is-selected" : ""}
              aria-pressed={selected.path === file.path}
              onClick={() => setSelectedPath(file.path)}
            >
              <span>{t(changeKeys[changeLabel(file.kind)])}</span>
              <span title={file.path}>{file.path === "SKILL.md" ? t("content.instructions") : file.path}</span>
            </button>
          ))}
        </div>
      )}
      {primaryFiles.length > 0 && ignoredFiles.length > 0 && (
        <details className="disclosure">
          <summary>{t("compare.ignoredCount", { count: ignoredFiles.length })}</summary>
          <div className="compare-files" role="group" aria-label={t("remaining.changed.files.in.dependency.and.cache")}>
            {ignoredFiles.map((file) => (
              <button
                type="button"
                key={file.path}
                className={selected.path === file.path ? "is-selected" : ""}
                aria-pressed={selected.path === file.path}
                onClick={() => setSelectedPath(file.path)}
              >
                <span>{t(changeKeys[changeLabel(file.kind)])}</span>
                <span title={file.path}>{file.path}</span>
              </button>
            ))}
          </div>
        </details>
      )}
      <div className="compare-reader">
        <p className="hint" title={selected.path}>{selected.path === "SKILL.md" ? t("content.instructions") : selected.path}</p>
        {hasTextDiff ? (
          <TextDiffViewer
            key={selected.path}
            label={t("compare.fileDiff", { path: selected.path })}
            oldValue={selected.leftText ?? ""}
            newValue={selected.rightText ?? ""}
          />
        ) : (
          <div className="compare-content" key={selected.path} tabIndex={0} role="region" aria-label={t("compare.fileDiff", { path: selected.path })}>
            {selected.detail && <p>{selected.detail}</p>}
            {selected.binary && <p>{t("remaining.this.file.cannot.be.compared.as")}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
