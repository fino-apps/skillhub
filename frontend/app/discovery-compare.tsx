import { useEffect, useState } from "react";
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
  const [right, setRight] = useState(candidates.length > 1 ? "1" : "0");
  const [files, setFiles] = useState<Change[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (left === right || !candidates[Number(left)] || !candidates[Number(right)]) {
      setFiles(null);
      setError("");
      setBusy(false);
      return;
    }
    const controller = new AbortController();
    setBusy(true);
    setError("");
    setFiles(null);
    const github = (index: string) => ({
      repositoryUrl: `https://github.com/${source}`,
      ref: commit,
      skillPath: candidates[Number(index)].path ?? "",
    });
    void compareSkills<{ files?: Change[] }>(
      { left: { github: github(left) }, right: { github: github(right) } },
      { signal: controller.signal },
    ).then(
      (result) => {
        if (!controller.signal.aborted) {
          setFiles(result.files ?? []);
          setBusy(false);
        }
      },
      (err) => {
        if (!controller.signal.aborted) {
          setError(message(err));
          setBusy(false);
        }
      },
    );
    return () => controller.abort();
  }, [source, commit, candidates, left, right, retry]);

  const options = candidates.map((candidate, index) => (
    <option value={index} key={`${candidate.path}:${index}`}>{candidate.path || "仓库根目录"}</option>
  ));

  return (
    <Dialog title="查看候选目录差异" onClose={onClose} disableClose={busy}>
      <div className="form-stack">
        <div className="compare-sources">
          <label className="field-stack">
            <span className="field-label">基准目录</span>
            <select value={left} disabled={busy} onChange={(event) => setLeft(event.target.value)}>{options}</select>
          </label>
          <label className="field-stack">
            <span className="field-label">对比目录</span>
            <select value={right} disabled={busy} onChange={(event) => setRight(event.target.value)}>{options}</select>
          </label>
        </div>
        <p className="hint">固定 Git Commit：<code className="git-commit">{commit.slice(0, 12)}</code> · 删除：基准目录 · 新增：对比目录</p>
        {left === right && <p className="hint">请选择两个不同的目录以对比差异。</p>}
        {busy && <p role="status"><Loading>正在比较文件差异…</Loading></p>}
        {error && (
          <div className="inline-alert">
            <Failure error={error} />
            <button type="button" className="text-button" onClick={() => setRetry((value) => value + 1)}>重新比较</button>
          </div>
        )}
        {files && <CompareResults files={files} />}
      </div>
    </Dialog>
  );
}
