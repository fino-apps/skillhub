import { useEffect, useRef, useState } from "react";
import { importSkill, previewImport } from "@/generated/api-client";
import { duplicateChoices, itemStatus, reconcileGroups, statusCounts, type BatchGroup, type DiscoverySkill } from "./discovery-batch-state";
import { chooseDiscoveryCandidate, matchDiscoveryCandidates } from "./discovery-candidates";
import DiscoveryCompare from "./discovery-compare";
import { fetchAllSkills, libraryNavigation, message, type Candidate, type ImportResult } from "./library-api";
import { Loading } from "./loading";
import { Dialog } from "./skill-ui";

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

export function readDiscoveryBatch(): SavedBatch | null {
  try {
    const saved = JSON.parse(localStorage.getItem(batchStorageKey) ?? "null") as SavedBatch | null;
    return saved && Array.isArray(saved.skills) && Array.isArray(saved.groups) ? saved : null;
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

  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    try { localStorage.setItem(batchStorageKey, JSON.stringify({ skills, groups })); setStorageError(false); }
    catch { setStorageError(true); }
  }, [skills, groups]);

  useEffect(() => {
    if (!saved) return;
    const request = new AbortController();
    setReconcileState("checking");
    void fetchAllSkills(request.signal).then((existing) => reconcileGroups(groups, existing)).then((result) => {
      if (!request.signal.aborted) { setGroups(result); setReconcileState("ready"); }
    }, () => { if (!request.signal.aborted) setReconcileState("error"); });
    return () => request.abort();
  }, [saved, reconcileRetry]);

  function update(source: string, change: (group: Group) => Group) {
    setGroups((current) => current.map((group) => group.source === source ? change(group) : group));
  }

  async function scan(source?: string) {
    const request = new AbortController();
    controller.current = request;
    setBusy("扫描中");
    await forEachRepository(groups.filter((item) => (!source || item.source === source) && !item.commit && item.items.some((entry) => !entry.done)), request.signal, async (group) => {
      const started = performance.now();
      try {
        const result = await previewImport<{ resolvedCommitSha: string; skills?: Candidate[] }>({ source: { repositoryUrl: `https://github.com/${group.source}` }, scanNested: true }, { signal: request.signal });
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
          update(group.source, (current) => ({ ...current, scanMs: (current.scanMs ?? 0) + performance.now() - started, error: requestError(error) }));
        }
      }
    });
    controller.current = null;
    setBusy("");
  }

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
          const result = await importSkill<ImportResult>({ repositoryUrl: `https://github.com/${group.source}`, commitSha: group.commit, skillPaths: batch }, { signal: request.signal });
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
          libraryNavigation.revision += 1;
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
    controller.current = null;
    setBusy("");
  }

  const pendingScans = groups.filter((group) => !group.commit && group.items.some((item) => !item.done)).length;
  const duplicates = new Set(groups.filter(duplicateChoices).map((group) => group.source));
  const counts = statusCounts(groups);
  const actionable = groups.filter((group) => !duplicates.has(group.source)).flatMap((group) => group.items).filter((item) => !item.done && item.choice).length;
  const added = groups.reduce((sum, group) => sum + (group.added ?? 0), 0);
  const existing = groups.reduce((sum, group) => sum + (group.existing ?? 0), 0);
  const scanSeconds = groups.reduce((sum, group) => sum + (group.scanMs ?? 0), 0) / 1000;
  const importSeconds = groups.reduce((sum, group) => sum + (group.importMs ?? 0), 0) / 1000;

  return (
    <Dialog title="批量导入发现技能" onClose={onClose} disableClose={!!busy}>
      <div className="form-stack">
        <p className="hint" role="status">
          共 {skills.length} 项 · 已处理 {counts.done} · 可收录 {counts.ready} · 待扫描 {counts.scan_pending} · 扫描失败 {counts.scan_failed} · 收录失败 {counts.failed} · 重复目录 {counts.duplicate} · 未匹配 {counts.unmatched} · 多候选 {counts.ambiguous} · 其他待选择 {counts.needs_choice}
          {busy && <> · <Loading>{busy}…</Loading></>}
        </p>
        <p className="hint">
          本批操作累计：新增 {added}，已有 {existing}；扫描请求耗时 {scanSeconds.toFixed(1)} 秒，收录请求耗时 {importSeconds.toFixed(1)} 秒（并发请求耗时相加）。恢复核对结果不计入操作累计。
        </p>
        <p className="hint">
          按仓库扫描一次，相同版本且内容一致的候选自动选择；其余请核对目录。收录使用扫描时的 commit。关闭页面会停止任务；恢复后会核对技能库。
        </p>
        <p className="hint">
          未匹配表示当前 commit 中没有名称或目录完全一致的有效候选，可能是榜单名称过期、目录改名或清单无效；请核对后选择。已有技能保留原快照，如需更新请在技能详情中预览并创建新版本。
        </p>
        {reconcileState === "checking" && <p role="status"><Loading>正在核对已保存的批次与技能库…</Loading></p>}
        {reconcileState === "error" && (
          <p className="inline-alert" role="alert">
            无法核对技能库，已保留保存的进度。请检查连接后{" "}
            <button type="button" className="text-button" onClick={() => setReconcileRetry((value) => value + 1)}>重新核对</button>。
          </p>
        )}
        {storageError && <p className="inline-alert" role="alert">浏览器无法保存进度，关闭页面后无法恢复。</p>}
        <label>
          筛选结果
          <select value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)}>
            <option value="all">全部仓库</option>
            <option value="issues">需要处理</option>
            <option value="ready">可收录</option>
            <option value="done">已处理</option>
          </select>
        </label>
        <div className="workspace-import-list">
          {groups.filter((group) => filter === "all" || group.items.some((item) => {
            const status = itemStatus(group, item);
            return filter === "issues" ? !["done", "ready"].includes(status) : filter === "ready" ? status === "ready" : status === "done";
          })).map((group) => (
            <section className="workspace-import-item" key={group.source}>
              <div className="workspace-import-heading">
                <strong><a href={`https://github.com/${group.source}`} target="_blank" rel="noreferrer">{group.source}</a></strong>
                <span>{group.commit ? `已扫描 · ${group.items.length} 项 · 新增 ${group.added ?? 0} · 已有 ${group.existing ?? 0}` : "待扫描"}</span>
              </div>
              {group.commit && <p className="hint">Git Commit：<code className="git-commit">{group.commit}</code></p>}
              {group.error && (
                <p className="inline-alert" role="alert">
                  <span>{group.error}。请检查提示后重试。</span>
                  {!busy && reconcileState === "ready" && (
                    <button type="button" className="text-button" onClick={() => void (group.commit ? commit(group.source) : scan(group.source))}>重试此仓库</button>
                  )}
                </p>
              )}
              {duplicates.has(group.source) && <p className="inline-alert" role="alert">多个榜单技能选择了同一目录，请调整选择或跳过重复项；其他仓库仍可收录。</p>}
              {group.candidates?.filter((candidate) => candidate.problem).map((candidate) => (
                <p className="hint" key={candidate.path}>{candidate.path || "仓库根目录"} · {candidate.problem}</p>
              ))}
              {group.commit && group.items.filter((item) => {
                const status = itemStatus(group, item);
                return filter === "done" ? status === "done" : filter === "issues" ? !["done", "ready"].includes(status) : filter === "ready" ? status === "ready" : status !== "done";
              }).map((item) => {
                const matches = matchDiscoveryCandidates(group.candidates ?? [], item.skill.id.slice(group.source.length + 1));
                const search = (searches[item.skill.id] ?? "").trim().toLowerCase();
                if (item.done) return <p key={item.skill.id}>{item.skill.name} · 已处理</p>;
                return (
                  <div className="field-stack" key={item.skill.id}>
                    <label>
                      {item.skill.name}
                      {item.error && <span className="error-text" role="alert">{item.error}</span>}
                      {matches.length > 1 && !item.choice && <span className="hint">候选内容不同或无法比较，请核对完整路径和说明。</span>}
                      {!item.choice && (
                        <input
                          type="search"
                          placeholder="搜索候选名称或路径"
                          value={searches[item.skill.id] ?? ""}
                          onChange={(event) => setSearches((current) => ({ ...current, [item.skill.id]: event.target.value }))}
                        />
                      )}
                      <select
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
                        <option value="">{matches.length > 1 ? "多个匹配，请选择目录或跳过" : matches.length === 0 ? "未匹配，请选择目录或跳过" : "跳过此项"}</option>
                        {(group.candidates ?? [])
                          .map((candidate, index) => ({ candidate, index }))
                          .filter(({ candidate, index }) => String(index + 1) === item.choice || (search ? `${candidate.name} ${candidate.path ?? ""}`.toLowerCase().includes(search) : !matches.length || matches.includes(candidate)))
                          .map(({ candidate, index }) => (
                            <option value={String(index + 1)} key={`${candidate.path}:${index}`} disabled={!!candidate.problem}>
                              {candidate.name} · {candidate.path || "仓库根目录"}{candidate.description ? ` · ${candidate.description}` : ""}{candidate.problem ? "（需要处理）" : ""}
                            </option>
                          ))}
                      </select>
                    </label>
                    {matches.filter((candidate) => !candidate.problem).length > 1 && group.commit && (
                      <div>
                        <button
                          type="button"
                          className="text-button"
                          disabled={!!busy}
                          onClick={() => setComparison({ source: group.source, commit: group.commit!, candidates: matches.filter((candidate) => !candidate.problem) })}
                        >
                          比较候选目录
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              {group.commit && !group.candidates?.length && <p className="hint">仓库中没有找到可收录的 Skill。</p>}
            </section>
          ))}
        </div>
        <div className="dialog-actions">
          {busy ? (
            <button type="button" className="secondary" onClick={() => controller.current?.abort()}>停止</button>
          ) : (
            <>
              {pendingScans > 0 && (
                <button type="button" className="secondary" disabled={reconcileState !== "ready"} onClick={() => void scan()}>
                  扫描或重试 {pendingScans} 个仓库
                </button>
              )}
              <button type="button" disabled={!actionable || reconcileState !== "ready"} onClick={() => void commit()}>
                收录或重试已选择的 {actionable} 项
              </button>
            </>
          )}
        </div>
      </div>
      {comparison && <DiscoveryCompare {...comparison} onClose={() => setComparison(null)} />}
    </Dialog>
  );
}
