import { t } from "@/i18n";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { applyWorkspaceVersion, compareSkills, deleteWorkspaceLink, getWorkspaceLink, saveWorkspaceVersion } from "@/generated/api-client";
import { CompareResults, CompareSnapshot, type Change } from "./compare-panel";
import { WorkspaceGitHubUpdate } from "./github-update";
import { fetchAllVersions, invalidateLibraryCache, message } from "./library-api";
import { WorkspaceUpdates } from "./workspace-updates";
import { statusLabel } from "./workspace-manage";
import { Loading } from "./loading";
import { Dialog, Menu, OperationFeedback, OverlayStack, useConfirm } from "./skill-ui";
import { shortVersion, versionDigest, versionLabel, type SkillVersion } from "./skill-version";

type Status = { linked?: boolean; skillId?: string; skillName?: string; workspaceDigest?: string; targetVersionId?: string; state?: string; problem?: string };
type Comparison = { files?: Change[]; leftDigest?: string; rightDigest?: string };
export default function WorkspaceLink({
  directory,
  project,
  revision,
  onCollect,
  onUpdated,
}: {
  directory: string;
  project?: { name: string; path: string };
  revision: number;
  onCollect: () => void;
  onUpdated: () => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [comparePhase, setComparePhase] = useState<"compare" | "apply">("compare");
  const [versions, setVersions] = useState<SkillVersion[] | null>(null);
  const [selected, setSelected] = useState("");
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [dialog, setDialog] = useState<"compare" | "save" | "history" | null>(null);
  const [makeDefault, setMakeDefault] = useState(true);
  const { confirm, dialog: confirmDialog } = useConfirm();

  const refresh = useCallback(async () => {
    const result = await getWorkspaceLink<Status>({ directory });
    setStatus(result);
    setSelected(result.targetVersionId || "");
    setComparison(null);
    setVersions(null);
    if (result.skillId && result.skillName) setVersions(await fetchAllVersions(result.skillId));
    else setVersions([]);
  }, [directory]);

  useEffect(() => {
    setStatus(null);
    setError("");
    void refresh().catch((err) => setError(message(err)));
  }, [refresh, revision]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try { await action(); }
    catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }

  async function compare(versionId: string) {
    if (!versionId) return;
    setComparePhase("compare");
    setSelected(versionId);
    setComparison(null);
    setDialog("compare");
    await run(async () => {
      const result = await compareSkills<Comparison>({ left: { localPath: directory }, right: { versionId } });
      setComparison(result);
    });
  }

  async function save() {
    if (!status?.skillId || !status.workspaceDigest) return;
    await run(async () => {
      await saveWorkspaceVersion({ directory, skillId: status.skillId, expectedDigest: status.workspaceDigest, makeDefault, project });
      invalidateLibraryCache();
      await refresh();
      setDialog(null);
      setNotice(makeDefault ? t("remaining.saved.as.the.library.default.version") : t("remaining.saved.to.the.library.the.default"));
    });
  }

  async function apply() {
    if (!status?.skillId || !comparison?.leftDigest || !selected) return;
    setComparePhase("apply");
    await run(async () => {
      await applyWorkspaceVersion({ directory, skillId: status.skillId, versionId: selected, expectedDigest: comparison.leftDigest });
      await refresh();
      onUpdated();
      setDialog(null);
      setNotice(t("remaining.updated.original.files.can.be.restored"));
    });
  }

  async function unlink() {
    const ok = await confirm({
      title: t("remaining.unlink"),
      message: t("remaining.unlinking.preserves.workspace.files.and.library"),
      confirmLabel: t("remaining.unlink2"),
      danger: true,
    });
    if (!ok) return;
    await run(async () => {
      await deleteWorkspaceLink({ directory });
      await refresh();
      setNotice(t("remaining.unlinked"));
    });
  }

  return (
    <section className="section-panel" aria-label={t("detail.versionsAria")}>
      <div className="section-heading">
        <div className={`link-heading-info${status?.linked ? " is-linked" : ""}`}>
          <div className="link-heading-title">
            <h2>{t("detail.versionsAria")}</h2>
            {versions && status?.linked && <span className="section-count">{t("workspace.versionCount", { count: versions.length })}</span>}
          </div>
          {status?.linked ? (
            <p className="link-meta">
              <span className="linked-skill-name">
                {t("workspace.linkedPrefix")}{status.skillName ? <Link to={`/skills/${status.skillId}`}>{status.skillName}</Link> : t("remaining.linked.entry.no.longer.exists")}
              </span>
              {status.skillId && status.skillName && <WorkspaceGitHubUpdate skillId={status.skillId} revision={revision} />}
              {status.state !== "equal" && status.state !== "no_base" && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{t("workspace.relativePrefix")}{statusLabel(status.state || "") || t("workspace.usage.unknown")}</span>
                </>
              )}
            </p>
          ) : (
            <p>{t("remaining.save.workspace.content.or.apply.a")}</p>
          )}
        </div>
        {status?.linked && (
          <div className="action-row">
            <button type="button" className="secondary" disabled={busy || status.state === "unavailable"} onClick={() => { setMakeDefault(true); setDialog("save"); }}>
              {t("remaining.save.workspace.version")}
            </button>
            <button type="button" className="text-button" disabled={busy} onClick={() => setDialog("history")}>{t("workspace.history")}</button>
            <Menu label={t("remaining.more.version.actions")}>
              <button type="button" disabled={busy} onClick={() => void run(refresh)}>{t("remaining.refresh.status")}</button>
              <button type="button" className="danger-text" disabled={busy} onClick={() => void unlink()}>{t("remaining.unlink2")}</button>
            </Menu>
          </div>
        )}
      </div>

      {error && !dialog && <p className="inline-alert" role="alert">{error}</p>}
      {notice && (
        <OverlayStack>
          <OperationFeedback notice={notice} floating dismiss={() => setNotice("")} />
        </OverlayStack>
      )}
      {!status && !error && <p role="status"><Loading>{t("remaining.checking.link")}</Loading></p>}
      {status && !status.linked && (
        <div className="link-empty">
          <span className="hint">{t("remaining.not.saved.to.library")}</span>
          <button type="button" onClick={onCollect}>{t("wm.actions.saveToLibrary")}</button>
        </div>
      )}

      {status?.linked && (
        <>
          {status.problem && <p className="hint">{status.problem}</p>}
          {status.state === "no_base" && <p className="hint">{t("remaining.the.relationship.to.the.default.version")}</p>}
          {status.state === "both_changed" && <p className="hint">{t("remaining.both.workspace.and.default.version.have")}</p>}
          <div className="version-table">
            {!versions && !error && <p role="status"><Loading>{t("remaining.loading.versions")}</Loading></p>}
            {versions?.length === 0 && <p className="hint">{t("remaining.no.versions")}</p>}
            {(status.workspaceDigest || !!versions?.length) && (
              <div className="version-columns" aria-hidden="true">
                <span>{t("detail.colVersion")}</span><span>{t("detail.colCreated")}</span><span>{t("library.table.colActions")}</span>
              </div>
            )}
            {(status.workspaceDigest || !!versions?.length) && (
              <ul className="version-list">
                {status.workspaceDigest && (
                  <li>
                    <div className="version-info">
                      <div className="version-title">
                        <code title={status.workspaceDigest}>{shortVersion({ id: "", contentDigest: status.workspaceDigest }, versions ?? [])}</code>
                        <span className="skill-version-type">{t("detail.contentDigest")}</span>
                        <span className="badge">{t("stats.scope.currentWorkspace")}</span>
                      </div>
                    </div>
                    <span className="version-time" aria-label={t("remaining.creation.time.unknown")}>—</span>
                  </li>
                )}
                {versions?.map((version) => (
                  <li key={version.id}>
                    <div className="version-info">
                      <div className="version-title">
                        <Link className="version-content-link" to={`/skills/${status.skillId}?${new URLSearchParams({ version: version.id })}`} title={versionDigest(version)}>
                          <code>{shortVersion(version, versions)}</code>
                        </Link>
                        {versionDigest(version) && <span className="skill-version-type">{t("detail.contentDigest")}</span>}
                        {version.id === status.targetVersionId && <span className="badge is-ok">{t("ui.default.version")}</span>}
                        {version.available && version.contentDigest && version.contentDigest === status.workspaceDigest && <span className="badge is-ok">{t("remaining.matches.workspace")}</span>}
                        {!version.available && <span className="badge">{t("remaining.snapshot.unavailable")}</span>}
                      </div>
                      {version.notes && <p>{version.notes}</p>}
                    </div>
                    <time className="version-time" dateTime={version.createTime}>{versionLabel(version)}</time>
                    {version.available && (!version.contentDigest || version.contentDigest !== status.workspaceDigest) && (
                      <div className="version-row-actions">
                        <button
                          type="button"
                          className="text-button"
                          aria-label={t("workspace.viewVersionDiff", { version: shortVersion(version, versions) })}
                          disabled={busy}
                          onClick={() => void compare(version.id)}
                        >
                          {t("wm.actions.viewDiff")}
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {dialog === "history" && <WorkspaceUpdates root={directory} onClose={() => setDialog(null)} onChanged={onUpdated} />}
      {dialog === "save" && (
        <Dialog title={t("wm.actions.saveToLibrary")} compact onClose={() => { setDialog(null); setError(""); }} disableClose={busy}>
          <div className="form-stack">
            {error && <p className="inline-alert" role="alert">{t("workspace.retryClose", { error })}</p>}
            <div className="dialog-summary">
              <p>{t("workspace.saveContent", { name: status?.skillName || "" })}</p>
              {project && (
                <p className="dialog-summary-meta">
                  <span>{t("remaining.contributing.project")}</span>
                  <strong>{project.name}</strong>
                  <code>{project.path}</code>
                </p>
              )}
            </div>
            <label className="checkbox-row">
              <input type="checkbox" checked={makeDefault} onChange={(event) => setMakeDefault(event.target.checked)} />
              <span>{t("remaining.also.set.the.new.version.as")}</span>
            </label>
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => { setDialog(null); setError(""); }}>{t("common.cancel")}</button>
              <button type="button" disabled={busy} onClick={() => void save()}>{busy ? <Loading>{t("common.saving")}</Loading> : t("remaining.save.version")}</button>
            </div>
          </div>
        </Dialog>
      )}

      {dialog === "compare" && (
        <Dialog title={t("remaining.view.version.diff")} onClose={() => { setDialog(null); setError(""); }} disableClose={busy}>
          <div className="form-stack">
            {error && (
              <p className="inline-alert" role="alert">
                <span>
                  {error}。{comparePhase === "compare" ? t("remaining.try.again.or.select.another.version") : t("remaining.refresh.and.try.again.if.applying")}
                </span>
                {comparePhase === "compare" && <button type="button" className="text-button" onClick={() => void compare(selected)}>{t("common.retry")}</button>}
              </p>
            )}
            <div className="compare-sources">
              <CompareSnapshot label={t("stats.scope.currentWorkspace")} digest={comparison?.leftDigest} versions={versions ?? []} loading={busy} />
              <label className="field-stack">
                <span className="field-label">{t("detail.versionsAria")}</span>
                <select value={selected} disabled={busy} onChange={(event) => void compare(event.target.value)}>
                  {(versions ?? []).filter((version) => version.available).map((version) => (
                    <option key={version.id} value={version.id}>
                      {shortVersion(version, versions ?? [])} · {version.id === status?.targetVersionId ? t("remaining.default.version") : ""}{versionLabel(version)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="hint">{t("remaining.deleted.current.workspace.added.library.version")}</p>
            {busy && <p role="status">{comparePhase === "compare" ? <Loading>{t("ui.comparing")}</Loading> : <Loading>{t("remaining.applying")}</Loading>}</p>}
            {comparison && (comparison.files?.length ? <CompareResults files={comparison.files} /> : <p role="status">{t("remaining.the.workspace.matches.the.selected.version")}</p>)}
            <div className="dialog-actions">
              {comparison && !!comparison.files?.length && (
                <p className="compare-notice">{t("remaining.applying.overwrites.or.removes.workspace.files")}</p>
              )}
              <button type="button" className="secondary" disabled={busy} onClick={() => { setDialog(null); setError(""); }}>{t("common.close")}</button>
              <button type="button" disabled={busy || !comparison?.leftDigest || !comparison.files?.length} onClick={() => void apply()}>{t("remaining.apply.to.workspace")}</button>
            </div>
          </div>
        </Dialog>
      )}
      {confirmDialog}
    </section>
  );
}
