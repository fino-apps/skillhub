import { t } from "@/i18n";
import { useState } from "react";
import { Link } from "react-router-dom";
import { createVersion } from "@/generated/api-client";
import type { GitHubUpdate } from "./github-update";
import { message, type Skill } from "./library-api";
import { Loading } from "./loading";
import { Dialog } from "./skill-ui";

export type UpdatableSkillItem = {
  skill: Skill;
  update: GitHubUpdate;
};

export type SkippedSkillItem = {
  skillId: string;
  name: string;
  reason: string;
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
      <span className="sr-only">{t("update.srSaved")}</span>
      {progress.running ? <Loading>{count}</Loading> : count}
    </>
  );
}

export type BatchUpdateOutcome = {
  skillId: string;
  name: string;
  status: "succeeded" | "skipped" | "failed";
  error?: string;
};

type FilterKind = "all" | "attention" | "succeeded" | "skipped" | "failed";

export function LibraryBatchUpdateDialog({
  items,
  skippedCount,
  skippedItems,
  progress,
  onProgress,
  onClose,
  onComplete,
}: {
  items: UpdatableSkillItem[];
  skippedCount: number;
  skippedItems?: SkippedSkillItem[];
  progress: BatchUpdateProgress | null;
  onProgress: (progress: BatchUpdateProgress) => void;
  onClose: () => void;
  onComplete: (updatedCount: number, madeDefault: boolean, outcomes: BatchUpdateOutcome[]) => void;
}) {
  const [makeDefault, setMakeDefault] = useState(true);
  const [results, setResults] = useState<BatchUpdateOutcome[] | null>(null);
  const [filter, setFilter] = useState<FilterKind>("all");
  const running = progress?.running ?? false;

  async function applyTargets(targets: UpdatableSkillItem[], existing: BatchUpdateOutcome[] = []) {
    if (running) return;
    const byId = new Map<string, BatchUpdateOutcome>();
    for (const entry of existing) byId.set(entry.skillId, entry);

    let saved = Array.from(byId.values()).filter((entry) => entry.status === "succeeded").length;
    onProgress({ saved, total: items.length, running: true });
    let newlySaved = 0;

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
        byId.set(item.skill.id, { skillId: item.skill.id, name: item.skill.name, status: "succeeded" });
        saved++;
        newlySaved++;
        onProgress({ saved, total: items.length, running: true });
      } catch (err) {
        byId.set(item.skill.id, { skillId: item.skill.id, name: item.skill.name, status: "failed", error: message(err) });
      }
    }

    const combined = Array.from(byId.values());
    setResults(combined);
    const hasAttention = combined.some((entry) => entry.status === "failed" || entry.status === "skipped") || (skippedItems?.length ?? 0) > 0;
    if (hasAttention) setFilter("attention");
    onProgress({ saved, total: items.length, running: false });
    if (newlySaved > 0 || combined.length > 0) {
      onComplete(newlySaved, makeDefault, combined);
    }
  }

  const skippedEntries: BatchUpdateOutcome[] = (skippedItems ?? []).map((entry) => ({
    skillId: entry.skillId,
    name: entry.name,
    status: "skipped",
    error: entry.reason,
  }));
  const allOutcomes: BatchUpdateOutcome[] = results ? [...results, ...skippedEntries] : [];
  const succeeded = results?.filter((entry) => entry.status === "succeeded") ?? [];
  const failed = results?.filter((entry) => entry.status === "failed") ?? [];
  const displaySkippedCount = skippedItems ? skippedItems.length : skippedCount;

  const filteredOutcomes = allOutcomes.filter((entry) => {
    if (filter === "attention") return entry.status === "failed" || entry.status === "skipped";
    if (filter === "succeeded") return entry.status === "succeeded";
    if (filter === "skipped") return entry.status === "skipped";
    if (filter === "failed") return entry.status === "failed";
    return true;
  });

  const retryItems = failed
    .map((entry) => items.find((item) => item.skill.id === entry.skillId))
    .filter((item): item is UpdatableSkillItem => !!item);
  const runningCount = progress?.running
    ? <span role="status"><BatchUpdateCount progress={progress} /></span>
    : null;

  return (
    <Dialog title={t("update.title", { count: items.length })} compact disableClose={running} onClose={onClose}>
      <div className="form-stack">
        {!results ? (
          <>
            <div className="dialog-summary">
              <p className="hint">
                {t("update.help")}
              </p>
              {displaySkippedCount > 0 && (
                <p className="hint">
                  {t("update.skipHelp", { count: displaySkippedCount })}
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
              <span>{t("remaining.also.set.the.new.version.as")}</span>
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
              <button type="button" className="secondary" disabled={running} onClick={onClose}>{t("common.cancel")}</button>
              <button type="button" disabled={running} onClick={() => void applyTargets(items)}>
                {runningCount ?? t("update.action", { count: items.length })}
              </button>
            </div>
          </>
        ) : (
          <>
            <p role="status">
              {t("common.saved")} {succeeded.length}/{items.length}{makeDefault && succeeded.length > 0 ? t("update.setDefault") : ""}
              {displaySkippedCount > 0 ? t("update.skippedSuffix", { count: displaySkippedCount }) : ""}
              {failed.length > 0 ? t("update.failedSuffix", { count: failed.length }) : ""}。
            </p>
            {(failed.length > 0 || skippedEntries.length > 0) && (
              <div className="mcp-client-picker" role="group" aria-label={t("update.filter")}>
                <button type="button" className={filter === "all" ? "is-active" : undefined} onClick={() => setFilter("all")}>
                  {t("update.all", { count: allOutcomes.length })}
                </button>
                <button type="button" className={filter === "attention" ? "is-active" : undefined} onClick={() => setFilter("attention")}>
                  {t("update.attention", { count: failed.length + skippedEntries.length })}
                </button>
                {succeeded.length > 0 && (
                  <button type="button" className={filter === "succeeded" ? "is-active" : undefined} onClick={() => setFilter("succeeded")}>
                    {t("update.successCount", { count: succeeded.length })}
                  </button>
                )}
                {skippedEntries.length > 0 && (
                  <button type="button" className={filter === "skipped" ? "is-active" : undefined} onClick={() => setFilter("skipped")}>
                    {t("update.skippedCount", { count: skippedEntries.length })}
                  </button>
                )}
                {failed.length > 0 && (
                  <button type="button" className={filter === "failed" ? "is-active" : undefined} onClick={() => setFilter("failed")}>
                    {t("update.failedCount", { count: failed.length })}
                  </button>
                )}
              </div>
            )}
            <ul className="candidate-list">
              {filteredOutcomes.map((entry) => {
                const retryTarget = entry.status === "failed" ? items.find((item) => item.skill.id === entry.skillId) : undefined;
                const badgeLabel = entry.status === "succeeded" ? t("update.updated") : entry.status === "skipped" ? t("update.skipped") : t("update.failed");
                const badgeClass = entry.status === "succeeded" ? "badge" : entry.status === "skipped" ? "badge" : "update-badge is-error";
                const detailTo = entry.status === "failed"
                  ? `/skills/${encodeURIComponent(entry.skillId)}?tab=versions&githubUpdate=1`
                  : `/skills/${encodeURIComponent(entry.skillId)}?tab=versions`;
                return (
                  <li key={`${entry.status}-${entry.skillId}`} className="batch-update-item">
                    <div>
                      <strong>{entry.name}</strong>{" "}
                      <span className={badgeClass}>{badgeLabel}</span>
                      {entry.error && <small style={{ display: "block" }}>{entry.error}</small>}
                    </div>
                    <div className="dialog-actions" style={{ marginTop: 0 }}>
                      <Link className="text-button" to={detailTo} onClick={onClose}>
                        {entry.status === "failed" ? t("update.reason") : t("update.details")}
                      </Link>
                      {retryTarget && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={running}
                          onClick={() => void applyTargets([retryTarget], results)}
                        >
                          {t("common.retry")}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="dialog-actions">
              {retryItems.length > 0 && (
                <button
                  type="button"
                  className="secondary"
                  disabled={running}
                  onClick={() => void applyTargets(retryItems, results)}
                >
                  {runningCount ?? t("update.retryFailed", { count: retryItems.length })}
                </button>
              )}
              <button type="button" disabled={running} onClick={onClose}>{t("wm.actions.done")}</button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
