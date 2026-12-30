import { t } from "@/i18n";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { applyWorkspaceVersion, compareSkills, deleteWorkspaceLink, getWorkspaceLink, saveWorkspaceVersion } from "@/generated/api-client";
import { CompareResults, CompareSnapshot, type Change } from "./compare-panel";
import { WorkspaceGitHubUpdate } from "./github-update";
import { fetchAllVersions, invalidateLibraryCache, message } from "./library-api";
import { WorkspaceUpdates } from "./workspace-updates";
import { statusLabels } from "./workspace-manage";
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
      setNotice(makeDefault ? "已保存为技能库默认版本。" : "已保存到技能库；默认版本保持不变。");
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
      setNotice("已更新，可在「更新记录」中恢复原文件。");
    });
  }

  async function unlink() {
    const ok = await confirm({
      title: "解除关联？",
      message: "解除关联后，工作区文件和技能库版本都会保留，仅取消两者之间的版本追踪关系。",
      confirmLabel: "解除关联",
      danger: true,
    });
    if (!ok) return;
    await run(async () => {
      await deleteWorkspaceLink({ directory });
      await refresh();
      setNotice("已解除关联。");
    });
  }

  return (
    <section className="section-panel" aria-label="技能库版本">
      <div className="section-heading">
        <div className={`link-heading-info${status?.linked ? " is-linked" : ""}`}>
          <div className="link-heading-title">
            <h2>技能库版本</h2>
            {versions && status?.linked && <span className="section-count">{versions.length} 个</span>}
          </div>
          {status?.linked ? (
            <p className="link-meta">
              <span className="linked-skill-name">
                已关联：{status.skillName ? <Link to={`/skills/${status.skillId}`}>{status.skillName}</Link> : "关联条目已失效"}
              </span>
              {status.skillId && status.skillName && <WorkspaceGitHubUpdate skillId={status.skillId} revision={revision} />}
              {status.state !== "equal" && status.state !== "no_base" && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>相对默认版本：{statusLabels[status.state || ""] || "无法判断"}</span>
                </>
              )}
            </p>
          ) : (
            <p>保存工作区内容，或应用技能库中的版本。</p>
          )}
        </div>
        {status?.linked && (
          <div className="action-row">
            <button type="button" className="secondary" disabled={busy || status.state === "unavailable"} onClick={() => { setMakeDefault(true); setDialog("save"); }}>
              保存工作区版本
            </button>
            <button type="button" className="text-button" disabled={busy} onClick={() => setDialog("history")}>更新记录</button>
            <Menu label="版本更多操作">
              <button type="button" disabled={busy} onClick={() => void run(refresh)}>刷新状态</button>
              <button type="button" className="danger-text" disabled={busy} onClick={() => void unlink()}>解除关联</button>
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
      {!status && !error && <p role="status"><Loading>正在检查关联…</Loading></p>}
      {status && !status.linked && (
        <div className="link-empty">
          <span className="hint">未保存到技能库</span>
          <button type="button" onClick={onCollect}>保存到技能库</button>
        </div>
      )}

      {status?.linked && (
        <>
          {status.problem && <p className="hint">{status.problem}</p>}
          {status.state === "no_base" && <p className="hint">工作区与默认版本的关系尚不明确，请查看差异后再保存或应用。</p>}
          {status.state === "both_changed" && <p className="hint">工作区和默认版本都不同于上次确认一致的内容，请先查看差异。</p>}
          <div className="version-table">
            {!versions && !error && <p role="status"><Loading>正在读取版本…</Loading></p>}
            {versions?.length === 0 && <p className="hint">暂无版本。</p>}
            {(status.workspaceDigest || !!versions?.length) && (
              <div className="version-columns" aria-hidden="true">
                <span>版本</span><span>创建时间</span><span>{t("library.table.colActions")}</span>
              </div>
            )}
            {(status.workspaceDigest || !!versions?.length) && (
              <ul className="version-list">
                {status.workspaceDigest && (
                  <li>
                    <div className="version-info">
                      <div className="version-title">
                        <code title={status.workspaceDigest}>{shortVersion({ id: "", contentDigest: status.workspaceDigest }, versions ?? [])}</code>
                        <span className="skill-version-type">内容摘要</span>
                        <span className="badge">当前工作区</span>
                      </div>
                    </div>
                    <span className="version-time" aria-label="创建时间未知">—</span>
                  </li>
                )}
                {versions?.map((version) => (
                  <li key={version.id}>
                    <div className="version-info">
                      <div className="version-title">
                        <Link className="version-content-link" to={`/skills/${status.skillId}?${new URLSearchParams({ version: version.id })}`} title={versionDigest(version)}>
                          <code>{shortVersion(version, versions)}</code>
                        </Link>
                        {versionDigest(version) && <span className="skill-version-type">内容摘要</span>}
                        {version.id === status.targetVersionId && <span className="badge is-ok">{t("ui.default.version")}</span>}
                        {version.available && version.contentDigest && version.contentDigest === status.workspaceDigest && <span className="badge is-ok">与工作区一致</span>}
                        {!version.available && <span className="badge">快照不可用</span>}
                      </div>
                      {version.notes && <p>{version.notes}</p>}
                    </div>
                    <time className="version-time" dateTime={version.createTime}>{versionLabel(version)}</time>
                    {version.available && (!version.contentDigest || version.contentDigest !== status.workspaceDigest) && (
                      <div className="version-row-actions">
                        <button
                          type="button"
                          className="text-button"
                          aria-label={`查看工作区与版本 ${shortVersion(version, versions)} 的差异`}
                          disabled={busy}
                          onClick={() => void compare(version.id)}
                        >
                          查看差异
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
        <Dialog title="保存到技能库" compact onClose={() => { setDialog(null); setError(""); }} disableClose={busy}>
          <div className="form-stack">
            {error && <p className="inline-alert" role="alert">{error}。请关闭后刷新状态，再重试。</p>}
            <div className="dialog-summary">
              <p>将工作区当前内容保存为「{status?.skillName}」的版本。相同内容会复用已有版本。</p>
              {project && (
                <p className="dialog-summary-meta">
                  <span>贡献项目</span>
                  <strong>{project.name}</strong>
                  <code>{project.path}</code>
                </p>
              )}
            </div>
            <label className="checkbox-row">
              <input type="checkbox" checked={makeDefault} onChange={(event) => setMakeDefault(event.target.checked)} />
              <span>同时将新版本设为默认版本</span>
            </label>
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => { setDialog(null); setError(""); }}>{t("common.cancel")}</button>
              <button type="button" disabled={busy} onClick={() => void save()}>{busy ? <Loading>保存中…</Loading> : "保存版本"}</button>
            </div>
          </div>
        </Dialog>
      )}

      {dialog === "compare" && (
        <Dialog title="查看版本差异" onClose={() => { setDialog(null); setError(""); }} disableClose={busy}>
          <div className="form-stack">
            {error && (
              <p className="inline-alert" role="alert">
                <span>
                  {error}。{comparePhase === "compare" ? "请重试或选择其他版本。" : "请刷新状态后重试；如已开始应用，可在后端快照目录的 workspace-recovery 中查找原文件快照。"}
                </span>
                {comparePhase === "compare" && <button type="button" className="text-button" onClick={() => void compare(selected)}>{t("common.retry")}</button>}
              </p>
            )}
            <div className="compare-sources">
              <CompareSnapshot label="当前工作区" digest={comparison?.leftDigest} versions={versions ?? []} loading={busy} />
              <label className="field-stack">
                <span className="field-label">技能库版本</span>
                <select value={selected} disabled={busy} onChange={(event) => void compare(event.target.value)}>
                  {(versions ?? []).filter((version) => version.available).map((version) => (
                    <option key={version.id} value={version.id}>
                      {shortVersion(version, versions ?? [])} · {version.id === status?.targetVersionId ? "默认版本 · " : ""}{versionLabel(version)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="hint">删除：当前工作区 · 新增：技能库版本</p>
            {busy && <p role="status">{comparePhase === "compare" ? <Loading>{t("ui.comparing")}</Loading> : <Loading>正在应用…</Loading>}</p>}
            {comparison && (comparison.files?.length ? <CompareResults files={comparison.files} /> : <p role="status">当前工作区与所选版本内容一致。</p>)}
            <div className="dialog-actions">
              {comparison && !!comparison.files?.length && (
                <p className="compare-notice">应用会覆盖或删除差异中列出的工作区文件，可在「更新记录」中恢复原文件。</p>
              )}
              <button type="button" className="secondary" disabled={busy} onClick={() => { setDialog(null); setError(""); }}>{t("common.close")}</button>
              <button type="button" disabled={busy || !comparison?.leftDigest || !comparison.files?.length} onClick={() => void apply()}>应用到工作区</button>
            </div>
          </div>
        </Dialog>
      )}
      {confirmDialog}
    </section>
  );
}
