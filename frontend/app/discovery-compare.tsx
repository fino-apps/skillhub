import { useState } from "react";
import { compareSkills } from "@/generated/api-client";
import { CompareResults, type Change } from "./compare-panel";
import { message, type Candidate } from "./library-api";
import { Loading } from "./loading";
import { Dialog, Failure } from "./skill-ui";

export default function DiscoveryCompare({
  source,
  commit,
  candidates,
  onClose,
}: {
  source: string;
  commit: string;
  candidates: Candidate[];
  onClose: () => void;
}) {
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
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const options = candidates.map((candidate, index) => (
    <option value={index} key={`${candidate.path}:${index}`}>{candidate.path || "仓库根目录"}</option>
  ));

  return (
    <Dialog title="查看候选目录差异" onClose={onClose} disableClose={busy}>
      <div className="form-stack">
        <div className="compare-sources">
          <label className="field-stack">
            <span className="field-label">基准目录</span>
            <select value={left} disabled={busy} onChange={(event) => { setLeft(event.target.value); setFiles(null); setError(""); }}>{options}</select>
          </label>
          <label className="field-stack">
            <span className="field-label">对比目录</span>
            <select value={right} disabled={busy} onChange={(event) => { setRight(event.target.value); setFiles(null); setError(""); }}>{options}</select>
          </label>
        </div>
        <p className="hint">固定 Git Commit：<code className="git-commit">{commit}</code> · 删除：基准目录 · 新增：对比目录</p>
        <div className="dialog-actions">
          <button type="button" disabled={busy || left === right} onClick={() => void compare()}>
            {busy ? <Loading>正在比较…</Loading> : "比较文件差异"}
          </button>
        </div>
        <Failure error={error} />
        {files && <CompareResults files={files} />}
      </div>
    </Dialog>
  );
}
