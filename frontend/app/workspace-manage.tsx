import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { applyWorkspaceVersion, listWorkspaceTrash, manageWorkspaceSkill } from "@/generated/api-client";
import { type GitHubUpdate } from "./github-update";
import { fetchAllSkills, localCandidate, message, type Skill } from "./library-api";
import { Loading } from "./loading";
import { CopyButton, Dialog, Failure, Menu, OperationFeedback, SearchInput, SegmentedControl } from "./skill-ui";

export type WorkspaceLinkStatus = {
  directory?: string;
  linked?: boolean;
  skillId?: string;
  skillName?: string;
  targetVersionId?: string;
  state?: string;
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

export function WorkspaceSkillActions({
  root,
  path,
  name,
  workspaceId,
  status,
  onCollect,
  onRemoved,
}: {
  root: string;
  path: string;
  name: string;
  workspaceId: string;
  status: WorkspaceLinkStatus | null;
  onCollect: () => void;
  onRemoved: (recovery: string, name: string) => void;
}) {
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
            {displayError || <Loading>检查中…</Loading>}
          </span>
        )}
        {status && !status.error && !status.linked && <button className="text-button" type="button" onClick={onCollect}>保存到技能库</button>}
        {status && !status.error && status.linked && (
          <Link className="text-button" to={`/workspace/skill?${new URLSearchParams({ workspace: workspaceId, path, tab: "versions" })}`}>
            {status.state === "equal" ? "查看版本" : "查看差异"}
          </Link>
        )}
        <Menu label={`${name} 更多操作`}>
          <button className="danger-text" type="button" disabled={busy || !status?.workspaceDigest || path === "."} onClick={() => { setActionError(""); setConfirmDelete(true); }}>
            移出工作区
          </button>
        </Menu>
      </div>
      {confirmDelete && (
        <Dialog title={`从工作区移出「${name}」？`} compact disableClose={busy} onClose={() => setConfirmDelete(false)}>
          <div className="confirm-body">
            <p className="confirm-message">将从当前工作区移除，可在回收站恢复；技能库中的版本不受影响。</p>
            <p className="hint"><code>{localCandidate(root, path)}</code></p>
            <Failure error={actionError ? `移出失败：${actionError}` : ""} />
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>取消</button>
              <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>{busy ? <Loading>移出中…</Loading> : "确认移出"}</button>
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
    <Dialog title={`批量更新技能`} compact disableClose={running} onClose={onClose}>
      <div className="form-stack">
        {!results ? (
          <>
            <div className="dialog-summary">
              <p className="hint">
                使用技能库默认版本替换勾选的技能。原文件会自动备份，可在「更新记录」中恢复。
              </p>
            </div>
            {needsReview.length > 0 && (
              <p className="compare-notice" role="alert">
                {needsReview.length} 个技能有本地修改或需要核对，默认跳过。手动勾选会覆盖本地文件。
              </p>
            )}
            <ul className="candidate-list">
              {items.map((item) => {
                const isEdited = item.state !== "target_changed";
                return (
                  <li key={item.path} className="batch-update-item">
                    <input type="checkbox" aria-label={`更新 ${item.name}`} disabled={running} checked={included.includes(item.path)}
                      onChange={(event) => setIncluded(event.target.checked ? [...included, item.path] : included.filter((path) => path !== item.path))} />
                    <div className="batch-update-info">
                      <strong>{item.name}</strong>
                      <small>{item.path}</small>
                    </div>
                    <span className={isEdited ? "badge is-accent" : "badge"}>
                      {statusLabels[item.state || ""] || "待更新"}
                    </span>
                  </li>
                );
              })}
            </ul>
            {running && <p role="status"><Loading>正在更新 {doneCount} / {targets.length}…</Loading></p>}
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={running} onClick={onClose}>取消</button>
              <button type="button" disabled={running || !targets.length} onClick={() => void applyAll()}>
                {running ? <Loading>更新中…</Loading> : `更新 ${targets.length} 个技能`}
              </button>
            </div>
          </>
        ) : (
          <>
            <p role="status">已更新 {succeeded.length} 项{failed.length > 0 ? `，失败 ${failed.length} 项` : ""}。</p>
            {failed.length > 0 && (
              <div className="import-feedback">
                <ul>
                  {failed.map((entry) => <li key={entry.path}><strong>{entry.name}</strong>：{entry.error}</li>)}
                </ul>
              </div>
            )}
            <div className="dialog-actions">
              <button type="button" onClick={onClose}>完成</button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

type TrashItem = { path: string; name: string; originalPath: string; deletedAt: string; state: "ready" | "purging" | "missing"; snapshotPath?: string };
type ManageResult = { directory?: string; warning?: string };

export function WorkspaceTrash({ root, onClose, onChanged }: { root: string; onClose: () => void; onChanged: () => void }) {
  const [items, setItems] = useState<TrashItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [purging, setPurging] = useState<TrashItem | null>(null);
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    listWorkspaceTrash<{ items?: TrashItem[] }>({ directory: root }, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setItems(result.items ?? []); })
      .catch((err) => { if (!controller.signal.aborted) setError(message(err)); })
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
      setNotice(result.warning || (action === "restore" ? `已恢复 ${item.name}。` : `已清理 ${item.name} 的回收站记录。`));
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
    <Dialog title="工作区回收站" compact disableClose={busy} onClose={onClose}>
      <div className="form-stack">
        <details className="disclosure">
          <summary>磁盘占用与 Git 设置</summary>
          <p className="hint">
            回收站占用磁盘空间；项目中的回收站文件可能被 Git 跟踪。可将 <code>.skillhub-trash/</code> 加入项目的 .gitignore。{" "}
            <CopyButton value=".skillhub-trash/" label="复制忽略规则" />
          </p>
        </details>
        <OperationFeedback error={error} notice={notice} dismiss={() => { setError(""); setNotice(""); }} />
        {loading ? (
          <p role="status"><Loading>正在读取回收站…</Loading></p>
        ) : items.length === 0 ? (
          <p className="hint">回收站为空。</p>
        ) : (
          <div className="workspace-trash-list">
            {items.map((item) => (
              <div className="workspace-trash-item" key={item.path}>
                <div className="workspace-trash-info">
                  <div className="workspace-trash-heading">
                    <strong>{item.name}</strong>
                    <span className={item.state === "ready" ? "badge" : "badge is-danger"}>
                      {item.state === "ready" ? "可恢复" : item.state === "purging" ? "清理未完成" : "原目录缺失"}
                    </span>
                  </div>
                  <details className="disclosure"><summary>原位置</summary><code>{item.originalPath}</code></details>
                  <p className="hint">移出时间：{new Date(item.deletedAt).toLocaleString("zh-CN")}</p>
                  {item.state === "purging" && <p className="error-text">清理未完成，原目录可能不完整。可重试清理或使用删除前快照手动恢复。</p>}
                  {item.state === "missing" && <p className="error-text">原目录不在回收站，请检查工作区；确认后可清理记录。</p>}
                  {item.state !== "ready" && (item.snapshotPath ? (
                    <>
                      <p className="hint">
                        删除前快照（后端路径）：<code>{item.snapshotPath}</code>{" "}
                        <CopyButton value={item.snapshotPath} label="复制路径" />
                      </p>
                      <p className="hint">快照可能不包含空目录或删除后的修改。</p>
                    </>
                  ) : <p className="hint">删除前快照不可用。</p>)}
                </div>
                <div className="action-row">
                  {item.state === "ready" && <button type="button" className="secondary" disabled={busy} onClick={() => void act(item, "restore")}>恢复</button>}
                  <button type="button" className="secondary danger-text" disabled={busy} onClick={() => setPurging(item)}>
                    {item.state === "purging" ? "重试清理" : item.state === "missing" ? "清理记录" : "永久删除"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {busy && <p role="status"><Loading>正在处理回收站…</Loading></p>}
        {purging && (
          <div className="workspace-trash-confirm" role="alert">
            <p>清理「{purging.name}」的回收站记录和删除前快照？清理后将无法从回收站恢复；技能库中的版本仍然保留。</p>
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => setPurging(null)}>取消</button>
              <button type="button" className="danger" disabled={busy} onClick={() => void act(purging, "purge")}>{purging.state === "ready" ? "永久删除" : "确认清理"}</button>
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function WorkspaceAdd({
  root,
  initialSkillId,
  onClose,
  onChanged,
}: {
  root: string;
  initialSkillId?: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<"library" | "create">("library");
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string[]>(initialSkillId ? [initialSkillId] : []);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetchAllSkills(controller.signal)
      .then(setSkills)
      .catch((err) => { if (!controller.signal.aborted) setError(message(err)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "create") {
        await manageWorkspaceSkill({ action: "create", directory: root, name: name.trim(), description: description.trim() });
      } else {
        for (const id of chosen) {
          const skill = skills.find((item) => item.id === id);
          if (!skill?.defaultVersion?.id || !skill.defaultVersion.available) throw new Error("所选 Skill 的默认版本不可用，请重新选择。");
          await manageWorkspaceSkill({ action: "install", directory: root, skillId: id, versionId: skill.defaultVersion.id });
          setChosen((previous) => previous.filter((item) => item !== id));
          onChanged();
        }
      }
      onChanged();
      onClose();
    } catch (err) {
      setError(message(err).replace(/^bad request,\s*/i, ""));
    } finally {
      setBusy(false);
    }
  }

  const selectionReady = !loading && chosen.length > 0 && chosen.every((id) => skills.some((skill) => skill.id === id && skill.defaultVersion?.id && skill.defaultVersion.available));
  const matches = skills.filter((skill) => `${skill.name} ${skill.purpose || ""} ${skill.description || ""}`.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <Dialog title="添加 Skill" className="workspace-add-dialog" onClose={onClose} disableClose={busy}>
      <div className="form-stack">
        <SegmentedControl
          label="添加方式"
          value={mode}
          disabled={busy}
          items={[{ value: "library", label: "从技能库添加" }, { value: "create", label: "新建 Skill" }]}
          onChange={(next) => { setMode(next); setError(""); }}
        />
        <form className="form-stack" onSubmit={(event) => void submit(event)}>
          {mode === "create" ? (
            <>
              <label>
                名称
                <input required maxLength={64} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="例如 my-skill" value={name} onChange={(event) => setName(event.target.value)} />
              </label>
              <p className="hint">使用小写字母、数字和连字符。</p>
              <label>
                用途
                <textarea required maxLength={1024} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="描述这个 Skill 适合处理什么任务" />
              </label>
            </>
          ) : (
            <>
              <SearchInput label="搜索技能库" placeholder="搜索技能库…" value={query} onChange={setQuery} />
              {loading ? (
                <p role="status"><Loading>正在读取技能库…</Loading></p>
              ) : !matches.length ? (
                <p className="hint">{query ? "没有匹配的 Skill。" : "技能库还是空的。"}</p>
              ) : (
                <div className="workspace-add-list">
                  {matches.map((skill) => {
                    const purpose = skill.purpose || skill.description || (!skill.defaultVersion?.available ? "默认版本不可用" : "");
                    return (
                      <label key={skill.id}>
                        <input
                          type="checkbox"
                          disabled={busy || ((!skill.defaultVersion?.id || !skill.defaultVersion.available) && !chosen.includes(skill.id))}
                          checked={chosen.includes(skill.id)}
                          onChange={(event) => setChosen((previous) => event.target.checked ? [...previous, skill.id] : previous.filter((id) => id !== skill.id))}
                        />
                        <span>
                          <strong>{skill.name}</strong>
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
          {mode === "library" && !loading && chosen.length > 0 && !selectionReady && (
            <Failure error="所选 Skill 不存在或默认版本不可用，请关闭后重试或选择其他 Skill。" />
          )}
          <p className="hint">目标目录：<code>{root}</code></p>
          <div className="dialog-actions">
            <button type="button" className="secondary" disabled={busy} onClick={onClose}>取消</button>
            <button type="submit" disabled={busy || !root || (mode === "library" && !selectionReady)}>
              {busy ? <Loading>处理中…</Loading> : mode === "library" ? `添加${chosen.length ? ` (${chosen.length})` : ""}` : "创建"}
            </button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}
