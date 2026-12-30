import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { applyWorkspaceVersion, listWorkspaceTrash, manageWorkspaceSkill } from "@/generated/api-client";
import type { TranslationKey } from "@/i18n";
import { useI18n } from "@/i18n/context";
import { type GitHubUpdate } from "./github-update";
import { fetchAllSkills, installWorkspaceSkill, localCandidate, message, type Skill } from "./library-api";
import { matchesTask, skillGuide, taskKeyword } from "./skill-guide";
import { InstalledSkills, type Installed } from "./skill-check";
import { workspaceNavigation, type Workspace } from "./workspace-state";
import { Loading } from "./loading";
import { ConfirmDialog, CopyButton, Dialog, Failure, LoadError, Menu, PageState, OperationFeedback, OverlayStack, SearchInput, SegmentedControl } from "./skill-ui";

export type WorkspaceLinkStatus = {
  directory?: string;
  linked?: boolean;
  skillId?: string;
  skillName?: string;
  targetVersionId?: string;
  state?: string;
  problem?: string;
  workspaceDigest?: string;
  libraryMatch?: string;
  librarySkillId?: string;
  librarySkillName?: string;
  githubUpdate?: GitHubUpdate;
  error?: string;
};

export const statusLabels: Record<string, string> = {
  equal: "与技能库一致",
  workspace_changed: "本地有修改",
  target_changed: "技能库版本不同",
  both_changed: "本地和技能库都有修改",
  no_base: "需要核对",
  unavailable: "暂时无法比较",
};

const statusLabelKeys: Record<string, TranslationKey> = {
  equal: "wm.status.equal",
  workspace_changed: "wm.status.workspaceChanged",
  target_changed: "wm.status.targetChanged",
  both_changed: "wm.status.bothChanged",
  no_base: "wm.status.noBase",
  unavailable: "wm.status.unavailable",
};

export function WorkspaceSkillActions({
  root,
  path,
  name,
  workspaceId,
  onCheck,
  status,
  onCollect,
  onRemoved,
  readOnly,
}: {
  root: string;
  path: string;
  name: string;
  workspaceId: string;
  onCheck: () => void;
  status: WorkspaceLinkStatus | null;
  onCollect: () => void;
  onRemoved: (recovery: string, name: string) => void;
  readOnly?: boolean;
}) {
  const { t } = useI18n();
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const statusError = status?.error || "";
  const displayError = actionError || statusError;

  async function remove() {
    if (!status?.workspaceDigest) return;
    setBusy(true);
    setActionError("");
    try {
      const result = await manageWorkspaceSkill<{ directory: string }>({ action: "delete", directory: root, path, expectedDigest: status.workspaceDigest });
      onRemoved(result.directory, name);
    } catch (err) {
      setActionError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="row-controls workspace-row-actions">
        {(displayError || !status) && (
          <span className="workspace-row-status" title={displayError || undefined}>
            {displayError || <Loading>{t("wm.actions.checking")}</Loading>}
          </span>
        )}
        {status && !status.error && !status.linked && <button className="text-button" type="button" onClick={onCollect}>{t("wm.actions.saveToLibrary")}</button>}
        {status && !status.error && status.linked && (
          <Link className="text-button" to={`/workspace/skill?${new URLSearchParams({ workspace: workspaceId, path, root, tab: "versions" })}`} onClick={() => { workspaceNavigation.workspaceId = workspaceId; workspaceNavigation.directory = root; workspaceNavigation.scroll = window.scrollY; }}>
            {status.state === "equal" ? t("wm.actions.viewVersions") : t("wm.actions.viewDiff")}
          </Link>
        )}
        <Menu label={t("wm.actions.moreForSkill", { name })}>
          <button type="button" disabled={busy} onClick={onCheck}>{t("wm.actions.checkSkill")}</button>
          <button
            className="danger-text"
            type="button"
            disabled={busy || readOnly || !status?.workspaceDigest || path === "."}
            title={readOnly ? t("wm.actions.readOnlyTitle") : undefined}
            onClick={() => { setActionError(""); setConfirmDelete(true); }}
          >
            {t("wm.actions.remove")}
          </button>
        </Menu>
      </div>
      {confirmDelete && (
        <Dialog title={t("wm.remove.title", { name })} compact disableClose={busy} onClose={() => setConfirmDelete(false)}>
          <div className="confirm-body">
            <p className="confirm-message">{t("wm.remove.message")}</p>
            <p className="hint"><code>{localCandidate(root, path)}</code></p>
            <Failure error={actionError ? t("wm.remove.failed", { error: actionError }) : ""} />
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>{t("common.cancel")}</button>
              <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>{busy ? <Loading>{t("wm.actions.removing")}</Loading> : t("wm.actions.confirmRemove")}</button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

type BatchUpdateItem = {
  path: string;
  name: string;
  directory: string;
  skillId: string;
  versionId: string;
  expectedDigest: string;
  state?: string;
};

export function WorkspaceBatchUpdate({
  items,
  onClose,
  onComplete,
}: {
  items: BatchUpdateItem[];
  onClose: () => void;
  onComplete: (updatedPaths: string[]) => void;
}) {
  const { t } = useI18n();
  const [running, setRunning] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const [results, setResults] = useState<{ path: string; name: string; ok: boolean; error?: string }[] | null>(null);
  const [included, setIncluded] = useState(() => items.filter((item) => item.state === "target_changed").map((item) => item.path));
  const targets = items.filter((item) => included.includes(item.path));
  const needsReview = items.filter((item) => item.state !== "target_changed");

  async function applyAll() {
    if (running || !targets.length) return;
    setRunning(true);
    setDoneCount(0);
    const outcome: { path: string; name: string; ok: boolean; error?: string }[] = [];
    for (const item of targets) {
      try {
        await applyWorkspaceVersion({
          directory: item.directory,
          skillId: item.skillId,
          versionId: item.versionId,
          expectedDigest: item.expectedDigest,
        });
        outcome.push({ path: item.path, name: item.name, ok: true });
      } catch (err) {
        outcome.push({ path: item.path, name: item.name, ok: false, error: message(err) });
      }
      setDoneCount((count) => count + 1);
    }
    setResults(outcome);
    setRunning(false);
    const updated = outcome.filter((entry) => entry.ok).map((entry) => entry.path);
    if (updated.length) onComplete(updated);
  }

  const succeeded = results?.filter((entry) => entry.ok) ?? [];
  const failed = results?.filter((entry) => !entry.ok) ?? [];

  return (
    <Dialog title={t("wm.batch.title")} compact disableClose={running} onClose={onClose}>
      <div className="form-stack">
        {!results ? (
          <>
            <div className="dialog-summary">
              <p className="hint">{t("wm.batch.intro")}</p>
            </div>
            {needsReview.length > 0 && (
              <p className="compare-notice" role="alert">
                {t("wm.batch.needsReview", { count: needsReview.length })}
              </p>
            )}
            <ul className="candidate-list">
              {items.map((item) => {
                const isEdited = item.state !== "target_changed";
                const stateKey = statusLabelKeys[item.state || ""];
                return (
                  <li key={item.path} className="batch-update-item">
                    <input type="checkbox" aria-label={t("wm.batch.updateSkillAria", { name: item.name })} disabled={running} checked={included.includes(item.path)}
                      onChange={(event) => setIncluded(event.target.checked ? [...included, item.path] : included.filter((path) => path !== item.path))} />
                    <div className="batch-update-info">
                      <strong>{item.name}</strong>
                      <small>{item.path}</small>
                    </div>
                    <span className={isEdited ? "badge is-accent" : "badge"}>
                      {stateKey ? t(stateKey) : t("wm.status.pending")}
                    </span>
                  </li>
                );
              })}
            </ul>
            {running && <p role="status"><Loading>{t("wm.batch.progress", { done: doneCount, total: targets.length })}</Loading></p>}
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={running} onClick={onClose}>{t("common.cancel")}</button>
              <button type="button" disabled={running || !targets.length} onClick={() => void applyAll()}>
                {running ? <Loading>{t("wm.batch.updating")}</Loading> : t("wm.batch.apply", { count: targets.length })}
              </button>
            </div>
          </>
        ) : (
          <>
            <p role="status">
              {t("wm.batch.done", { succeeded: succeeded.length })}
              {failed.length > 0 ? t("wm.batch.doneFailedSuffix", { failed: failed.length }) : ""}。
            </p>
            {failed.length > 0 && (
              <div className="import-feedback">
                <ul>
                  {failed.map((entry) => <li key={entry.path}><strong>{entry.name}</strong>：{entry.error}</li>)}
                </ul>
              </div>
            )}
            <div className="dialog-actions">
              <button type="button" onClick={onClose}>{t("wm.actions.done")}</button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

type TrashItem = {
  path: string;
  name: string;
  originalPath: string;
  deletedAt: string;
  state: "ready" | "purging" | "missing";
  snapshotPath?: string;
  symlink?: boolean;
  linkTarget?: string;
};
type ManageResult = { directory?: string; warning?: string };

export function WorkspaceTrash({ root, onClose, onChanged }: { root: string; onClose: () => void; onChanged: () => void }) {
  const { locale, t } = useI18n();
  const [items, setItems] = useState<TrashItem[]>([]);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [purging, setPurging] = useState<TrashItem | null>(null);
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    listWorkspaceTrash<{ items?: TrashItem[] }>({ directory: root }, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setItems(result.items ?? []); })
      .catch((err) => { if (!controller.signal.aborted) setLoadError(message(err)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [root, revision]);

  async function act(item: TrashItem, action: "restore" | "purge") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await manageWorkspaceSkill<ManageResult>({ action, directory: root, path: item.path });
      setPurging(null);
      setNotice(result.warning || (action === "restore" ? t("wm.trash.restoredNotice", { name: item.name }) : t("wm.trash.purgedNotice", { name: item.name })));
      setRevision((value) => value + 1);
      onChanged();
    } catch (err) {
      setError(message(err));
      setPurging(null);
      setRevision((value) => value + 1);
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={t("wm.trash.title")} compact disableClose={busy} onClose={onClose}>
      <div className="form-stack">
        <details className="disclosure">
          <summary>{t("wm.trash.gitSummary")}</summary>
          <p className="hint">
            {t("wm.trash.gitHint")}<code>.skillhub-trash/</code>{t("wm.trash.gitHintEnd")}{" "}
            <CopyButton value=".skillhub-trash/" label={t("wm.trash.copyIgnore")} />
          </p>
        </details>
        <OverlayStack>
          <OperationFeedback error={error} notice={notice} floating dismiss={() => { setError(""); setNotice(""); }} />
        </OverlayStack>
        {loading ? (
          <p role="status"><Loading>{t("wm.trash.loading")}</Loading></p>
        ) : loadError ? (
          <LoadError title={t("wm.trash.loadFailed")} error={loadError} retry={() => setRevision((value) => value + 1)} />
        ) : items.length === 0 ? (
          <PageState title={t("wm.trash.emptyTitle")} description={t("wm.trash.emptyDesc")} />
        ) : (
          <div className="workspace-trash-list">
            {items.map((item) => (
              <div className="workspace-trash-item" key={item.path}>
                <div className="workspace-trash-info">
                  <div className="workspace-trash-heading">
                    <strong>{item.name}</strong>
                    {item.symlink && <span className="badge">{t("wm.trash.symlink")}</span>}
                    <span className={item.state === "ready" ? "badge" : "badge is-danger"}>
                      {item.state === "ready" ? t("wm.trash.stateReady") : item.state === "purging" ? t("wm.trash.statePurging") : item.symlink ? t("wm.trash.stateMissingLink") : t("wm.trash.stateMissingDir")}
                    </span>
                  </div>
                  <details className="disclosure">
                    <summary>{t("wm.trash.originalLocation")}</summary>
                    <code>{item.originalPath}</code>
                    {item.symlink && item.linkTarget && (
                      <p className="hint">{t("wm.trash.linkTarget")}<code>{item.linkTarget}</code></p>
                    )}
                  </details>
                  <p className="hint">{t("wm.trash.deletedAt", { time: new Date(item.deletedAt).toLocaleString(locale) })}</p>
                  {item.state === "purging" && (
                    <p className="error-text">
                      {item.symlink ? t("wm.trash.purgingLink") : t("wm.trash.purgingDir")}
                    </p>
                  )}
                  {item.state === "missing" && (
                    <p className="error-text">
                      {item.symlink ? t("wm.trash.missingLink") : t("wm.trash.missingDir")}
                    </p>
                  )}
                  {item.state !== "ready" && !item.symlink && (item.snapshotPath ? (
                    <>
                      <p className="hint">
                        {t("wm.trash.snapshotPath")}<code>{item.snapshotPath}</code>{" "}
                        <CopyButton value={item.snapshotPath} label={t("wm.trash.copyPath")} />
                      </p>
                      <p className="hint">{t("wm.trash.snapshotHint")}</p>
                    </>
                  ) : <p className="hint">{t("wm.trash.snapshotUnavailable")}</p>)}
                </div>
                <div className="action-row">
                  {item.state === "ready" && <button type="button" className="secondary" disabled={busy} onClick={() => void act(item, "restore")}>{t("wm.actions.restore")}</button>}
                  <button type="button" className="secondary danger-text" disabled={busy} onClick={() => setPurging(item)}>
                    {item.state === "purging" ? t("wm.actions.retryPurge") : item.state === "missing" ? t("wm.actions.clearRecord") : t("wm.actions.purge")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {busy && <p role="status"><Loading>{t("wm.trash.processing")}</Loading></p>}
        {purging && (
          <ConfirmDialog
            title={purging.state === "ready" ? (purging.symlink ? t("wm.trash.confirmPurgeLinkTitle") : t("wm.trash.confirmPurgeDirTitle")) : t("wm.trash.confirmClearTitle")}
            message={
              purging.symlink
                ? t("wm.trash.confirmPurgeLinkMsg", { name: purging.name })
                : t("wm.trash.confirmPurgeDirMsg", { name: purging.name })
            }
            confirmLabel={purging.state === "ready" ? t("wm.actions.purge") : t("wm.actions.confirmClear")}
            danger
            busy={busy}
            onCancel={() => setPurging(null)}
            onConfirm={() => void act(purging, "purge")}
          />
        )}
      </div>
    </Dialog>
  );
}

export function WorkspaceAdd({
  root,
  workspace,
  initialSkillId,
  onClose,
  onChanged,
}: {
  root: string;
  workspace: Workspace;
  initialSkillId?: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const [installed, setInstalled] = useState<Installed[]>([]);
  const [mode, setMode] = useState<"library" | "create">("library");
  const [revision, setRevision] = useState(0);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string[]>(initialSkillId ? [initialSkillId] : []);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoadError("");
    setLoading(true);
    fetchAllSkills(controller.signal)
      .then(setSkills)
      .catch((err) => { if (!controller.signal.aborted) setLoadError(message(err)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || (mode === "library" && !selectionReady)) return;
    setBusy(true);
    setError("");
    const completed: Installed[] = [];
    try {
      if (mode === "create") {
        await manageWorkspaceSkill({ action: "create", directory: root, name: name.trim(), description: description.trim() });
        completed.push({ name: name.trim(), path: name.trim() });
      } else {
        for (const id of chosen) {
          const skill = skills.find((item) => item.id === id);
          if (!skill) throw new Error(t("wm.add.missingSkill"));
          completed.push(await installWorkspaceSkill(root, skill));
          setChosen((previous) => previous.filter((item) => item !== id));
        }
      }
      setInstalled(completed);
    } catch (err) {
      setError(message(err).replace(/^bad request,\s*/i, ""));
    } finally {
      if (completed.length) onChanged();
      setBusy(false);
    }
  }

  if (installed.length) return <InstalledSkills workspace={{ ...workspace, path: root }} items={installed} onClose={onClose} inWorkspace />;

  const availableIds = new Set(skills.filter((skill) => skill.defaultVersion?.id && skill.defaultVersion.available).map((skill) => skill.id));
  const validChosen = chosen.filter((id) => availableIds.has(id));
  const selectionReady = !loading && !loadError && chosen.length > 0 && validChosen.length === chosen.length;
  const matches = skills.filter((skill) => matchesTask(skill, query));
  const keyword = taskKeyword(query.trim().toLowerCase());
  const exact = matches.findIndex((skill) => skill.name === keyword && skillGuide(skill));
  if (exact > 0) matches.unshift(...matches.splice(exact, 1));

  return (
    <Dialog title={t("wm.add.title")} className="workspace-add-dialog" onClose={onClose} disableClose={busy}>
      <div className="form-stack">
        <SegmentedControl
          label={t("wm.add.modeLabel")}
          value={mode}
          disabled={busy}
          items={[{ value: "library", label: t("wm.add.modeLibrary") }, { value: "create", label: t("wm.add.modeCreate") }]}
          onChange={(next) => { setMode(next); setError(""); }}
        />
        <form className="form-stack" onSubmit={(event) => void submit(event)}>
          {mode === "create" ? (
            <>
              <label>
                {t("wm.add.name")}
                <input required maxLength={64} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder={t("wm.add.namePlaceholder")} value={name} onChange={(event) => setName(event.target.value)} />
              </label>
              <p className="hint">{t("wm.add.nameHint")}</p>
              <label>
                {t("wm.add.description")}
                <textarea required maxLength={1024} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t("wm.add.descPlaceholder")} />
              </label>
            </>
          ) : (
            <>
              {skills.length > 0 && <SearchInput label={t("wm.add.searchLabel")} placeholder={t("wm.add.searchPlaceholder")} value={query} onChange={setQuery} />}
              {loading ? (
                <p role="status"><Loading>{t("wm.add.loadingLibrary")}</Loading></p>
              ) : loadError ? (
                <LoadError title={t("wm.add.loadLibraryFailed")} error={loadError} retry={() => setRevision((value) => value + 1)} />
              ) : !skills.length ? (
                <PageState title={t("wm.add.emptyTitle")} description={t("wm.add.emptyDesc")} />
              ) : !matches.length ? (
                <PageState kind="search" title={t("wm.add.noMatchTitle")} description={t("wm.add.noMatchDesc")}>
                  <button type="button" className="text-button" disabled={busy} onClick={() => setQuery("")}>{t("wm.actions.clearSearch")}</button>
                </PageState>
              ) : (
                <div className="workspace-add-list">
                  {matches.map((skill) => {
                    const guide = skillGuide(skill);
                    const purpose = availableIds.has(skill.id) ? skill.purpose || skill.description : t("wm.add.unavailableVersion");
                    return (
                      <label key={skill.id}>
                        <input
                          type="checkbox"
                          disabled={busy || (!availableIds.has(skill.id) && !chosen.includes(skill.id))}
                          checked={chosen.includes(skill.id)}
                          onChange={(event) => setChosen((previous) => event.target.checked ? [...previous, skill.id] : previous.filter((id) => id !== skill.id))}
                        />
                        <span>
                          <strong>{guide ? `${guide.title} · ${skill.name}` : skill.name}</strong>
                          <small title={purpose}>{purpose}</small>
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </>
          )}
          <Failure error={error} />
          {mode === "library" && !loading && !loadError && chosen.length > 0 && !selectionReady && (
            <div className="inline-alert" role="alert">
              {t("wm.add.removedAlert")}
              <button type="button" className="secondary" disabled={busy} onClick={() => setChosen(validChosen)}>{t("wm.actions.removeUnavailable")}</button>
            </div>
          )}
          <details className="disclosure"><summary>{t("wm.add.installLocation")}</summary><code>{root}</code></details>
          <div className="dialog-actions">
            <button type="button" className="secondary" disabled={busy} onClick={onClose}>{t("common.cancel")}</button>
            <button type="submit" disabled={busy || !root || (mode === "library" && !selectionReady)}>
              {busy ? <Loading>{t("wm.actions.processing")}</Loading> : mode === "library" ? (chosen.length ? t("wm.actions.addCount", { count: chosen.length }) : t("wm.actions.add")) : t("wm.actions.create")}
            </button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}
