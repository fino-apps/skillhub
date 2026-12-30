import { t } from "@/i18n";
import { FolderPlus, GitBranch } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { compareSkills, createVersion, previewImport } from "@/generated/api-client";
import { CompareResults, CompareSnapshot, type Change } from "./compare-panel";
import { canPickDirectory, message, pickDirectory, type Skill } from "./library-api";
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

  const source = from === "folder" ? path : preview?.commit || ref || t("ghUpdate.refPlaceholder");

  return (
    <div className="form-stack">
      {!preview && autoPreview && busy === "preview" ? (
        <div className="version-preview-loading">
          <p role="status"><Loading>{t("remaining.loading.update.diff")}</Loading></p>
          <button type="button" className="secondary" onClick={() => previewController.current?.abort()}>{t("remaining.cancel.loading")}</button>
        </div>
      ) : !preview && (
        <form className="form-stack" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); inspect(); }}>
          <fieldset className="field-group" disabled={!!busy}>
            {from === "github" ? (
              <div className="field-stack">
                <span className="field-label">{t("remaining.source.repository")}</span>
                <div className="field-card">
                  <div className="field-card-heading">
                    <GitBranch size={19} strokeWidth={1.7} aria-hidden="true" />
                    <span>{t("version.githubRepo")}</span>
                  </div>
                  <div className="version-import-repository">{skill.repositoryUrl}{skill.repositoryPath ? ` / ${skill.repositoryPath}` : ""}</div>
                  <details className="disclosure">
                    <summary>{t("remaining.specify.branch.or.version.optional")}</summary>
                    <label>{t("remaining.branch.tag.or.commit")}
                      <input value={ref} maxLength={200} placeholder={t("ghUpdate.refPlaceholder")} onChange={(event) => { setRef(event.target.value); setCandidate(""); setPreview(null); }} />
                    </label>
                  </details>
                </div>
              </div>
            ) : (
              <div className="field-stack">
                <span className="field-label">{t("remaining.source.folder")}</span>
                <div className="field-card">
                  <div className="field-card-heading">
                    <FolderPlus size={19} strokeWidth={1.7} aria-hidden="true" />
                    <span>{t(canPickDirectory ? "common.localDirectory" : "common.backendDirectory")}</span>
                    {canPickDirectory && (
                      <button type="button" className="secondary" onClick={() => void run("choose", async () => {
                        const selected = await pickDirectory();
                        if (selected) { setPath(selected); setPreview(null); }
                      })}>{t("review.choose.folder")}</button>
                    )}
                  </div>
                  <label>
                    {t("remaining.folder.path")}
                    <input value={path} onChange={(event) => { setPath(event.target.value); setPreview(null); }} required />
                  </label>
                </div>
              </div>
            )}
          </fieldset>
          {candidate && <details className="disclosure"><summary>{t("remaining.commit.to.preview")}</summary><code className="git-commit">{candidate}</code></details>}
          <div className="dialog-actions">
            <button type="submit" disabled={!!busy}>
              {busy === "preview" ? <Loading>{t("common.loading")}</Loading> : autoPreview && error ? t("remaining.retry.loading") : t("remaining.preview.diff")}
            </button>
          </div>
        </form>
      )}
      <Failure error={error} />
      {preview && (
        <>
          <div className="file-import-source">
            <details className="disclosure">
              <summary>{from === "folder" ? t("remaining.folder.path2") : t("remaining.source.version")}</summary>
              <code className="git-commit">{source}</code>
            </details>
            <button type="button" className="text-button" disabled={!!busy} onClick={() => { setPreview(null); setError(""); }}>
              {from === "folder" ? t("remaining.choose.another.folder") : t("remaining.change.version.source")}
            </button>
          </div>
          {preview.changes && (
            <>
              <details className="disclosure">
                <summary>{t("remaining.view.content.digests")}</summary>
                <div className="compare-sources">
                  <CompareSnapshot label={t("remaining.library.default.version")} digest={skill.defaultVersion && versionDigest(skill.defaultVersion)} />
                  <CompareSnapshot label={from === "folder" ? t(canPickDirectory ? "common.localDirectory" : "common.backendDirectory") : t("remaining.github.version")} digest={preview.digest} />
                </div>
              </details>
              <p className="hint">{t("remaining.changes.in.the.new.version.relative")}</p>
              <CompareResults files={preview.changes} />
            </>
          )}
          {preview.commit && preview.commit === skill.defaultVersion?.commitSha && (
            <>
              <p role="status">{t("remaining.already.the.default.version.no.update")}</p>
              {onClose && <div className="dialog-actions"><button type="button" className="secondary" onClick={onClose}>{t("wm.actions.done")}</button></div>}
            </>
          )}
          {!skill.defaultVersion?.available && <p className="hint">{t("remaining.the.default.version.is.unavailable.for")}</p>}
          {!(preview.commit && preview.commit === skill.defaultVersion?.commitSha) && (
            <>
              <fieldset className="field-group" disabled={!!busy}>
                <label>{t("remaining.version.notes")}<input value={notes} maxLength={4096} onChange={(event) => setNotes(event.target.value)} /></label>
                <DefaultVersionOption checked={makeDefault} onChange={setDefault} />
              </fieldset>
              <div className="dialog-actions">
                <button type="button" disabled={!!busy} onClick={save}>{busy === "save" ? <Loading>{t("common.saving")}</Loading> : t("remaining.save.new.version")}</button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
