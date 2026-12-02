import { useState } from "react";
import { compareSkills } from "@/generated/api-client";
import { CompareResults, type Change } from "./compare-panel";
import { message, type Candidate } from "./library-api";
import { Dialog } from "./skill-ui";

export default function DiscoveryCompare({ source, commit, candidates, onClose }: { source: string; commit: string; candidates: Candidate[]; onClose: () => void }) {
  const [left, setLeft] = useState("0");
  const [right, setRight] = useState("1");
  const [files, setFiles] = useState<Change[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function compare() {
    setBusy(true);
    setError("");
    setFiles(null);
    const github = (index: string) => ({ repositoryUrl: `https://github.com/${source}`, ref: commit, skillPath: candidates[Number(index)].path ?? "" });
    try {
      const result = await compareSkills<{ files?: Change[] }>({ left: { github: github(left) }, right: { github: github(right) } });
      setFiles(result.files ?? []);
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }

  const options = candidates.map((candidate, index) => <option value={index} key={`${candidate.path}:${index}`}>{candidate.path || "仓库根目录"}</option>);
  return <Dialog title="比较候选目录" onClose={onClose} disableClose={busy}>
    <div className="workspace-import">
      <p className="skillhub-hint">比较固定 commit 的两个目录；该操作会读取仓库文件，不会收录技能。</p>
      <label>左侧目录<select value={left} disabled={busy} onChange={(event) => { setLeft(event.target.value); setFiles(null); }}>{options}</select></label>
      <label>右侧目录<select value={right} disabled={busy} onChange={(event) => { setRight(event.target.value); setFiles(null); }}>{options}</select></label>
      <button type="button" disabled={busy || left === right} onClick={() => void compare()}>{busy ? "正在比较…" : "比较文件差异"}</button>
      {error && <p className="skillhub-alert" role="alert">{error}</p>}
      {files && <CompareResults files={files} />}
    </div>
  </Dialog>;
}
