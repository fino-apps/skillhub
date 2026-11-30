import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { applyWorkspaceVersion, compareSkills, deleteWorkspaceLink, getWorkspaceLink, saveWorkspaceVersion } from "@/generated/api-client";
import { CompareResults, type Change } from "./compare-panel";
import { fetchAllVersions, libraryNavigation, message } from "./library-api";
import { shortVersion, versionLabel, type SkillVersion } from "./skill-version";
import { Dialog } from "./skill-ui";

type Status = { linked?: boolean; skillId?: string; skillName?: string; workspaceDigest?: string; targetVersionId?: string; state?: string; problem?: string };
type Comparison = { files?: Change[]; leftDigest?: string; rightDigest?: string };
const labels: Record<string, string> = { equal: "内容一致", workspace_changed: "工作区有改动", target_changed: "与默认版本不同", both_changed: "两边均有改动", no_base: "尚未建立基准", unavailable: "暂时无法比较" };

export default function WorkspaceLink({ directory, revision, onCollect, onUpdated, onStatus }: { directory: string; revision: number; onCollect: () => void; onUpdated: () => void; onStatus: (text: string) => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [versions, setVersions] = useState<SkillVersion[]>([]);
  const [selected, setSelected] = useState("");
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [dialog, setDialog] = useState<"compare" | "save" | null>(null);
  const [makeDefault, setMakeDefault] = useState(false);
  const refresh = useCallback(async () => {
    const result = await getWorkspaceLink<Status>({ directory });
    setStatus(result); setSelected(result.targetVersionId || ""); setComparison(null);
    if (result.skillId && result.state !== "unavailable") setVersions(await fetchAllVersions(result.skillId, new AbortController().signal));
    else setVersions([]);
  }, [directory]);
  useEffect(() => { setStatus(null); setError(""); void refresh().catch((err) => setError(message(err))); }, [refresh, revision]);
  useEffect(() => {
    onStatus(error && !status ? "关联状态不可用" : !status ? "正在检查关联…" : !status.linked ? "尚未关联技能库" : labels[status.state || ""] || "无法判断");
  }, [status, error, onStatus]);

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  async function compare(versionId: string) {
    if (!versionId) return;
    setComparison(null); setDialog("compare");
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
    await run(async () => {
      await applyWorkspaceVersion({ directory, skillId: status.skillId, versionId: selected, expectedDigest: comparison.leftDigest });
      await refresh(); onUpdated(); setDialog(null); setNotice("已应用默认版本。原内容的恢复快照保存在后端快照目录的 workspace-recovery 中。");
    });
  }
  return <section className="workspace-link" aria-label="技能库关联">
    <div className="workspace-link-heading"><div><h2>技能库</h2><p>比较工作区文件与技能库版本，选择保存或应用。</p></div>
      {status?.linked && <button type="button" className="secondary" disabled={busy} onClick={() => void run(refresh)}>刷新状态</button>}
    </div>
    {error && <p className="skillhub-alert" role="alert">{error}</p>}
    {notice && <p className="workspace-notice" role="status">{notice}</p>}
    {!status && !error && <p role="status">正在检查关联…</p>}
    {status && !status.linked && <div className="workspace-link-empty"><span>尚未关联技能库</span><button type="button" onClick={onCollect}>收录或关联</button></div>}
    {status?.linked && <>
      <div className="workspace-link-status"><div><span className="workspace-link-label">关联 Skill</span><Link to={`/skills/${status.skillId}`}>{status.skillName || "关联条目已失效"}</Link></div><div><span className="workspace-link-label">相对默认版本</span><strong>{labels[status.state || ""] || "无法判断"}</strong></div></div>
      {status.problem && <p className="skillhub-hint">{status.problem}</p>}
      {status.state === "no_base" && <p className="skillhub-hint">当前内容没有共同基准。先查看差异，再选择保存或应用。</p>}
      {status.state === "both_changed" && <p className="skillhub-hint">工作区和默认版本都不同于上次确认一致的内容，请先查看差异。</p>}
      <div className="workspace-link-actions">
        {status.targetVersionId && status.state !== "unavailable" && <button type="button" className="secondary" disabled={busy} onClick={() => void compare(status.targetVersionId!)}>查看差异</button>}
        <button type="button" disabled={busy || status.state === "unavailable"} onClick={() => { setMakeDefault(false); setDialog("save"); }}>保存到技能库</button>
        <button type="button" className="skillhub-text-button" disabled={busy} onClick={() => { if (window.confirm("解除关联？工作区文件和技能库版本都会保留。")) void run(async () => { await deleteWorkspaceLink({ directory }); await refresh(); setNotice("已解除关联。"); }); }}>解除关联</button>
      </div>
    </>}
    {dialog === "save" && <Dialog title="保存到技能库" compact onClose={() => setDialog(null)} disableClose={busy}>
      {error && <p className="skillhub-alert" role="alert">{error}。请关闭后刷新状态，再重试。</p>}
      <p>将工作区当前内容保存为「{status?.skillName}」的版本。相同内容会复用已有版本。</p>
      <label className="workspace-link-checkbox"><input type="checkbox" checked={makeDefault} onChange={(event) => setMakeDefault(event.target.checked)} />设为技能库默认版本</label>
      <div className="workspace-link-actions"><button type="button" className="secondary" disabled={busy} onClick={() => setDialog(null)}>取消</button><button type="button" disabled={busy} onClick={() => void save()}>{busy ? "保存中…" : "保存版本"}</button></div>
    </Dialog>}
    {dialog === "compare" && <Dialog title="查看版本差异" onClose={() => setDialog(null)} disableClose={busy}>
      <div className="workspace-link-compare">{error && <p className="skillhub-alert" role="alert">{error}。如更新已经开始，请在后端快照目录的 workspace-recovery 中查找原文件快照；刷新状态后再重试。</p>}<label>比较版本<select value={selected} disabled={busy} onChange={(event) => { setSelected(event.target.value); void compare(event.target.value); }}>
        {versions.filter((version) => version.available).map((version) => <option key={version.id} value={version.id}>{version.id === status?.targetVersionId ? "默认版本 · " : ""}{versionLabel(version)} · {shortVersion(version, versions)}</option>)}
      </select></label><p className="skillhub-hint">左侧是工作区，右侧是所选技能库版本。应用时会保存工作区的恢复快照。</p>
      {busy && <p role="status">处理中…</p>}
      {comparison && (comparison.files?.length ? <CompareResults files={comparison.files} /> : <p>内容一致。</p>)}
      <div className="workspace-link-actions"><button type="button" className="secondary" disabled={busy} onClick={() => setDialog(null)}>关闭</button><button type="button" disabled={busy || !comparison || selected !== status?.targetVersionId || !comparison.files?.length} onClick={() => { if (window.confirm("应用默认版本会覆盖或删除上面列出的工作区文件。继续吗？")) void apply(); }}>应用到工作区</button></div>
      {selected !== status?.targetVersionId && <p className="skillhub-hint">其他版本可用于比对；如需应用，请先在技能库中设为默认版本。</p>}
      </div>
    </Dialog>}
  </section>;
}
