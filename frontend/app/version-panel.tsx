import { t } from "@/i18n";
import { FolderPlus, GitBranch } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { compareSkills, createVersion, previewImport } from "@/generated/api-client";
import { CompareResults, CompareSnapshot, type Change } from "./compare-panel";
import { backendDirectoryLabel, canPickDirectory, message, pickDirectory, type Skill } from "./library-api";
import { DefaultVersionOption } from "./local-intake";
import { Loading } from "./loading";
import { Failure } from "./skill-ui";
import { versionDigest, type SkillVersion } from "./skill-version";

type Preview = { commit?: string; digest?: string; changes?: Change[] };

export default function VersionPanel({
  skill,
  from,
  initialCommit,
  initialRef,
  autoPreview = false,
  onSaved,
  onBusyChange,
  onClose,
}: {
  skill: Skill;
  from: "github" | "folder";
  initialCommit?: string;
  initialRef?: string;
  autoPreview?: boolean;
  onSaved: (version: SkillVersion, madeDefault: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  onClose?: () => void;
}) {
  const [ref, setRef] = useState(initialRef ?? skill.defaultVersion?.sourceRef ?? "");
  const [candidate, setCandidate] = useState(initialCommit || "");
  const [path, setPath] = useState(skill.localPath || "");
  const [notes, setNotes] = useState("");
  const [makeDefault, setDefault] = useState(!skill.defaultVersion?.available);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const started = useRef(false);
  const previewController = useRef<AbortController | null>(null);

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    onBusyChange?.(true);
    setError("");
    try {
      await action();
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) setError(message(err));
    } finally {
      setBusy("");
      onBusyChange?.(false);
    }
  }

  function inspect() {
    setPreview(null);
    const controller = new AbortController();
    previewController.current = controller;
    const version = skill.defaultVersion;
    void run("preview", async () => {
      if (from === "folder") {
        if (!version?.available) {
          setPreview({});
          return;
        }
        const comparison = await compareSkills<{ rightDigest: string; files?: Change[] }>({
          left: { versionId: version.id },
          right: { localPath: path },
        }, { signal: controller.signal });
        setPreview({ digest: comparison.rightDigest, changes: comparison.files ?? [] });
        return;
      }
      const source = { repositoryUrl: skill.repositoryUrl, skillPath: skill.repositoryPath ?? "", ref };
      const { resolvedCommitSha: commit } = await previewImport<{ resolvedCommitSha: string }>({ source: { ...source, ref: candidate || ref } }, { signal: controller.signal });
      if (!version?.available || version.commitSha === commit) {
        setPreview({ commit });
        return;
      }
      const reply = await compareSkills<{ rightDigest: string; files?: Change[] }>({
        left: { versionId: version.id },
        right: { github: { ...source, ref: commit } },
      }, { signal: controller.signal });
      setPreview({ commit, digest: reply.rightDigest, changes: reply.files ?? [] });
    });
  }

  useEffect(() => {
    if (!autoPreview || started.current) return;
    started.current = true;
    inspect();
  }, [autoPreview]);

  function save() {
    void run("save", async () => {
      const result = await createVersion<{ version: SkillVersion }>({
        skillId: skill.id,
        version: {
          notes,
          makeDefault,
          localPath: from === "folder" ? path : undefined,
          expectedDigest: preview?.digest,
          commitSha: preview?.commit,
          sourceRef: from === "github" ? ref : undefined,
        },
      });
      onSaved(result.version, makeDefault);
    });
  }

  const source = from === "folder" ? path : preview?.commit || ref || "仓库默认分支";

  return (
    <div className="form-stack">
      {!preview && autoPreview && busy === "preview" ? (
        <div className="version-preview-loading">
          <p role="status"><Loading>正在加载更新差异…</Loading></p>
          <button type="button" className="secondary" onClick={() => previewController.current?.abort()}>取消加载</button>
        </div>
      ) : !preview && (
        <form className="form-stack" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); inspect(); }}>
          <fieldset className="field-group" disabled={!!busy}>
            {from === "github" ? (
              <div className="field-stack">
                <span className="field-label">来源仓库</span>
                <div className="field-card">
                  <div className="field-card-heading">
                    <GitBranch size={19} strokeWidth={1.7} aria-hidden="true" />
                    <span>GitHub 仓库</span>
                  </div>
                  <div className="version-import-repository">{skill.repositoryUrl}{skill.repositoryPath ? ` / ${skill.repositoryPath}` : ""}</div>
                  <details className="disclosure">
                    <summary>指定分支或版本（选填）</summary>
                    <label>分支、标签或提交编号
                      <input value={ref} maxLength={200} placeholder="仓库默认分支" onChange={(event) => { setRef(event.target.value); setCandidate(""); setPreview(null); }} />
                    </label>
                  </details>
                </div>
              </div>
            ) : (
              <div className="field-stack">
                <span className="field-label">来源目录</span>
                <div className="field-card">
                  <div className="field-card-heading">
                    <FolderPlus size={19} strokeWidth={1.7} aria-hidden="true" />
                    <span>{backendDirectoryLabel}</span>
                    {canPickDirectory && (
                      <button type="button" className="secondary" onClick={() => void run("choose", async () => {
                        const selected = await pickDirectory();
                        if (selected) { setPath(selected); setPreview(null); }
                      })}>选择文件夹</button>
                    )}
                  </div>
                  <label>
                    目录路径
                    <input value={path} onChange={(event) => { setPath(event.target.value); setPreview(null); }} required />
                  </label>
                </div>
              </div>
            )}
          </fieldset>
          {candidate && <details className="disclosure"><summary>待预览的提交编号</summary><code className="git-commit">{candidate}</code></details>}
          <div className="dialog-actions">
            <button type="submit" disabled={!!busy}>
              {busy === "preview" ? <Loading>读取中…</Loading> : autoPreview && error ? "重试加载" : "预览差异"}
            </button>
          </div>
        </form>
      )}
      <Failure error={error} />
      {preview && (
        <>
          <div className="file-import-source">
            <details className="disclosure">
              <summary>{from === "folder" ? "文件夹路径" : "来源版本"}</summary>
              <code className="git-commit">{source}</code>
            </details>
            <button type="button" className="text-button" disabled={!!busy} onClick={() => { setPreview(null); setError(""); }}>
              {from === "folder" ? "更换目录" : "更换版本来源"}
            </button>
          </div>
          {preview.changes && (
            <>
              <details className="disclosure">
                <summary>查看内容摘要</summary>
                <div className="compare-sources">
                  <CompareSnapshot label="技能库默认版本" digest={skill.defaultVersion && versionDigest(skill.defaultVersion)} />
                  <CompareSnapshot label={from === "folder" ? backendDirectoryLabel : "GitHub 版本"} digest={preview.digest} />
                </div>
              </details>
              <p className="hint">以下是新版本相对于默认版本的变化。</p>
              <CompareResults files={preview.changes} />
            </>
          )}
          {preview.commit && preview.commit === skill.defaultVersion?.commitSha && (
            <>
              <p role="status">已是当前默认版本，无需更新。</p>
              {onClose && <div className="dialog-actions"><button type="button" className="secondary" onClick={onClose}>{t("wm.actions.done")}</button></div>}
            </>
          )}
          {!skill.defaultVersion?.available && <p className="hint">默认版本不可用于比较，仍可保存此版本。</p>}
          {!(preview.commit && preview.commit === skill.defaultVersion?.commitSha) && (
            <>
              <fieldset className="field-group" disabled={!!busy}>
                <label>版本备注<input value={notes} maxLength={4096} onChange={(event) => setNotes(event.target.value)} /></label>
                <DefaultVersionOption checked={makeDefault} onChange={setDefault} />
              </fieldset>
              <div className="dialog-actions">
                <button type="button" disabled={!!busy} onClick={save}>{busy === "save" ? <Loading>保存中…</Loading> : "保存新版本"}</button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
