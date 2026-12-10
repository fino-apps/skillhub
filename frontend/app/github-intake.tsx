import { GitBranch } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { findGitHubSkill, importSkill, previewImport } from "@/generated/api-client";
import { matchDiscoveryCandidates } from "./discovery-candidates";
import { message, type Candidate, type ImportResult } from "./library-api";
import { Loading } from "./loading";
import { CandidatePicker, ImportFeedback, ImportMetadataFields, readImportMetadata } from "./local-intake";
import { Failure } from "./skill-ui";

function githubLocation(link: string, overrideRef: string, overridePath: string) {
  const url = new URL(link);
  const [owner, repository, route, ...rest] = url.pathname.split("/").filter(Boolean);
  if (url.protocol !== "https:" || url.hostname !== "github.com" || !owner || !repository || (route && route !== "tree")) {
    throw new Error("请输入 GitHub 仓库或目录链接");
  }
  return {
    repositoryUrl: `https://github.com/${owner}/${repository}`,
    ref: overrideRef || (route === "tree" ? decodeURIComponent(rest[0] || "") : ""),
    skillPath: overridePath || (route === "tree" ? rest.slice(1).map(decodeURIComponent).join("/") : ""),
  };
}

type Preview = {
  resolvedCommitSha: string;
  skills?: Candidate[];
};

export default function GitHubIntake({
  categories,
  existingTags,
  onComplete,
  onBusyChange,
  initialLink = "",
  initialSkillId,
}: {
  categories: string[];
  existingTags: string[];
  onComplete: (result: ImportResult) => void;
  onBusyChange?: (busy: boolean) => void;
  initialLink?: string;
  initialSkillId?: string;
}) {
  const [preview, setPreview] = useState<{ link: string; source: ReturnType<typeof githubLocation>; result: Preview; skillId?: string; matchCount?: number } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<ImportResult | null>(null);
  const [lookup, setLookup] = useState<{ state: "idle" | "loading" | "missing" | "found" | "error"; skillId?: string }>({ state: "idle" });
  const [lookupRetry, setLookupRetry] = useState(0);

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  useEffect(() => {
    if (!preview?.skillId || selected.length !== 1) {
      setLookup({ state: "idle" });
      return;
    }
    const controller = new AbortController();
    setLookup({ state: "loading" });
    void findGitHubSkill<{ skillId?: string }>({ repositoryUrl: preview.source.repositoryUrl, skillPath: selected[0] }, { signal: controller.signal }).then(
      (result) => { if (!controller.signal.aborted) setLookup(result.skillId ? { state: "found", skillId: result.skillId } : { state: "missing" }); },
      () => { if (!controller.signal.aborted) setLookup({ state: "error" }); },
    );
    return () => controller.abort();
  }, [preview, selected, lookupRetry]);

  async function scan(link: string, ref: string, path: string, skillId?: string, signal?: AbortSignal) {
    setPreview(null);
    setFeedback(null);
    setLookup({ state: "idle" });
    setBusy(true);
    setError("");
    try {
      const source = githubLocation(link, ref, path);
      const result = await previewImport<Preview>({ source, scanNested: !!skillId }, { signal });
      if (signal?.aborted) return;
      const matches = skillId ? matchDiscoveryCandidates(result.skills ?? [], skillId) : [];
      setPreview({ link, source, result, skillId, matchCount: matches.length });
      setSelected(skillId
        ? matches.length === 1 && !matches[0].problem ? [matches[0].path ?? ""] : []
        : (result.skills ?? []).filter((skill) => !skill.problem).slice(0, 100).map((skill) => skill.path ?? ""));
    } catch (err) {
      if (!signal?.aborted) setError(message(err));
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    if (!initialLink) return;
    const controller = new AbortController();
    void scan(initialLink, "", "", initialSkillId, controller.signal);
    return () => controller.abort();
  }, [initialLink, initialSkillId]);

  function inspect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    void scan(
      String(values.get("link")).trim(),
      String(values.get("ref")).trim(),
      String(values.get("path")).trim(),
      initialSkillId,
    );
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || !selected.length || busy || (preview.skillId && selected.length === 1 && lookup.state !== "missing")) return;
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      const metadata = readImportMetadata(form);
      const result = await importSkill<ImportResult>({
        repositoryUrl: preview.source.repositoryUrl,
        sourceRef: preview.source.ref,
        commitSha: preview.result.resolvedCommitSha,
        skillPaths: selected,
        metadata,
      });
      if (result.failures?.length) {
        setFeedback(result);
        setSelected(result.failures.map(({ path }) => path ?? ""));
      }
      onComplete(result);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const singleMatch = Boolean(preview?.skillId && preview.matchCount === 1);
  const displayedItems = preview
    ? (preview.skillId && preview.matchCount ? matchDiscoveryCandidates(preview.result.skills ?? [], preview.skillId) : preview.result.skills ?? [])
    : [];
  const hiddenProblems = preview?.skillId && preview.matchCount
    ? (preview.result.skills ?? []).filter((item) => item.problem && !matchDiscoveryCandidates([item], preview.skillId!).length)
    : [];

  return (
    <div className="form-stack">
      <form className="form-stack" onSubmit={inspect} onChange={() => { setPreview(null); setFeedback(null); }}>
        <fieldset className="field-group" disabled={busy}>
          <div className="field-stack">
            <span className="field-label">来源仓库</span>
            <div className="field-card">
              <div className="field-card-heading">
                <GitBranch size={19} strokeWidth={1.7} aria-hidden="true" />
                <span>GitHub 仓库</span>
              </div>
              <label>
                仓库或 Skill 目录链接
                <input name="link" type="url" defaultValue={initialLink} placeholder="https://github.com/owner/repo" required />
              </label>
            </div>
          </div>
          <details className="disclosure">
            <summary>指定版本或仓库路径（选填）</summary>
            <div className="field-group">
              <label>分支、标签或 commit<input name="ref" maxLength={200} /></label>
              <label>仓库内路径<input name="path" placeholder="skills/example" maxLength={1024} /></label>
            </div>
          </details>
        </fieldset>
        <div className="dialog-actions">
          <button className={preview ? "secondary" : undefined} type="submit" disabled={busy}>
            {busy && !preview ? <Loading>扫描中…</Loading> : "扫描技能"}
          </button>
        </div>
      </form>
      <Failure error={error} />
      <ImportFeedback result={feedback} />
      {preview && (
        <div className="intake-preview">
          <div className="intake-results-heading">
            <h3>{preview.result.skills?.length ? "选择要收录的技能" : "扫描结果"}</h3>
            <p className="hint">Git Commit <code className="git-commit">{preview.result.resolvedCommitSha}</code></p>
          </div>
          {(preview.result.skills?.length ?? 0) > 0 ? (
            <form className="form-stack" onSubmit={save}>
              {preview.skillId && preview.matchCount !== 1 && (
                <p className="hint" role="status">
                  {preview.matchCount
                    ? `找到多个与 ${preview.skillId} 匹配的技能，请确认要收录的技能。`
                    : `未精确匹配到 ${preview.skillId}，已列出仓库中的全部技能，请选择要收录的技能。`}
                </p>
              )}
              <CandidatePicker
                items={displayedItems}
                selected={selected}
                onChange={(items) => { setLookup({ state: "idle" }); setSelected(items); }}
                disabled={busy}
                single={singleMatch}
                showPath={!!preview.skillId || displayedItems.length > 1}
              />
              {hiddenProblems.length > 0 && (
                <div className="hint" role="status">
                  其他需要处理的目录：
                  <ul>{hiddenProblems.map((item) => <li key={item.path}>{item.path || "仓库根目录"} · {item.problem}</li>)}</ul>
                </div>
              )}
              {preview.skillId && lookup.state === "loading" && <p role="status"><Loading>正在检查技能库…</Loading></p>}
              {preview.skillId && lookup.state === "error" && (
                <p role="alert" className="error-text">
                  无法检查是否已收录。{" "}
                  <button type="button" className="text-button" onClick={() => setLookupRetry((value) => value + 1)}>重试</button>
                </p>
              )}
              {preview.skillId && lookup.state === "found" && (
                <p role="status">此 Skill 已收录。 <Link to={`/skills/${lookup.skillId}`}>查看技能</Link></p>
              )}
              {(!preview.skillId || selected.length !== 1 || lookup.state !== "found") && (
                <>
                  <ImportMetadataFields
                    categories={categories}
                    existingTags={existingTags}
                    defaultSource={preview.source.repositoryUrl.replace("https://github.com/", "").replace(/\.git$/i, "")}
                    defaultUrl={preview.link}
                    disabled={busy}
                    initiallyOpen={!!preview.skillId}
                  />
                  <div className="dialog-actions">
                    <button
                      type="submit"
                      disabled={busy || !selected.length || (!!preview.skillId && selected.length === 1 && lookup.state !== "missing")}
                    >
                      {busy ? <Loading>收录中…</Loading> : `收录 ${selected.length} 项`}
                    </button>
                  </div>
                </>
              )}
            </form>
          ) : (
            <p className="hint" role="status">没有找到 Skill，请检查仓库或指定路径是否包含 SKILL.md。</p>
          )}
        </div>
      )}
    </div>
  );
}
