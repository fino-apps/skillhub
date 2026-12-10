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

type Outcome = {
  skillId: string;
  name: string;
  ok: boolean;
  error?: string;
};

export function LibraryBatchUpdateDialog({
  items,
  skippedCount,
  onClose,
  onComplete,
}: {
  items: UpdatableSkillItem[];
  skippedCount: number;
  onClose: () => void;
  onComplete: (updatedCount: number, madeDefault: boolean) => void;
}) {
  const [makeDefault, setMakeDefault] = useState(false);
  const [running, setRunning] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const [results, setResults] = useState<Outcome[] | null>(null);

  async function applyAll(targets: UpdatableSkillItem[], previousSuccesses: Outcome[] = []) {
    setRunning(true);
    setDoneCount(0);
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
      } catch (err) {
        outcome.push({ skillId: item.skill.id, name: item.skill.name, ok: false, error: message(err) });
      }
      setDoneCount((count) => count + 1);
    }
    setResults(outcome);
    setRunning(false);
    const succeededCount = outcome.filter((entry) => entry.ok).length;
    if (succeededCount > 0) onComplete(succeededCount, makeDefault);
  }

  const succeeded = results?.filter((entry) => entry.ok) ?? [];
  const failed = results?.filter((entry) => !entry.ok) ?? [];
  const retryItems = failed
    .map((entry) => items.find((item) => item.skill.id === entry.skillId))
    .filter((item): item is UpdatableSkillItem => !!item);

  return (
    <Dialog title={`批量更新 ${items.length} 项 Skill`} compact disableClose={running} onClose={onClose}>
      <div className="form-stack">
        {!results ? (
          <>
            <p className="hint">
              从 GitHub 拉取所选 Skill 的上游最新内容并保存为新版本。
            </p>
            {skippedCount > 0 && (
              <p className="hint">
                已自动跳过 {skippedCount} 项暂无更新或非 GitHub 来源的 Skill。
              </p>
            )}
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
            {running && <p role="status"><Loading>正在更新 {doneCount} / {items.length}…</Loading></p>}
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={running} onClick={onClose}>取消</button>
              <button type="button" disabled={running} onClick={() => void applyAll(items)}>
                {running ? <Loading>更新中…</Loading> : `更新 ${items.length} 项`}
              </button>
            </div>
          </>
        ) : (
          <>
            <p role="status">
              已保存 {succeeded.length} 项新版本{makeDefault && succeeded.length > 0 ? "并设为默认版本" : ""}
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
            {running && <p role="status"><Loading>正在重试 {doneCount} / {retryItems.length}…</Loading></p>}
            <div className="dialog-actions">
              {retryItems.length > 0 && (
                <button
                  type="button"
                  className="secondary"
                  disabled={running}
                  onClick={() => void applyAll(retryItems, succeeded)}
                >
                  {running ? <Loading>重试中…</Loading> : `重试失败项 (${retryItems.length})`}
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
