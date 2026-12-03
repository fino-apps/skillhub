import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { applyWorkspaceVersion, compareSkills, deleteWorkspaceLink, getWorkspaceLink, saveWorkspaceVersion } from "@/generated/api-client";
import { CompareResults, type Change } from "./compare-panel";
import { fetchAllVersions, libraryNavigation, message } from "./library-api";
import { shortVersion, versionDigest, versionLabel, type SkillVersion } from "./skill-version";
import { Dialog, Menu, OperationFeedback } from "./skill-ui";

type Status = { linked?: boolean; skillId?: string; skillName?: string; workspaceDigest?: string; targetVersionId?: string; state?: string; problem?: string };
type Comparison = { files?: Change[]; leftDigest?: string; rightDigest?: string };
const labels: Record<string, string> = { equal: "内容一致", workspace_changed: "工作区有改动", target_changed: "与默认版本不同", both_changed: "两边均有改动", no_base: "尚未建立基准", unavailable: "暂时无法比较" };

export default function WorkspaceLink({ directory, revision, onCollect, onUpdated, onStatus }: { directory: string; revision: number; onCollect: () => void; onUpdated: () => void; onStatus: (text: string) => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [comparePhase, setComparePhase] = useState<"compare" | "apply">("compare");
  const [versions, setVersions] = useState<SkillVersion[] | null>(null);
  const [selected, setSelected] = useState("");
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [dialog, setDialog] = useState<"compare" | "save" | null>(null);
  const [makeDefault, setMakeDefault] = useState(false);
  const refresh = useCallback(async () => {
    const result = await getWorkspaceLink<Status>({ directory });
    setStatus(result); setSelected(result.targetVersionId || ""); setComparison(null); setVersions(null);
    if (result.skillId && result.skillName) setVersions(await fetchAllVersions(result.skillId));
    else setVersions([]);
  }, [directory]);
  useEffect(() => { setStatus(null); setError(""); void refresh().catch((err) => setError(message(err))); }, [refresh, revision]);
  useEffect(() => {
    onStatus(error && !status ? "关联状态不可用" : !status ? "正在检查关联…" : !status.linked ? "未保存到技能库" : labels[status.state || ""] || "无法判断");
  }, [status, error, onStatus]);

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  async function compare(versionId: string) {
    if (!versionId) return;
    setComparePhase("compare");
    setSelected(versionId); setComparison(null); setDialog("compare");
    await run(async () => {
      const result = await compareSkills<Comparison>({ left: { localPath: directory }, right: { versionId } });
      setComparison(result);
    });
  }
  async function save() {
    if (!status?.skillId || !status.workspaceDigest) return;
    await run(async () => {
      await saveWorkspaceVersion({ directory, skillId: status.skillId, expectedDigest: status.workspaceDigest, makeDefault });
      libraryNavigation.revision += 1; await refresh(); setDialog(null);
      setNotice(makeDefault ? "已保存为技能库默认版本。" : "已保存到技能库；默认版本保持不变。");
    });
  }
  async function apply() {
    if (!status?.skillId || !comparison?.leftDigest || !selected) return;
    setComparePhase("apply");
    await run(async () => {
      await applyWorkspaceVersion({ directory, skillId: status.skillId, versionId: selected, expectedDigest: comparison.leftDigest });
      await refresh(); onUpdated(); setDialog(null); setNotice("已更新工作区版本。原内容的恢复快照保存在后端快照目录的 workspace-recovery 中。");
    });
  }
  return <section className="workspace-link" aria-label="技能库版本">
    <div className="workspace-link-heading"><div className={`workspace-link-heading-info${status?.linked ? " is-linked" : ""}`}><div className="workspace-link-heading-title"><h2>技能库版本</h2>{versions && status?.linked && <span className="workspace-version-count">{versions.length} 个</span>}</div>
      {status?.linked ? <p className="workspace-link-meta"><span className="workspace-linked-skill">关联 Skill：<Link to={`/skills/${status.skillId}`}>{status.skillName || "关联条目已失效"}</Link></span>{status.state !== "equal" && <><span aria-hidden="true">·</span><span>相对默认版本：{labels[status.state || ""] || "无法判断"}</span></>}</p> : <p>保存工作区内容，或应用技能库中的版本。</p>}</div>
      {status?.linked && <div className="workspace-link-toolbar"><button type="button" className="secondary" disabled={busy || status.state === "unavailable"} onClick={() => { setMakeDefault(false); setDialog("save"); }}>保存工作区版本</button><Menu label="版本更多操作">
        <button type="button" disabled={busy} onClick={() => void run(refresh)}>刷新状态</button>
        <button type="button" className="skill-danger" disabled={busy} onClick={() => { if (window.confirm("解除关联？工作区文件和技能库版本都会保留。")) void run(async () => { await deleteWorkspaceLink({ directory }); await refresh(); setNotice("已解除关联。"); }); }}>解除关联</button>
      </Menu></div>}
    </div>
    {error && <p className="skillhub-alert" role="alert">{error}</p>}
    <OperationFeedback error="" notice={notice} savedPath="" floating dismiss={() => setNotice("")} />
    {!status && !error && <p role="status">正在检查关联…</p>}
    {status && !status.linked && <div className="workspace-link-empty"><span>未保存到技能库</span><button type="button" onClick={onCollect}>保存到技能库</button></div>}
    {status?.linked && <>
      {status.problem && <p className="skillhub-hint">{status.problem}</p>}
      {status.state === "no_base" && <p className="skillhub-hint">当前内容没有共同基准。先查看差异，再选择保存或应用。</p>}
      {status.state === "both_changed" && <p className="skillhub-hint">工作区和默认版本都不同于上次确认一致的内容，请先查看差异。</p>}
      <div className="workspace-versions">
        {!versions && !error && <p role="status">正在读取版本…</p>}
        {versions?.length === 0 && <p className="skillhub-hint">暂无版本。</p>}
        {(status.workspaceDigest || !!versions?.length) && <div className="workspace-version-columns" aria-hidden="true"><span>版本</span><span>创建时间</span><span>操作</span></div>}
        {(status.workspaceDigest || !!versions?.length) && <ul className="workspace-version-list">
          {status.workspaceDigest && <li>
            <div className="workspace-version-info"><div className="workspace-version-title"><code title={status.workspaceDigest}>{shortVersion({ id: "", contentDigest: status.workspaceDigest }, versions ?? [])}</code><span className="skill-version-type">内容摘要</span><span>当前工作区</span></div></div>
            <span className="workspace-version-time" aria-label="创建时间未知">—</span>
          </li>}
          {versions?.map((version) => <li key={version.id}>
          <div className="workspace-version-info">
            <div className="workspace-version-title"><Link className="version-content-link" to={`/skills/${status.skillId}?${new URLSearchParams({ version: version.id })}`} title={versionDigest(version)}><code>{shortVersion(version, versions)}</code></Link>
              {versionDigest(version) && <span className="skill-version-type">{version.commitSha ? "Git Commit" : "内容摘要"}</span>}
              {version.id === status.targetVersionId && <span className="workspace-version-default">默认版本</span>}
              {version.available && version.contentDigest && version.contentDigest === status.workspaceDigest && <span className="workspace-version-match">与工作区一致</span>}
              {!version.available && <span>快照不可用</span>}
            </div>
            {version.notes && <p>{version.notes}</p>}
          </div>
          <time className="workspace-version-time" dateTime={version.createTime}>{versionLabel(version)}</time>
          {version.available && (!version.contentDigest || version.contentDigest !== status.workspaceDigest) && <button type="button" className="skillhub-text-button workspace-version-apply" aria-label={`查看工作区与版本 ${shortVersion(version, versions)} 的差异`} disabled={busy} onClick={() => void compare(version.id)}>查看差异</button>}
        </li>)}</ul>}
      </div>
    </>}
    {dialog === "save" && <Dialog title="保存到技能库" compact onClose={() => setDialog(null)} disableClose={busy}>
      {error && <p className="skillhub-alert" role="alert">{error}。请关闭后刷新状态，再重试。</p>}
      <p>将工作区当前内容保存为「{status?.skillName}」的版本。相同内容会复用已有版本。</p>
      <label className="workspace-link-checkbox"><input type="checkbox" checked={makeDefault} onChange={(event) => setMakeDefault(event.target.checked)} />设为技能库默认版本</label>
      <div className="workspace-link-actions"><button type="button" className="secondary" disabled={busy} onClick={() => setDialog(null)}>取消</button><button type="button" disabled={busy} onClick={() => void save()}>{busy ? "保存中…" : "保存版本"}</button></div>
    </Dialog>}
    {dialog === "compare" && <Dialog title="查看版本差异" onClose={() => setDialog(null)} disableClose={busy}>
      <div className="workspace-link-compare">
      {error && <p className="skillhub-alert" role="alert"><span>{error}。{comparePhase === "compare" ? "请重试或选择其他版本。" : "请刷新状态后重试；如已开始应用，可在后端快照目录的 workspace-recovery 中查找原文件快照。"}</span>{comparePhase === "compare" && <button type="button" className="skillhub-text-button" onClick={() => void compare(selected)}>重试</button>}</p>}
      <div className="workspace-compare-sources">
        <div className="workspace-compare-source"><span>当前工作区</span><div className="workspace-compare-current">{comparison?.leftDigest ? <code title={comparison.leftDigest}>{shortVersion({ id: "", contentDigest: comparison.leftDigest }, versions ?? [])}</code> : <span>{busy ? "正在比较…" : "摘要不可用"}</span>}</div></div>
        <label className="workspace-compare-source">技能库版本<select value={selected} disabled={busy} onChange={(event) => void compare(event.target.value)}>
          {(versions ?? []).filter((version) => version.available).map((version) => <option key={version.id} value={version.id}>{version.id === status?.targetVersionId ? "默认版本 · " : ""}{shortVersion(version, versions ?? [])} · {versionLabel(version)}</option>)}
        </select></label>
      </div>
      <p className="skillhub-hint">删除：当前工作区 · 新增：技能库版本</p>
      {busy && <p role="status">{comparePhase === "compare" ? "正在比较…" : "正在应用…"}</p>}
      {comparison && (comparison.files?.length ? <CompareResults files={comparison.files} allowLineWrap /> : <p role="status">当前工作区与所选版本内容一致。</p>)}
      <div className="workspace-link-actions workspace-compare-actions">
        {comparison && !!comparison.files?.length && <p className="workspace-compare-notice">应用会覆盖或删除差异中列出的工作区文件，原内容会保存为恢复快照。</p>}
        <button type="button" disabled={busy || !comparison?.leftDigest || !comparison.files?.length} onClick={() => void apply()}>应用到工作区</button>
      </div>
      </div>
    </Dialog>}
  </section>;
}
