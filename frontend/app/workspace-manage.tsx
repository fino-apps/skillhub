import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { applyWorkspaceVersion, getWorkspaceLink, listWorkspaceTrash, manageWorkspaceSkill } from "@/generated/api-client";
import { GitHubUpdateBadge, useGitHubUpdates, type GitHubUpdate } from "./github-update";
import { fetchAllSkills, localCandidate, message, type Skill } from "./library-api";
import { Loading } from "./loading";
import { CopyButton, Dialog, Failure, Menu, OperationFeedback, SearchInput, SegmentedControl } from "./skill-ui";

export type WorkspaceLinkStatus = {
  linked?: boolean;
  skillId?: string;
  skillName?: string;
  targetVersionId?: string;
  state?: string;
  workspaceDigest?: string;
};

const statusLabels: Record<string, string> = { workspace_changed: "工作区有改动", target_changed: "与默认版本不同", both_changed: "两边均有改动", no_base: "待比较", unavailable: "状态不可用" };

export function WorkspaceSkillActions({
  root,
  path,
  name,
  workspaceId,
  revision,
  onCollect,
  onRemoved,
  onStatus,
  children,
}: {
  root: string;
  path: string;
  name: string;
  workspaceId: string;
  revision: number;
  onCollect: () => void;
  onRemoved: (recovery: string, name: string) => void;
  onStatus?: (path: string, status: WorkspaceLinkStatus | null) => void;
  children: (update: GitHubUpdate | undefined, actions: ReactNode) => ReactNode;
}) {
  const [status, setStatus] = useState<WorkspaceLinkStatus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const updates = useGitHubUpdates(status?.linked && status.skillId ? [status.skillId] : []);
  const update = status?.skillId ? updates[status.skillId] : undefined;

  useEffect(() => {
    const controller = new AbortController();
    setStatus(null);
    setError("");
    onStatus?.(path, null);
    getWorkspaceLink<WorkspaceLinkStatus>({ directory: localCandidate(root, path) }, { signal: controller.signal })
      .then((next) => {
        if (!controller.signal.aborted) {
          setStatus(next);
          onStatus?.(path, next);
        }
      })
      .catch((err) => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [root, path, revision, onStatus]);

  async function remove() {
    if (!status?.workspaceDigest) return;
    setBusy(true);
    setError("");
    try {
      const result = await manageWorkspaceSkill<{ directory: string }>({ action: "delete", directory: root, path, expectedDigest: status.workspaceDigest });
      onRemoved(result.directory, name);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return children(update, (
    <>
      <div className="row-controls workspace-row-actions">
        {(error || !status || (status.linked && status.state === "equal")) && (
          <span className="workspace-row-status" title={error || undefined}>
            {error || (!status ? <Loading>检查中…</Loading> : <><span aria-hidden="true">✓ </span>已保存</>)}
          </span>
        )}
        {status && !status.linked && <button className="text-button" type="button" onClick={onCollect}>保存到技能库</button>}
        {status?.linked && status.state !== "equal" && (
          <Link className="text-button" to={`/workspace/skill?${new URLSearchParams({ workspace: workspaceId, path, tab: "versions" })}`}>查看差异</Link>
        )}
        <Menu label={`${name} 更多操作`}>
          <button className="danger-text" type="button" disabled={busy || !status?.workspaceDigest || path === "."} onClick={() => { setError(""); setConfirmDelete(true); }}>
            删除
          </button>
        </Menu>
      </div>
      {!error && status?.linked && status.state !== "equal" && (
        <div className="row-substatus workspace-row-status">{statusLabels[status.state || ""] || "待查看"}</div>
      )}
      {status?.linked && status.skillId && (
        <div className="row-substatus"><GitHubUpdateBadge skillId={status.skillId} library="/" update={update} /></div>
      )}
      {confirmDelete && (
        <Dialog title={`删除「${name}」？`} compact disableClose={busy} onClose={() => setConfirmDelete(false)}>
          <div className="confirm-body">
            <p className="confirm-message">将从当前工作区移除，可在回收站恢复；技能库中的版本不受影响。</p>
            <p className="hint"><code>{localCandidate(root, path)}</code></p>
            <Failure error={error ? `删除失败：${error}` : ""} />
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>取消</button>
              <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>{busy ? <Loading>删除中…</Loading> : "删除"}</button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  ));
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
  const hasLocalEdits = items.some((item) => item.state === "workspace_changed" || item.state === "both_changed");

  async function applyAll() {
    if (running) return;
    setRunning(true);
    setDoneCount(0);
    const outcome: { path: string; name: string; ok: boolean; error?: string }[] = [];
    for (const item of items) {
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
    <Dialog title={`批量更新 ${items.length} 项 Skill`} compact disableClose={running} onClose={onClose}>
      <div className="form-stack">
        {!results ? (
          <>
            <div className="dialog-summary">
              <p className="hint">
                将所选工作区目录更新为对应技能库的默认版本。覆盖前的原内容会自动备份到后端快照目录的 <code>workspace-recovery</code> 中。
              </p>
            </div>
            {hasLocalEdits && (
              <p className="compare-notice" role="alert">
                部分条目包含工作区本地改动，更新后会以技能库默认版本覆盖；如需保留本地改动，请先单独「查看差异」并保存到技能库。
              </p>
            )}
            <ul className="candidate-list">
              {items.map((item) => {
                const isEdited = item.state === "workspace_changed" || item.state === "both_changed";
                return (
                  <li key={item.path} className="batch-update-item">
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
            {running && <p role="status"><Loading>正在更新 {doneCount} / {items.length}…</Loading></p>}
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={running} onClick={onClose}>取消</button>
              <button type="button" disabled={running} onClick={() => void applyAll()}>
                {running ? <Loading>更新中…</Loading> : `更新 ${items.length} 项到默认版本`}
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
        <div className="dialog-summary">
          <p className="hint">
            回收站占用磁盘空间；项目中的回收站文件可能被 Git 跟踪。可将 <code>.skillhub-trash/</code> 加入项目的 .gitignore。{" "}
            <CopyButton value=".skillhub-trash/" label="复制忽略规则" />
          </p>
        </div>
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
                  <p className="hint">原目录：<code>{item.originalPath}</code></p>
                  <p className="hint">删除时间：{new Date(item.deletedAt).toLocaleString("zh-CN")}</p>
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
              <button type="button" className="danger" disabled={busy} onClick={() => void act(purging, "purge")}>确认清理</button>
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
