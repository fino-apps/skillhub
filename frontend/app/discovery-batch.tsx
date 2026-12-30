import { t } from "@/i18n";
import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { importSkill, previewImport } from "@/generated/api-client";
import {
  duplicateChoices,
  isBatchComplete,
  itemStatus,
  reconcileGroups,
  statusCounts,
  type BatchGroup,
  type DiscoverySkill,
} from "./discovery-batch-state";
import { chooseDiscoveryCandidate, matchDiscoveryCandidates } from "./discovery-candidates";
import DiscoveryCompare from "./discovery-compare";
import { fetchAllSkills, invalidateLibraryCache, message, type Candidate, type ImportResult } from "./library-api";
import { Loading } from "./loading";
import { Dialog, SegmentedControl, useConfirm } from "./skill-ui";

export type { DiscoverySkill } from "./discovery-batch-state";
export const isGitHubSource = (value: string) => /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(value);

type Group = BatchGroup;
type SavedBatch = { skills: DiscoverySkill[]; groups: Group[] };
const batchStorageKey = "skillhub-discovery-batch-v1";

function requestError(error: unknown): string {
  if (error instanceof Error && error.name === "TimeoutError") return t("intake.request.timed.out.check.your.network");
  if (error instanceof TypeError && /fetch|network/i.test(error.message)) return t("intake.unable.to.connect.check.the.network");
  return message(error);
}

export function clearDiscoveryBatch() {
  try {
    localStorage.removeItem(batchStorageKey);
  } catch {
    // ignore storage errors
  }
}

export function readDiscoveryBatch(): SavedBatch | null {
  try {
    const saved = JSON.parse(localStorage.getItem(batchStorageKey) ?? "null") as SavedBatch | null;
    if (!saved || !Array.isArray(saved.skills) || !Array.isArray(saved.groups)) return null;
    if (isBatchComplete(saved.groups)) {
      clearDiscoveryBatch();
      return null;
    }
    return saved;
  } catch {
    return null;
  }
}

function makeGroups(skills: DiscoverySkill[]): Group[] {
  const groups = new Map<string, Group>();
  for (const skill of skills) {
    if (!groups.has(skill.source)) groups.set(skill.source, { source: skill.source, items: [] });
    groups.get(skill.source)!.items.push({ skill, choice: "" });
  }
  return [...groups.values()];
}

async function forEachRepository(groups: Group[], signal: AbortSignal, work: (group: Group) => Promise<void>) {
  let next = 0;
  async function worker() {
    while (!signal.aborted && next < groups.length) {
      await work(groups[next++]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, groups.length) }, () => worker()));
}

export default function DiscoveryBatch({
  skills,
  saved,
  onClose,
  onComplete,
}: {
  skills: DiscoverySkill[];
  saved?: SavedBatch | null;
  onClose: () => void;
  onComplete: () => void;
}) {
  const [groups, setGroups] = useState(() => saved?.groups ?? makeGroups(skills));
  const [busy, setBusy] = useState("");
  const [storageError, setStorageError] = useState(false);
  const [filter, setFilter] = useState<"all" | "issues" | "ready" | "done">("all");
  const [searches, setSearches] = useState<Record<string, string>>({});
  const [reconcileState, setReconcileState] = useState<"checking" | "ready" | "error">(saved ? "checking" : "ready");
  const [reconcileRetry, setReconcileRetry] = useState(0);
  const [comparison, setComparison] = useState<{ source: string; commit: string; candidates: Candidate[] } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const discardedRef = useRef(false);
  const autoScannedRef = useRef(false);
  const { confirm, dialog: confirmDialog } = useConfirm();

  useEffect(() => () => controller.current?.abort(), []);

  useEffect(() => {
    if (discardedRef.current) return;
    if (isBatchComplete(groups)) {
      clearDiscoveryBatch();
      setStorageError(false);
      return;
    }
    try {
      localStorage.setItem(batchStorageKey, JSON.stringify({ skills, groups }));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [skills, groups]);

  useEffect(() => {
    if (!saved) return;
    const request = new AbortController();
    setReconcileState("checking");
    void fetchAllSkills(request.signal).then((existing) => reconcileGroups(groups, existing)).then((result) => {
      if (!request.signal.aborted) {
        setGroups(result);
        setReconcileState("ready");
      }
    }, () => {
      if (!request.signal.aborted) setReconcileState("error");
    });
    return () => request.abort();
  }, [saved, reconcileRetry]);

  function update(source: string, change: (group: Group) => Group) {
    setGroups((current) => current.map((group) => group.source === source ? change(group) : group));
  }

  async function scan(source?: string, targetGroups = groups) {
    const targets = targetGroups.filter((item) => (!source || item.source === source) && !item.commit && item.items.some((entry) => !entry.done));
    if (!targets.length) return;
    const request = new AbortController();
    controller.current = request;
    setBusy("扫描中");
    await forEachRepository(targets, request.signal, async (group) => {
      const started = performance.now();
      try {
        const result = await previewImport<{ resolvedCommitSha: string; skills?: Candidate[] }>(
          { source: { repositoryUrl: `https://github.com/${group.source}` }, scanNested: true },
          { signal: request.signal },
        );
        if (request.signal.aborted) return;
        const candidates = result.skills ?? [];
        update(group.source, (current) => ({
          ...current,
          scanMs: (current.scanMs ?? 0) + performance.now() - started,
          error: undefined,
          commit: result.resolvedCommitSha,
          candidates,
          items: current.items.map((item) => {
            if (item.done) return item;
            const match = chooseDiscoveryCandidate(candidates, item.skill.id.slice(group.source.length + 1));
            return { ...item, error: undefined, choice: match ? String(candidates.indexOf(match) + 1) : "" };
          }),
        }));
      } catch (error) {
        if (!request.signal.aborted) {
          update(group.source, (current) => ({
            ...current,
            scanMs: (current.scanMs ?? 0) + performance.now() - started,
            error: requestError(error),
          }));
        }
      }
    });
    if (controller.current === request) controller.current = null;
    setBusy("");
  }

  useEffect(() => {
    if (saved || autoScannedRef.current) return;
    autoScannedRef.current = true;
    void scan(undefined, groups);
  }, []);

  async function commit(source?: string) {
    const request = new AbortController();
    controller.current = request;
    setBusy("收录中");
    await forEachRepository(groups.filter((group) => !source || group.source === source), request.signal, async (group) => {
      if (duplicates.has(group.source)) return;
      const candidates = group.candidates ?? [];
      const selected = group.items.filter((item) => !item.done && item.choice);
      if (!group.commit || !selected.length) return;
      const paths = [...new Set(selected.map((item) => candidates[Number(item.choice) - 1]?.path ?? ""))];
      for (let offset = 0; offset < paths.length; offset += 100) {
        if (request.signal.aborted) break;
        const batch = paths.slice(offset, offset + 100);
        const started = performance.now();
        try {
          const result = await importSkill<ImportResult>(
            { repositoryUrl: `https://github.com/${group.source}`, commitSha: group.commit, skillPaths: batch },
            { signal: request.signal },
          );
          if (request.signal.aborted) break;
          const failures = new Map((result.failures ?? []).map((failure) => [failure.path ?? "", failure.message]));
          update(group.source, (current) => ({
            ...current,
            importMs: (current.importMs ?? 0) + performance.now() - started,
            error: undefined,
            added: (current.added ?? 0) + (result.addedCount ?? 0),
            existing: (current.existing ?? 0) + (result.existingCount ?? 0),
            items: current.items.map((item) => {
              const path = candidates[Number(item.choice) - 1]?.path ?? "";
              if (item.done || !item.choice || !batch.includes(path)) return item;
              return failures.has(path) ? { ...item, error: failures.get(path) } : { ...item, done: true, error: undefined };
            }),
          }));
          invalidateLibraryCache();
          onComplete();
        } catch (error) {
          if (!request.signal.aborted) {
            update(group.source, (current) => ({
              ...current,
              importMs: (current.importMs ?? 0) + performance.now() - started,
              error: requestError(error),
              items: current.items.map((item) => {
                const path = candidates[Number(item.choice) - 1]?.path ?? "";
                return !item.done && item.choice && batch.includes(path) ? { ...item, error: requestError(error) } : item;
              }),
            }));
          }
        }
      }
    });
    if (controller.current === request) controller.current = null;
    setBusy("");
  }

  async function discardBatch() {
    const accepted = await confirm({
      title: t("intake.discard.current.batch"),
      message: t("intake.this.clears.saved.batch.progress.in"),
      confirmLabel: t("intake.discard.progress"),
      danger: true,
    });
    if (!accepted) return;
    discardedRef.current = true;
    clearDiscoveryBatch();
    onClose();
  }

  const pendingScans = groups.filter((group) => !group.commit && group.items.some((item) => !item.done)).length;
  const duplicates = new Set(groups.filter(duplicateChoices).map((group) => group.source));
  const counts = statusCounts(groups);
  const issueCount = counts.scan_pending + counts.scan_failed + counts.failed + counts.duplicate + counts.unmatched + counts.ambiguous + counts.needs_choice;
  const actionable = groups
    .filter((group) => !duplicates.has(group.source))
    .flatMap((group) => group.items)
    .filter((item) => !item.done && item.choice).length;
  const allDone = isBatchComplete(groups);
  const added = groups.reduce((sum, group) => sum + (group.added ?? 0), 0);
  const existing = groups.reduce((sum, group) => sum + (group.existing ?? 0), 0);
  const scanSeconds = groups.reduce((sum, group) => sum + (group.scanMs ?? 0), 0) / 1000;
  const importSeconds = groups.reduce((sum, group) => sum + (group.importMs ?? 0), 0) / 1000;

  const issueBreakdown = [
    counts.scan_pending > 0 ? t("batch.scanPending", { count: counts.scan_pending }) : "",
    counts.scan_failed > 0 ? t("batch.scanFailed", { count: counts.scan_failed }) : "",
    counts.failed > 0 ? t("batch.importFailed", { count: counts.failed }) : "",
    counts.duplicate > 0 ? t("batch.duplicates", { count: counts.duplicate }) : "",
    counts.unmatched > 0 ? t("batch.unmatched", { count: counts.unmatched }) : "",
    counts.ambiguous > 0 ? t("batch.ambiguous", { count: counts.ambiguous }) : "",
    counts.needs_choice > 0 ? t("batch.needsChoice", { count: counts.needs_choice }) : "",
  ].filter(Boolean);

  const filterItems = [
    { value: "all" as const, label: t("batch.all", { count: skills.length }) },
    { value: "issues" as const, label: t("batch.issues", { count: issueCount }) },
    { value: "ready" as const, label: t("batch.ready", { count: counts.ready }) },
    { value: "done" as const, label: t("batch.done", { count: counts.done }) },
  ];

  const visibleGroups = groups.filter((group) => filter === "all" || group.items.some((item) => {
    const status = itemStatus(group, item, duplicates.has(group.source));
    return filter === "issues" ? !["done", "ready"].includes(status) : filter === "ready" ? status === "ready" : status === "done";
  }));

  return (
    <Dialog title={t("intake.batch.import.discovered.skills")} onClose={onClose} disableClose={!!busy}>
      <div className="form-stack">
        <div className="discover-batch-summary" role="status">
          <div className="discover-batch-stats">
            <span>{t("batch.total", { count: skills.length })}</span>
            <span>{t("batch.readyCount", { count: counts.ready })}</span>
            <span>{t("batch.issueCount", { count: issueCount })}</span>
            <span>{t("batch.doneCount", { count: counts.done })}</span>
            {busy && <Loading>{t(busy === "扫描中" ? "batch.scanning" : "batch.importing")}</Loading>}
          </div>
          {issueBreakdown.length > 0 && (
            <p className="hint">{issueBreakdown.join(" · ")}</p>
          )}
        </div>

        <details className="discover-batch-details">
          <summary>{t("intake.batch.information.and.statistics")}</summary>
          <div className="discover-batch-details-body">
            <p className="hint">
              {t("batch.summary", { added, existing, scan: scanSeconds.toFixed(1), imported: importSeconds.toFixed(1) })}
            </p>
            <p className="hint">
              {t("intake.each.repository.is.scanned.once.matching")}
            </p>
          </div>
        </details>

        {reconcileState === "checking" && <p role="status"><Loading>{t("intake.checking.saved.batch.against.the.library")}</Loading></p>}
        {reconcileState === "error" && (
          <p className="inline-alert" role="alert">
            {t("batch.reconcileError")}
            <button type="button" className="text-button" onClick={() => setReconcileRetry((value) => value + 1)}>{t("intake.check.again")}</button>。
          </p>
        )}
        {storageError && <p className="inline-alert" role="alert">{t("intake.the.browser.cannot.save.progress.it")}</p>}

        <SegmentedControl label={t("intake.filter.batch.items")} items={filterItems} value={filter} onChange={setFilter} />

        <div className="discover-batch-list">
          {visibleGroups.length === 0 && (
            <p className="hint discover-batch-empty">{t("intake.no.items.match.this.filter")}</p>
          )}
          {visibleGroups.map((group) => {
            const groupItems = group.items.filter((item) => {
              const status = itemStatus(group, item, duplicates.has(group.source));
              if (filter === "all") return true;
              if (filter === "done") return status === "done";
              if (filter === "ready") return status === "ready";
              return !["done", "ready"].includes(status);
            });
            return (
              <section className="discover-batch-group" key={group.source}>
                <div className="discover-batch-heading">
                  <strong>
                    <a className="source-external-link" href={`https://github.com/${group.source}`} target="_blank" rel="noreferrer">
                      <span className="source-external-text">{group.source}</span>
                      <ExternalLink className="inline-icon" size={13} strokeWidth={1.7} aria-hidden="true" />
                    </a>
                  </strong>
                  <span>
                    {group.commit
                      ? t("batch.scanned", { count: group.items.length, outcome: (group.added ?? 0) + (group.existing ?? 0) > 0 ? t("batch.outcome", { added: group.added ?? 0, existing: group.existing ?? 0 }) : "" })
                      : group.error ? t("intake.scan.failed") : t("intake.pending.scan")}
                  </span>
                </div>
                {group.commit && <p className="hint">Commit <code className="git-commit">{group.commit.slice(0, 12)}</code></p>}
                {group.error && (
                  <p className="inline-alert" role="alert">
                    <span>{group.error}</span>
                    {!busy && reconcileState === "ready" && (
                      <button type="button" className="text-button" onClick={() => void (group.commit ? commit(group.source) : scan(group.source))}>
                        {t("intake.retry.this.repository")}
                      </button>
                    )}
                  </p>
                )}
                {duplicates.has(group.source) && (
                  <p className="inline-alert" role="alert">{t("intake.multiple.ranked.skills.select.the.same")}</p>
                )}
                {group.candidates?.filter((candidate) => candidate.problem).map((candidate) => (
                  <p className="hint" key={candidate.path}>{candidate.path || t("intake.repository.root")} · {candidate.problem}</p>
                ))}
                {group.commit && groupItems.map((item) => {
                  if (item.done) {
                    return (
                      <div className="discover-batch-done" key={item.skill.id}>
                        <span>{item.skill.name}</span>
                        <span className="badge is-ok">{t("intake.saved")}</span>
                      </div>
                    );
                  }
                  const matches = matchDiscoveryCandidates(group.candidates ?? [], item.skill.id.slice(group.source.length + 1));
                  const validMatches = matches.filter((candidate) => !candidate.problem);
                  const search = (searches[item.skill.id] ?? "").trim().toLowerCase();
                  const selectedCandidate = item.choice ? group.candidates?.[Number(item.choice) - 1] : undefined;
                  return (
                    <div className="discover-batch-item" key={item.skill.id}>
                      <div className="discover-batch-item-header">
                        <span className="discover-batch-item-name">{item.skill.name}</span>
                        {validMatches.length > 1 && group.commit && (
                          <button
                            type="button"
                            className="text-button"
                            disabled={!!busy}
                            onClick={() => setComparison({ source: group.source, commit: group.commit!, candidates: validMatches })}
                          >
                            {t("intake.compare.candidate.directories")}
                          </button>
                        )}
                      </div>
                      {item.error && <p className="error-text" role="alert">{item.error}</p>}
                      {matches.length > 1 && !item.choice && (
                        <p className="hint">{t("intake.multiple.candidate.directories.found.review.the")}</p>
                      )}
                      {!item.choice && (group.candidates?.length ?? 0) > 4 && (
                        <input
                          type="search"
                          aria-label={t("batch.filterCandidates", { name: item.skill.name })}
                          placeholder={t("intake.search.candidate.names.or.paths")}
                          value={searches[item.skill.id] ?? ""}
                          onChange={(event) => setSearches((current) => ({ ...current, [item.skill.id]: event.target.value }))}
                        />
                      )}
                      <select
                        aria-label={t("batch.selectCandidate", { name: item.skill.name })}
                        value={item.choice}
                        disabled={!!busy || reconcileState !== "ready"}
                        onChange={(event) => {
                          const choice = event.target.value;
                          update(group.source, (current) => ({
                            ...current,
                            items: current.items.map((entry) => entry.skill.id === item.skill.id ? { ...entry, choice, error: undefined } : entry),
                          }));
                        }}
                      >
                        <option value="">
                          {matches.length > 1 ? t("intake.multiple.matches.select.a.directory.or") : matches.length === 0 ? t("intake.no.match.select.a.directory.or") : t("intake.skip.this.item")}
                        </option>
                        {(group.candidates ?? [])
                          .map((candidate, index) => ({ candidate, index }))
                          .filter(({ candidate, index }) => String(index + 1) === item.choice || (search ? `${candidate.name} ${candidate.path ?? ""}`.toLowerCase().includes(search) : !matches.length || matches.includes(candidate)))
                          .map(({ candidate, index }) => (
                            <option value={String(index + 1)} key={`${candidate.path}:${index}`} disabled={!!candidate.problem}>
                              {candidate.name} · {candidate.path || t("intake.repository.root")}{candidate.problem ? t("intake.needs.attention") : ""}
                            </option>
                          ))}
                      </select>
                      {selectedCandidate?.description && (
                        <p className="hint">{selectedCandidate.description}</p>
                      )}
                    </div>
                  );
                })}
                {group.commit && !group.candidates?.length && <p className="hint">{t("intake.no.importable.skills.found.in.the")}</p>}
              </section>
            );
          })}
        </div>

        <div className="dialog-actions discover-batch-actions">
          {busy ? (
            <button type="button" className="secondary" onClick={() => controller.current?.abort()}>{t("intake.stop")}</button>
          ) : (
            <>
              {!allDone && (
                <button type="button" className="text-button danger-text discover-batch-discard" onClick={() => void discardBatch()}>
                  {t("intake.discard.progress")}
                </button>
              )}
              {pendingScans > 0 && (
                <button type="button" className="secondary" disabled={reconcileState !== "ready"} onClick={() => void scan()}>
                  {t("batch.scanRepos", { count: pendingScans })}
                </button>
              )}
              {allDone ? (
                <button type="button" onClick={onClose}>{t("wm.actions.done")}</button>
              ) : (
                <button type="button" disabled={!actionable || reconcileState !== "ready"} onClick={() => void commit()}>
                  {t("batch.importSelected", { count: actionable })}
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {comparison && <DiscoveryCompare {...comparison} onClose={() => setComparison(null)} />}
      {confirmDialog}
    </Dialog>
  );
}
