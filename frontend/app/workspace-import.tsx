import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { commitWorkspaceImport, compareSkills, previewWorkspaceImport } from "@/generated/api-client";
import { CompareResults, type Change } from "./compare-panel";
import { libraryNavigation, message } from "./library-api";
import { Dialog } from "./skill-ui";

type Candidate = { skillId: string; name: string; source?: string; sameSource?: boolean; sameName?: boolean; matchingVersionId?: string; snapshotAvailable?: boolean; defaultVersionId?: string };
type Preview = { name: string; digest: string; revision: string; candidates?: Candidate[] };
type Row = { directory: string; preview?: Preview; choice: string; error?: string; done?: string };

type Props = { directories: string[]; onClose: () => void; onComplete: (completed: string[]) => void };

function initialChoice(preview: Preview) {
  const candidates = preview.candidates ?? [];
  if (candidates.some((item) => item.matchingVersionId && item.snapshotAvailable)) return "skip";
  return candidates.length ? "" : "new";
}

export default function WorkspaceImport({ directories, onClose, onComplete }: Props) {
  const [rows, setRows] = useState<Row[]>(() => directories.map((directory) => ({ directory, choice: "" })));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [comparison, setComparison] = useState<{ key: string; changes?: Change[]; error?: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let next = 0;
    async function worker() {
      while (next < directories.length && !controller.signal.aborted) {
        const directory = directories[next++];
        try {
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
      const preview = await previewWorkspaceImport<Preview>({ directory });
      setRows((current) => current.map((row) => row.directory === directory ? { directory, preview, choice: initialChoice(preview) } : row));
    } catch (error) { setRows((current) => current.map((row) => row.directory === directory ? { ...row, error: message(error) } : row)); }
    finally { setBusy(false); }
  }

  async function compare(row: Row, candidate: Candidate) {
    if (!candidate.defaultVersionId) return;
    const key = `${row.directory}\n${candidate.skillId}`;
    setComparison({ key });
    try {
      const result = await compareSkills<{ files?: Change[] }>({ left: { versionId: candidate.defaultVersionId }, right: { localPath: row.directory } });
      setComparison((current) => current?.key === key ? { key, changes: result.files ?? [] } : current);
    } catch (error) { setComparison((current) => current?.key === key ? { key, error: message(error) } : current); }
  }

  async function commit() {
    setBusy(true);
    const completed: string[] = rows.filter((row) => !!row.done).map((row) => row.directory);
    for (const row of rows) {
      if (row.done || row.error || !row.preview || !row.choice) continue;
      if (row.choice === "skip") {
        completed.push(row.directory);
        setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, done: "已跳过" } : item));
        continue;
      }
      const [action, targetSkillId = ""] = row.choice.split(":");
      try {
        const result = await commitWorkspaceImport<{ created?: boolean }>({ directory: row.directory, digest: row.preview.digest, revision: row.preview.revision, action, targetSkillId });
        completed.push(row.directory);
        libraryNavigation.revision += 1;
        setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, done: result.created ? action === "new" ? "已收录" : "已保存版本" : "内容已存在或快照已补齐" } : item));
      } catch (error) {
        setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, error: `${message(error)}。请重新预览后再试。` } : item));
      }
    }
    onComplete(completed);
    setBusy(false);
  }

  const pending = rows.filter((row) => !row.done);
  const canCommit = pending.some((row) => row.preview && !row.error && row.choice);
  const exact = rows.filter((row) => row.preview?.candidates?.some((item) => item.matchingVersionId && item.snapshotAvailable)).length;
  const fresh = rows.filter((row) => row.preview && !row.preview.candidates?.length).length;
  const uncertain = rows.filter((row) => row.preview?.candidates?.length && !row.preview.candidates.some((item) => item.matchingVersionId && item.snapshotAvailable)).length;

  return <Dialog title="收录预览" onClose={onClose} disableClose={busy}>
    <div className="workspace-import">
      {loading ? <p role="status">正在检查技能库…</p> : <p className="skillhub-hint">新增 {fresh} 项 · 内容已存在 {exact} 项 · 待确认 {uncertain} 项{rows.some((row) => row.error) ? ` · 失败 ${rows.filter((row) => row.error).length} 项` : ""}</p>}
      {!loading && pending.some((row) => !row.choice || row.error) && <p className="skillhub-hint">未选择或预览失败的条目会保留，可单独处理。</p>}
      <div className="workspace-import-list">{rows.map((row) => <section className="workspace-import-item" key={row.directory}>
        <div className="workspace-import-heading"><strong>{row.preview?.name || row.directory.split("/").pop()}</strong>{row.done && <span role="status">{row.done}</span>}</div>
        <p className="skillhub-hint"><code>{row.directory}</code></p>
        {row.error && <div className="skillhub-alert" role="alert"><span>{row.error}</span><button type="button" className="skillhub-text-button" disabled={busy} onClick={() => void refresh(row.directory)}>重新预览</button></div>}
        {row.preview && !row.done && <>
          {(row.preview.candidates ?? []).map((candidate) => <div className="workspace-import-candidate" key={candidate.skillId}>
            <div><Link to={`/skills/${candidate.skillId}`} target="_blank" rel="noreferrer">{candidate.name}</Link><span> · {candidate.matchingVersionId ? candidate.snapshotAvailable ? "内容相同" : "内容相同，快照缺失或损坏" : candidate.sameSource ? "来源相同，内容有差异" : "名称相同，待确认"}</span>{candidate.source && <small>{candidate.source}</small>}</div>
            {candidate.defaultVersionId && !candidate.matchingVersionId && <button type="button" className="skillhub-text-button" disabled={busy} onClick={() => void compare(row, candidate)}>比对</button>}
            {comparison?.key === `${row.directory}\n${candidate.skillId}` && <div className="workspace-import-comparison">{comparison.error ? <p role="alert">{comparison.error}</p> : comparison.changes ? comparison.changes.length ? <CompareResults files={comparison.changes} /> : <p>内容相同。</p> : <p role="status">正在比对…</p>}</div>}
          </div>)}
          <label>处理方式<select value={row.choice} disabled={busy || !!row.error} onChange={(event) => { const choice = event.target.value; setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, choice } : item)); }}>
            <option value="" disabled>请选择处理方式</option>
            <option value="skip">跳过</option>
            {!row.preview.candidates?.some((item) => item.sameSource) && <option value="new">独立收录</option>}
            {row.preview.candidates?.map((item) => <option key={item.skillId} value={`version:${item.skillId}`}>{item.matchingVersionId ? item.snapshotAvailable ? "使用已有版本" : "补齐快照" : "保存为新版本"} · {item.name}</option>)}
          </select></label>
        </>}
      </section>)}</div>
      <div className="workspace-import-actions"><button type="button" className="secondary" disabled={busy} onClick={onClose}>关闭</button><button type="button" disabled={loading || busy || !canCommit} onClick={() => void commit()}>{busy ? "处理中…" : "处理已选择"}</button></div>
    </div>
  </Dialog>;
}
