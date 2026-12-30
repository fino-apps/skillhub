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
  if (error instanceof Error && error.name === "TimeoutError") return "请求超时，请检查网络后重试";
  if (error instanceof TypeError && /fetch|network/i.test(error.message)) return "无法连接服务，请检查网络或后端状态后重试";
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
      title: "放弃当前批次",
      message: "将清除浏览器中保存的批量导入进度，已收录进技能库的技能不受影响。",
      confirmLabel: "放弃进度",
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
    counts.scan_pending > 0 ? `待扫描 ${counts.scan_pending}` : "",
    counts.scan_failed > 0 ? `扫描失败 ${counts.scan_failed}` : "",
    counts.failed > 0 ? `收录失败 ${counts.failed}` : "",
    counts.duplicate > 0 ? `重复目录 ${counts.duplicate}` : "",
    counts.unmatched > 0 ? `未匹配 ${counts.unmatched}` : "",
    counts.ambiguous > 0 ? `多候选 ${counts.ambiguous}` : "",
    counts.needs_choice > 0 ? `待选择 ${counts.needs_choice}` : "",
  ].filter(Boolean);

  const filterItems = [
    { value: "all" as const, label: `全部 (${skills.length})` },
    { value: "issues" as const, label: `待处理 (${issueCount})` },
    { value: "ready" as const, label: `可收录 (${counts.ready})` },
    { value: "done" as const, label: `已完成 (${counts.done})` },
  ];

  const visibleGroups = groups.filter((group) => filter === "all" || group.items.some((item) => {
    const status = itemStatus(group, item, duplicates.has(group.source));
    return filter === "issues" ? !["done", "ready"].includes(status) : filter === "ready" ? status === "ready" : status === "done";
  }));

  return (
    <Dialog title="批量导入发现技能" onClose={onClose} disableClose={!!busy}>
      <div className="form-stack">
        <div className="discover-batch-summary" role="status">
          <div className="discover-batch-stats">
            <span>共 <strong>{skills.length}</strong> 项</span>
            <span>可收录 <strong>{counts.ready}</strong></span>
            <span>待处理 <strong>{issueCount}</strong></span>
            <span>已完成 <strong>{counts.done}</strong></span>
            {busy && <Loading>{busy}…</Loading>}
          </div>
          {issueBreakdown.length > 0 && (
            <p className="hint">{issueBreakdown.join(" · ")}</p>
          )}
        </div>

        <details className="discover-batch-details">
          <summary>批量说明与统计</summary>
          <div className="discover-batch-details-body">
            <p className="hint">
              本批累计：新增 {added}，已有 {existing}；扫描耗时 {scanSeconds.toFixed(1)}s，收录耗时 {importSeconds.toFixed(1)}s（并发累加，不含恢复核对）。
            </p>
            <p className="hint">
              按仓库扫描一次，版本与内容一致的候选自动选中；未匹配或存在多候选时请核对目录。已有技能保留原快照，如需更新请在技能详情中创建新版本。
            </p>
          </div>
        </details>

        {reconcileState === "checking" && <p role="status"><Loading>正在核对已保存的批次与技能库…</Loading></p>}
        {reconcileState === "error" && (
          <p className="inline-alert" role="alert">
            无法核对技能库，已保留保存的进度。请检查连接后{" "}
            <button type="button" className="text-button" onClick={() => setReconcileRetry((value) => value + 1)}>重新核对</button>。
          </p>
        )}
        {storageError && <p className="inline-alert" role="alert">浏览器无法保存进度，关闭页面后无法恢复。</p>}

        <SegmentedControl label="筛选批量条目" items={filterItems} value={filter} onChange={setFilter} />

        <div className="discover-batch-list">
          {visibleGroups.length === 0 && (
            <p className="hint discover-batch-empty">当前筛选下没有条目。</p>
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
                      ? `已扫描 · ${group.items.length} 项${(group.added ?? 0) + (group.existing ?? 0) > 0 ? ` · 新增 ${group.added ?? 0} · 已有 ${group.existing ?? 0}` : ""}`
                      : group.error ? "扫描失败" : "待扫描"}
                  </span>
                </div>
                {group.commit && <p className="hint">Commit <code className="git-commit">{group.commit.slice(0, 12)}</code></p>}
                {group.error && (
                  <p className="inline-alert" role="alert">
                    <span>{group.error}</span>
                    {!busy && reconcileState === "ready" && (
                      <button type="button" className="text-button" onClick={() => void (group.commit ? commit(group.source) : scan(group.source))}>
                        重试此仓库
                      </button>
                    )}
                  </p>
                )}
                {duplicates.has(group.source) && (
                  <p className="inline-alert" role="alert">多个榜单技能选择了同一目录，请调整选择或跳过重复项；其他仓库仍可收录。</p>
                )}
                {group.candidates?.filter((candidate) => candidate.problem).map((candidate) => (
                  <p className="hint" key={candidate.path}>{candidate.path || "仓库根目录"} · {candidate.problem}</p>
                ))}
                {group.commit && groupItems.map((item) => {
                  if (item.done) {
                    return (
                      <div className="discover-batch-done" key={item.skill.id}>
                        <span>{item.skill.name}</span>
                        <span className="badge is-ok">已收录</span>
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
                            比较候选目录
                          </button>
                        )}
                      </div>
                      {item.error && <p className="error-text" role="alert">{item.error}</p>}
                      {matches.length > 1 && !item.choice && (
                        <p className="hint">发现多个候选目录，请核对路径或点击上方“比较候选目录”。</p>
                      )}
                      {!item.choice && (group.candidates?.length ?? 0) > 4 && (
                        <input
                          type="search"
                          aria-label={`筛选 ${item.skill.name} 的候选目录`}
                          placeholder="搜索候选名称或路径…"
                          value={searches[item.skill.id] ?? ""}
                          onChange={(event) => setSearches((current) => ({ ...current, [item.skill.id]: event.target.value }))}
                        />
                      )}
                      <select
                        aria-label={`为 ${item.skill.name} 选择候选目录`}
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
                          {matches.length > 1 ? "多个匹配，请选择目录或跳过" : matches.length === 0 ? "未匹配，请选择目录或跳过" : "跳过此项"}
                        </option>
                        {(group.candidates ?? [])
                          .map((candidate, index) => ({ candidate, index }))
                          .filter(({ candidate, index }) => String(index + 1) === item.choice || (search ? `${candidate.name} ${candidate.path ?? ""}`.toLowerCase().includes(search) : !matches.length || matches.includes(candidate)))
                          .map(({ candidate, index }) => (
                            <option value={String(index + 1)} key={`${candidate.path}:${index}`} disabled={!!candidate.problem}>
                              {candidate.name} · {candidate.path || "仓库根目录"}{candidate.problem ? "（需要处理）" : ""}
                            </option>
                          ))}
                      </select>
                      {selectedCandidate?.description && (
                        <p className="hint">{selectedCandidate.description}</p>
                      )}
                    </div>
                  );
                })}
                {group.commit && !group.candidates?.length && <p className="hint">仓库中没有找到可收录的 Skill。</p>}
              </section>
            );
          })}
        </div>

        <div className="dialog-actions discover-batch-actions">
          {busy ? (
            <button type="button" className="secondary" onClick={() => controller.current?.abort()}>停止</button>
          ) : (
            <>
              {!allDone && (
                <button type="button" className="text-button danger-text discover-batch-discard" onClick={() => void discardBatch()}>
                  放弃进度
                </button>
              )}
              {pendingScans > 0 && (
                <button type="button" className="secondary" disabled={reconcileState !== "ready"} onClick={() => void scan()}>
                  扫描或重试 {pendingScans} 个仓库
                </button>
              )}
              {allDone ? (
                <button type="button" onClick={onClose}>{t("wm.actions.done")}</button>
              ) : (
                <button type="button" disabled={!actionable || reconcileState !== "ready"} onClick={() => void commit()}>
                  收录已选择的 {actionable} 项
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
