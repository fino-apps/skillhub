import { useEffect, useState, type FormEvent } from "react";
import { importSkill, previewImport } from "@/generated/api-client";
import { importSourceName, message, type Candidate, type ImportResult } from "./library-api";
import { matchDiscoveryCandidates } from "./discovery-candidates";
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

export default function GitHubIntake({ categories, existingTags, onComplete, initialLink = "", initialSkillId }: { categories: string[]; existingTags: string[]; onComplete: (result: ImportResult) => void; initialLink?: string; initialSkillId?: string }) {
  const [preview, setPreview] = useState<{ link: string; source: ReturnType<typeof githubLocation>; result: Preview; skillId?: string; matchCount?: number } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<ImportResult | null>(null);

  async function scan(link: string, ref: string, path: string, skillId?: string, signal?: AbortSignal) {
    setPreview(null);
    setFeedback(null);
    setBusy(true);
    setError("");
    try {
      const source = githubLocation(link, ref, path);
      const result = await previewImport<Preview>({ source, scanNested: !!skillId }, { signal });
      if (signal?.aborted) return;
      const matches = skillId ? matchDiscoveryCandidates(result.skills ?? [], skillId) : [];
      setPreview({ link, source, result, skillId, matchCount: matches.length });
      setSelected(skillId
        ? matches.length === 1 ? [matches[0].path ?? ""] : []
        : (result.skills ?? []).slice(0, 100).map((skill) => skill.path ?? ""));
    } catch (err) {
      if (!signal?.aborted) setError(message(err));
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    if (!initialLink || !initialSkillId) return;
    const controller = new AbortController();
    void scan(initialLink, "", "", initialSkillId, controller.signal);
    return () => controller.abort();
  }, [initialLink, initialSkillId]);

  function inspect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const link = String(values.get("link")).trim();
    const ref = String(values.get("ref")).trim();
    const path = String(values.get("path")).trim();
    void scan(link, ref, path, initialSkillId);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || !selected.length || busy) return;
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      const metadata = readImportMetadata(form);
      const result = await importSkill<ImportResult>({
        repositoryUrl: preview.source.repositoryUrl, sourceRef: preview.source.ref,
        commitSha: preview.result.resolvedCommitSha, skillPaths: selected,
        ...metadata,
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

  return <>
    <form className="github-form" onSubmit={inspect} onChange={() => { setPreview(null); setFeedback(null); }}>
      <fieldset className="skill-fields" disabled={busy}>
        <label>仓库或 Skill 目录链接<input name="link" type="url" defaultValue={initialLink} placeholder="https://github.com/owner/repo" required /></label>
        <details className="skill-disclosure">
          <summary>指定版本或仓库路径</summary>
          <div className="skill-fields">
            <label>分支、标签或 commit<input name="ref" maxLength={200} /></label>
            <label>仓库内路径<input name="path" placeholder="skills/example" maxLength={1024} /></label>
          </div>
        </details>
      </fieldset>
      <button className={preview ? "secondary" : undefined} type="submit" disabled={busy}>{busy && !preview ? "扫描中…" : "扫描技能"}</button>
    </form>
    <Failure error={error} />
    <ImportFeedback result={feedback} />
    {preview && <div className="github-preview">
      <p>Commit <code>{preview.result.resolvedCommitSha}</code></p>
      {(preview.result.skills?.length ?? 0) > 0
        ? <form className="github-form" onSubmit={save}>
          {preview.skillId && preview.matchCount !== 1 && <p role="status">{preview.matchCount ? `找到多个与 ${preview.skillId} 匹配的技能，请确认目录。` : `未找到与 ${preview.skillId} 匹配的技能，请确认要收录的目录。`}</p>}
          <CandidatePicker items={preview.skillId && preview.matchCount ? matchDiscoveryCandidates(preview.result.skills ?? [], preview.skillId) : preview.result.skills ?? []} selected={selected} onChange={setSelected} disabled={busy} single={!!preview.skillId} showPath={!!preview.skillId} />
          <ImportMetadataFields categories={categories} existingTags={existingTags} defaultSource={importSourceName("github")} defaultUrl={preview.link} disabled={busy} initiallyOpen={!!preview.skillId} />
          <button type="submit" disabled={busy || !selected.length}>
            {busy ? "收录中…" : `收录 ${selected.length} 项`}
          </button>
        </form>
        : <p role="status">没有找到 Skill</p>}
    </div>}
  </>;
}
