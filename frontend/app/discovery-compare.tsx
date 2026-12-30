import { t } from "@/i18n";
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
    <option value={index} key={`${candidate.path}:${index}`}>{candidate.path || t("intake.repository.root")}</option>
  ));

  return (
    <Dialog title={t("disc.compareTitle")} onClose={onClose} disableClose={busy}>
      <div className="form-stack">
        <div className="compare-sources">
          <label className="field-stack">
            <span className="field-label">{t("disc.baseDir")}</span>
            <select value={left} disabled={busy} onChange={(event) => setLeft(event.target.value)}>{options}</select>
          </label>
          <label className="field-stack">
            <span className="field-label">{t("disc.compareDir")}</span>
            <select value={right} disabled={busy} onChange={(event) => setRight(event.target.value)}>{options}</select>
          </label>
        </div>
        <p className="hint">{t("disc.diffHint", { commit: commit.slice(0, 12) })}</p>
        {left === right && <p className="hint">{t("disc.chooseTwo")}</p>}
        {busy && <p role="status"><Loading>{t("disc.comparing")}</Loading></p>}
        {error && (
          <div className="inline-alert">
            <Failure error={error} />
            <button type="button" className="text-button" onClick={() => setRetry((value) => value + 1)}>{t("disc.retry")}</button>
          </div>
        )}
        {files && <CompareResults files={files} />}
      </div>
    </Dialog>
  );
}
