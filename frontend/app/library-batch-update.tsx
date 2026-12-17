import { useState } from "react";
import { createVersion } from "@/generated/api-client";
import type { GitHubUpdate } from "./github-update";
import { message, type Skill } from "./library-api";
import { Loading } from "./loading";
import { Dialog } from "./skill-ui";

export type UpdatableSkillItem = {
  skill: Skill;
  update: GitHubUpdate;
};

export type BatchUpdateProgress = {
  saved: number;
  total: number;
  running: boolean;
};

export function BatchUpdateCount({ progress }: { progress: BatchUpdateProgress }) {
  const count = `${progress.saved}/${progress.total}`;
  return (
    <>
      <span className="sr-only">批量更新，已保存 </span>
      {progress.running ? <Loading>{count}</Loading> : count}
    </>
  );
}

type Outcome = {
  skillId: string;
  name: string;
  ok: boolean;
  error?: string;
};

export function LibraryBatchUpdateDialog({
  items,
  skippedCount,
  progress,
  onProgress,
  onClose,
  onComplete,
}: {
  items: UpdatableSkillItem[];
  skippedCount: number;
  progress: BatchUpdateProgress | null;
  onProgress: (progress: BatchUpdateProgress) => void;
  onClose: () => void;
  onComplete: (updatedCount: number, madeDefault: boolean) => void;
}) {
  const [makeDefault, setMakeDefault] = useState(true);
  const [results, setResults] = useState<Outcome[] | null>(null);
  const running = progress?.running ?? false;

  async function applyAll(targets: UpdatableSkillItem[], previousSuccesses: Outcome[] = []) {
    if (running) return;
    let saved = previousSuccesses.length;
    onProgress({ saved, total: items.length, running: true });
    const outcome: Outcome[] = [...previousSuccesses];
    for (const item of targets) {
      try {
        await createVersion({
          skillId: item.skill.id,
          version: {
            makeDefault,
            commitSha: item.update.commitSha,
            sourceRef: item.update.sourceRef || item.skill.defaultVersion?.sourceRef || undefined,
          },
        });
        outcome.push({ skillId: item.skill.id, name: item.skill.name, ok: true });
        saved++;
        onProgress({ saved, total: items.length, running: true });
      } catch (err) {
        outcome.push({ skillId: item.skill.id, name: item.skill.name, ok: false, error: message(err) });
      }
    }
    setResults(outcome);
    onProgress({ saved, total: items.length, running: false });
    const newlySaved = saved - previousSuccesses.length;
    if (newlySaved > 0) onComplete(newlySaved, makeDefault);
  }

  const succeeded = results?.filter((entry) => entry.ok) ?? [];
  const failed = results?.filter((entry) => !entry.ok) ?? [];
  const retryItems = failed
    .map((entry) => items.find((item) => item.skill.id === entry.skillId))
    .filter((item): item is UpdatableSkillItem => !!item);
  const runningCount = progress?.running
    ? <span role="status"><BatchUpdateCount progress={progress} /></span>
    : null;

  return (
    <Dialog title={`批量更新 ${items.length} 项 Skill`} compact disableClose={running} onClose={onClose}>
      <div className="form-stack">
        {!results ? (
          <>
            <div className="dialog-summary">
              <p className="hint">
                从 GitHub 拉取所选 Skill 的上游最新内容并保存为新版本。
              </p>
              {skippedCount > 0 && (
                <p className="hint">
                  已自动跳过 {skippedCount} 项暂无更新或非 GitHub 来源的 Skill。
                </p>
              )}
            </div>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={makeDefault}
                disabled={running}
                onChange={(event) => setMakeDefault(event.target.checked)}
              />
              <span>同时将新版本设为默认版本</span>
            </label>
            <ul className="candidate-list">
              {items.map(({ skill, update }) => (
                <li key={skill.id} className="batch-update-item">
                  <strong>{skill.name}</strong>
                  <small>
                    {update.sourceRef ? `${update.sourceRef} · ` : ""}
                    {update.commitSha?.slice(0, 7)}
                  </small>
                </li>
              ))}
            </ul>
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={running} onClick={onClose}>取消</button>
              <button type="button" disabled={running} onClick={() => void applyAll(items)}>
                {runningCount ?? `更新 ${items.length} 项`}
              </button>
            </div>
          </>
        ) : (
          <>
            <p role="status">
              已保存 {succeeded.length}/{items.length}{makeDefault && succeeded.length > 0 ? "，并设为默认版本" : ""}
              {failed.length > 0 ? `，失败 ${failed.length} 项` : ""}。
            </p>
            {failed.length > 0 && (
              <div className="import-feedback">
                <ul>
                  {failed.map((entry) => (
                    <li key={entry.skillId}><strong>{entry.name}</strong>：{entry.error}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="dialog-actions">
              {retryItems.length > 0 && (
                <button
                  type="button"
                  className="secondary"
                  disabled={running}
                  onClick={() => void applyAll(retryItems, succeeded)}
                >
                  {runningCount ?? `重试失败项 (${retryItems.length})`}
                </button>
              )}
              <button type="button" disabled={running} onClick={onClose}>完成</button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
