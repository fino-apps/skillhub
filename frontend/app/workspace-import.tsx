import { t } from "@/i18n";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { commitWorkspaceImport, compareSkills, getWorkspaceLink, previewWorkspaceImport, setWorkspaceLink } from "@/generated/api-client";
import { isDesktop } from "@/lib/config";
import { CompareResults, CompareSnapshot, type Change } from "./compare-panel";
import { fetchAllSkills, invalidateLibraryCache, message, type Skill } from "./library-api";
import { Loading } from "./loading";
import { Dialog, SkillTargetPicker } from "./skill-ui";

type Candidate = { skillId: string; name: string; source?: string; sameSource?: boolean; sameName?: boolean; matchingVersionId?: string; snapshotAvailable?: boolean; defaultVersionId?: string };
type Preview = { name: string; digest: string; revision: string; candidates?: Candidate[] };
type Row = { directory: string; preview?: Preview; choice: string; linked?: boolean; error?: string; done?: string };
type Props = { project?: { name: string; path: string }; directories: string[]; onClose: () => void; onComplete: (completed: string[]) => void };

function initialChoice(preview: Preview) {
  const candidates = preview.candidates ?? [];
  if (candidates.length === 1 && candidates[0].matchingVersionId && candidates[0].snapshotAvailable) return `version:${candidates[0].skillId}`;
  return candidates.length ? "" : "new";
}

export default function WorkspaceImport({ project, directories, onClose, onComplete }: Props) {
  const [rows, setRows] = useState<Row[]>(() => directories.map((directory) => ({ directory, choice: "" })));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [allSkills, setAllSkills] = useState<Skill[] | null>(null);
  const [skillsError, setSkillsError] = useState("");
  const [comparison, setComparison] = useState<{ key: string; changes?: Change[]; leftDigest?: string; rightDigest?: string; error?: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let next = 0;
    async function worker() {
      while (next < directories.length && !controller.signal.aborted) {
        const directory = directories[next++];
        try {
          const link = await getWorkspaceLink<{ linked?: boolean }>({ directory }, { signal: controller.signal });
          if (link.linked) {
            if (!controller.signal.aborted) setRows((current) => current.map((row) => row.directory === directory ? { directory, choice: "", linked: true } : row));
            continue;
          }
          const preview = await previewWorkspaceImport<Preview>({ directory }, { signal: controller.signal });
          if (!controller.signal.aborted) setRows((current) => current.map((row) => row.directory === directory ? { directory, preview, choice: initialChoice(preview) } : row));
        } catch (error) {
          if (!controller.signal.aborted) setRows((current) => current.map((row) => row.directory === directory ? { ...row, error: message(error) } : row));
        }
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, directories.length) }, worker)).then(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [directories]);

  async function refresh(directory: string) {
    setBusy(true);
    try {
      const link = await getWorkspaceLink<{ linked?: boolean }>({ directory });
      if (link.linked) {
        setRows((current) => current.map((row) => row.directory === directory ? { directory, choice: "", linked: true } : row));
        return;
      }
      const preview = await previewWorkspaceImport<Preview>({ directory });
      setRows((current) => current.map((row) => row.directory === directory ? { directory, preview, choice: initialChoice(preview) } : row));
    } catch (error) {
      setRows((current) => current.map((row) => row.directory === directory ? { ...row, error: message(error) } : row));
    } finally {
      setBusy(false);
    }
  }

  async function compare(row: Row, candidate: Candidate) {
    if (!candidate.defaultVersionId) return;
    const key = `${row.directory}\n${candidate.skillId}`;
    setComparison({ key });
    try {
      const result = await compareSkills<{ files?: Change[]; leftDigest?: string; rightDigest?: string }>({ left: { versionId: candidate.defaultVersionId }, right: { localPath: row.directory } });
      setComparison((current) => current?.key === key ? { key, changes: result.files ?? [], leftDigest: result.leftDigest, rightDigest: result.rightDigest } : current);
    } catch (error) {
      setComparison((current) => current?.key === key ? { key, error: message(error) } : current);
    }
  }

  async function commit() {
    setBusy(true);
    const completed: string[] = rows.filter((row) => !!row.done).map((row) => row.directory);
    for (const row of rows) {
      if (row.done || row.error || !row.preview || !row.choice || row.choice === "other:") continue;
      if (row.choice === "skip") {
        completed.push(row.directory);
        setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, done: t("remaining.skip.for.now") } : item));
        continue;
      }
      const [action, targetSkillId = ""] = row.choice.split(":");
      try {
        const result = action === "link" || action === "other"
          ? { created: false, skillId: targetSkillId }
          : await commitWorkspaceImport<{ created?: boolean; skillId?: string }>({ directory: row.directory, digest: row.preview.digest, revision: row.preview.revision, action, targetSkillId, project });
        if (result.skillId) await setWorkspaceLink({ directory: row.directory, skillId: result.skillId, expectedDigest: row.preview.digest });
        completed.push(row.directory);
        invalidateLibraryCache();
        setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, done: action === "link" || action === "other" ? t("remaining.linked") : result.created ? action === "new" ? t("remaining.saved.and.linked") : t("remaining.version.saved.and.linked") : t("remaining.linked.to.an.existing.version") } : item));
      } catch (error) {
        setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, error: t("import.retryError", { error: message(error) }) } : item));
      }
    }
    onComplete(completed);
    setBusy(false);
  }

  const pending = rows.filter((row) => !row.done);
  const canCommit = pending.some((row) => row.preview && !row.error && row.choice && row.choice !== "skip" && row.choice !== "other:");
  const linkedCount = rows.filter((row) => row.linked).length;
  const doneCount = rows.filter((row) => !!row.done).length;
  const errorCount = rows.filter((row) => !!row.error).length;
  const availableCount = rows.filter((row) => row.preview && !row.error && !row.done).length;
  const allLinked = !loading && linkedCount === rows.length;
  const ready = pending.filter((row) => row.preview && !row.error);
  const exact = ready.filter((row) => row.preview?.candidates?.some((item) => item.matchingVersionId && item.snapshotAvailable)).length;
  const fresh = ready.filter((row) => !row.preview?.candidates?.length).length;
  const uncertain = ready.filter((row) => row.preview?.candidates?.length && !row.preview.candidates.some((item) => item.matchingVersionId && item.snapshotAvailable)).length;

  const summaryParts = [
    availableCount > 0 || (linkedCount === 0 && doneCount === 0 && errorCount === 0) ? t("import.available", { count: availableCount }) : "",
    linkedCount > 0 ? t("import.saved", { count: linkedCount }) : "",
    doneCount > 0 ? t("import.done", { count: doneCount }) : "",
    errorCount > 0 ? t("import.failed", { count: errorCount }) : "",
  ].filter(Boolean);
  const detailParts = [
    fresh > 0 ? t("import.new", { count: fresh }) : "",
    exact > 0 ? t("import.existing", { count: exact }) : "",
    uncertain > 0 ? t("import.pending", { count: uncertain }) : "",
  ].filter(Boolean);

  return (
    <Dialog title={t("wm.actions.saveToLibrary")} className="workspace-import-dialog" focusDialog onClose={onClose} disableClose={busy}>
      <div className="form-stack">
        <div className="dialog-summary">
          {loading ? (
            <p className="workspace-import-summary-main" role="status"><Loading>{t("remaining.checking.library")}</Loading></p>
          ) : (
            <p className="workspace-import-summary-main">
              <span>{summaryParts.join(" · ")}</span>
              {detailParts.length > 0 && <span className="workspace-import-summary-detail">{t("import.detailSummary", { details: detailParts.join(" · ") })}</span>}
            </p>
          )}
          <p className="hint">
            {allLinked
              ? t("remaining.all.selected.skills.are.saved.manage")
              : project
                ? t("remaining.saving.or.reusing.a.version.records")
                : t("remaining.linking.existing.entries.does.not.create")}
          </p>
          {project && (
            <p className="dialog-summary-meta">
              <span>{t("remaining.contributing.project")}</span>
              <strong>{project.name}</strong>
              <code>{project.path}</code>
            </p>
          )}
          {isDesktop && rows.some((row) => row.preview?.candidates?.length) && (
            <p className="hint">{t("remaining.opening.a.skill.in.this.window")}</p>
          )}
        </div>
        <div className="workspace-import-list">
          {rows.map((row) => {
            const rowName = row.preview?.name || row.directory.split("/").pop() || row.directory;
            const hasExact = !!row.preview?.candidates?.some((item) => item.matchingVersionId && item.snapshotAvailable);
            const hasCandidates = !!row.preview?.candidates?.length;
            const statusBadge = row.done
              ? { label: row.done, className: "badge is-ok", isStatus: true }
              : row.linked
                ? { label: t("remaining.already.linked.will.skip"), className: "badge", isStatus: true }
                : row.error
                  ? { label: t("remaining.preview.failed"), className: "badge is-danger", isStatus: false }
                  : row.preview
                    ? hasExact
                      ? { label: t("remaining.content.already.exists"), className: "badge is-ok", isStatus: false }
                      : hasCandidates
                        ? { label: t("remaining.needs.review"), className: "badge is-accent", isStatus: false }
                        : { label: t("remaining.add"), className: "badge", isStatus: false }
                    : null;

            return (
              <section className="workspace-import-item" key={row.directory}>
                <div className="workspace-import-row">
                  <div className="workspace-import-info">
                    <div className="workspace-import-heading">
                      <strong>{rowName}</strong>
                      {statusBadge && (
                        <span className={statusBadge.className} role={statusBadge.isStatus ? "status" : undefined}>
                          {statusBadge.label}
                        </span>
                      )}
                    </div>
                    <code className="workspace-import-path">{row.directory}</code>
                  </div>
                  {row.preview && !row.done && (
                    <label className="workspace-import-action">
                      <span>{t("remaining.action")}</span>
                      <select
                        value={row.choice.startsWith("other:") ? "other" : row.choice}
                        disabled={busy || !!row.error}
                        onChange={(event) => {
                          const choice = event.target.value === "other" ? "other:" : event.target.value;
                          setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, choice } : item));
                          if (choice === "other:" && !allSkills) {
                            setSkillsError("");
                            void fetchAllSkills().then(setAllSkills).catch((error) => setSkillsError(message(error)));
                          }
                        }}
                      >
                        <option value="" disabled>{t("remaining.select.an.action2")}</option>
                        {row.preview.candidates?.map((item) => (
                          <option key={item.skillId} value={`version:${item.skillId}`}>
                            {item.matchingVersionId ? (item.snapshotAvailable ? t("remaining.use.existing.version") : t("remaining.restore.snapshot")) : t("remaining.save.as.a.new.version")} · {item.name}
                          </option>
                        ))}
                        {!row.preview.candidates?.some((item) => item.sameSource) && <option value="new">{t("remaining.save.separately")}</option>}
                        {row.preview.candidates?.map((item) => <option key={`link:${item.skillId}`} value={`link:${item.skillId}`}>{t("import.linkExisting", { name: item.name })}</option>)}
                        <option value="other">{t("remaining.link.another.library.entry")}</option>
                        {directories.length > 1 && <option value="skip">{t("remaining.skip.for.now")}</option>}
                      </select>
                    </label>
                  )}
                </div>
                {row.error && (
                  <div className="inline-alert" role="alert">
                    <span>{row.error}</span>
                    <button type="button" className="text-button" disabled={busy} onClick={() => void refresh(row.directory)}>{t("ui.preview.again")}</button>
                  </div>
                )}
                {row.preview && !row.done && (
                  <>
                    {row.choice.startsWith("other:") && (
                      <SkillTargetPicker
                        skills={allSkills}
                        selectedId={row.choice.slice(6)}
                        disabled={busy}
                        error={skillsError}
                        onSelect={(skillId) => setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, choice: `other:${skillId}` } : item))}
                      />
                    )}
                    {!!row.preview.candidates?.length && (
                      <div className="workspace-import-candidates">
                        {row.preview.candidates.map((candidate) => (
                          <div className="workspace-import-candidate" key={candidate.skillId}>
                            <div>
                              <Link
                                to={`/skills/${candidate.skillId}`}
                                target={isDesktop ? undefined : "_blank"}
                                rel={isDesktop ? undefined : "noreferrer"}
                                title={isDesktop ? t("remaining.open.in.this.window.and.close") : undefined}
                              >
                                {candidate.name}
                              </Link>
                              <span> · {candidate.matchingVersionId ? (candidate.snapshotAvailable ? t("remaining.identical.content") : t("remaining.identical.content.snapshot.missing.or.damaged")) : candidate.sameSource ? t("remaining.same.source.different.content") : t("remaining.same.name.needs.review")}</span>
                              {candidate.source && <small>{candidate.source}</small>}
                            </div>
                            {candidate.defaultVersionId && !candidate.matchingVersionId && (
                              <button type="button" className="text-button" disabled={busy} onClick={() => void compare(row, candidate)}>{t("wm.actions.viewDiff")}</button>
                            )}
                            {comparison?.key === `${row.directory}\n${candidate.skillId}` && (
                              <div className="workspace-import-comparison">
                                {comparison.error ? <p className="error-text" role="alert">{comparison.error}</p> : comparison.changes ? (
                                  comparison.changes.length ? (
                                    <div className="form-stack">
                                      <div className="compare-sources">
                                        <CompareSnapshot label={t("remaining.library.default.version")} digest={comparison.leftDigest} />
                                        <CompareSnapshot label={t("stats.scope.currentWorkspace")} digest={comparison.rightDigest} />
                                      </div>
                                      <p className="hint">{t("remaining.deleted.library.default.added.current.workspace")}</p>
                                      <CompareResults files={comparison.changes} />
                                    </div>
                                  ) : <p className="hint">{t("remaining.contents.match2")}</p>
                                ) : <p role="status"><Loading>{t("ui.comparing")}</Loading></p>}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </div>
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>{t("common.close")}</button>
          {!allLinked && (
            <button type="button" disabled={loading || busy || !canCommit} onClick={() => void commit()}>
              {busy ? <Loading>{t("ui.processing")}</Loading> : t("remaining.confirm")}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
