import { useEffect, useRef, useState } from "react";
import { importSkill, previewImport } from "@/generated/api-client";
import { chooseDiscoveryCandidate, matchDiscoveryCandidates } from "./discovery-candidates";
import { fetchAllSkills, libraryNavigation, message, type Candidate, type ImportResult } from "./library-api";
import { Dialog } from "./skill-ui";

export type DiscoverySkill = { id: string; name: string; source: string; installs: string | number };
export const isGitHubSource = (value: string) => /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(value);

type Item = { skill: DiscoverySkill; choice: string; done?: boolean; error?: string };
type Group = { source: string; items: Item[]; commit?: string; candidates?: Candidate[]; error?: string; added?: number; existing?: number };
type SavedBatch = { skills: DiscoverySkill[]; groups: Group[] };
const batchStorageKey = "skillhub-discovery-batch-v1";

export function readDiscoveryBatch(): SavedBatch | null {
  try {
    const saved = JSON.parse(localStorage.getItem(batchStorageKey) ?? "null") as SavedBatch | null;
    return saved && Array.isArray(saved.skills) && Array.isArray(saved.groups) ? saved : null;
  } catch { return null; }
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

export default function DiscoveryBatch({ skills, saved, onClose, onComplete }: { skills: DiscoverySkill[]; saved?: SavedBatch | null; onClose: () => void; onComplete: () => void }) {
  const [groups, setGroups] = useState(() => saved?.groups ?? makeGroups(skills));
  const [busy, setBusy] = useState("");
  const [storageError, setStorageError] = useState(false);
  const [filter, setFilter] = useState<"all" | "issues" | "ready" | "done">("all");
  const [searches, setSearches] = useState<Record<string, string>>({});
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    try { localStorage.setItem(batchStorageKey, JSON.stringify({ skills, groups })); setStorageError(false); }
    catch { setStorageError(true); }
  }, [skills, groups]);
  useEffect(() => {
    if (!saved) return;
    const request = new AbortController();
    void fetchAllSkills(request.signal).then((existing) => {
      const keys = new Set(existing.filter((item) => item.repositoryUrl && item.defaultVersion?.commitSha).map((item) => `${item.repositoryUrl!.replace(/\.git\/?$/i, "").replace(/\/$/, "").toLowerCase()}\n${item.repositoryPath || "."}\n${item.defaultVersion!.commitSha}`));
      setGroups((current) => current.map((group) => ({ ...group, items: group.items.map((item) => {
        const path = group.candidates?.[Number(item.choice) - 1]?.path;
        return item.choice && keys.has(`https://github.com/${group.source.toLowerCase()}\n${path || "."}\n${group.commit}`) ? { ...item, done: true, error: undefined } : item;
      }) })));
    }, () => {});
    return () => request.abort();
  }, [saved]);

  function update(source: string, change: (group: Group) => Group) {
    setGroups((current) => current.map((group) => group.source === source ? change(group) : group));
  }

  async function scan(source?: string) {
    const request = new AbortController();
    controller.current = request;
    setBusy("扫描中");
    await forEachRepository(groups.filter((item) => (!source || item.source === source) && !item.commit && item.items.some((entry) => !entry.done)), request.signal, async (group) => {
      try {
        const result = await previewImport<{ resolvedCommitSha: string; skills?: Candidate[] }>({ source: { repositoryUrl: `https://github.com/${group.source}` }, scanNested: true }, { signal: request.signal });
        if (request.signal.aborted) return;
        const candidates = result.skills ?? [];
        update(group.source, (current) => ({ ...current, error: undefined, commit: result.resolvedCommitSha, candidates, items: current.items.map((item) => {
          if (item.done) return item;
          const match = chooseDiscoveryCandidate(candidates, item.skill.id.slice(group.source.length + 1));
          return { ...item, error: undefined, choice: match ? String(candidates.indexOf(match) + 1) : "" };
        }) }));
      } catch (error) {
        if (!request.signal.aborted) update(group.source, (current) => ({ ...current, error: message(error) }));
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
        try {
          const result = await importSkill<ImportResult>({ repositoryUrl: `https://github.com/${group.source}`, commitSha: group.commit, skillPaths: batch }, { signal: request.signal });
          if (request.signal.aborted) break;
          const failures = new Map((result.failures ?? []).map((failure) => [failure.path ?? "", failure.message]));
          update(group.source, (current) => ({ ...current, error: undefined, added: (current.added ?? 0) + (result.addedCount ?? 0), existing: (current.existing ?? 0) + (result.existingCount ?? 0), items: current.items.map((item) => {
            const path = candidates[Number(item.choice) - 1]?.path ?? "";
            if (item.done || !item.choice || !batch.includes(path)) return item;
            return failures.has(path) ? { ...item, error: failures.get(path) } : { ...item, done: true, error: undefined };
          }) }));
          libraryNavigation.revision += 1;
          onComplete();
        } catch (error) {
          if (!request.signal.aborted) update(group.source, (current) => ({ ...current, error: message(error), items: current.items.map((item) => {
            const path = candidates[Number(item.choice) - 1]?.path ?? "";
            return !item.done && item.choice && batch.includes(path) ? { ...item, error: message(error) } : item;
          }) }));
        }
      }
    });
    controller.current = null;
    setBusy("");
  }

  const pendingScans = groups.filter((group) => !group.commit && group.items.some((item) => !item.done)).length;
  const done = groups.flatMap((group) => group.items).filter((item) => item.done).length;
  const duplicates = new Set(groups.filter((group) => {
    const choices = group.items.filter((item) => item.choice).map((item) => group.candidates?.[Number(item.choice) - 1]?.path ?? "");
    return group.items.some((item) => !item.done && item.choice) && new Set(choices).size !== choices.length;
  }).map((group) => group.source));
  const ready = groups.filter((group) => !duplicates.has(group.source)).flatMap((group) => group.items).filter((item) => !item.done && item.choice).length;
  const added = groups.reduce((sum, group) => sum + (group.added ?? 0), 0);
  const existing = groups.reduce((sum, group) => sum + (group.existing ?? 0), 0);
  const pending = groups.flatMap((group) => group.items.filter((item) => group.commit && !item.done && !item.choice));
  const unmatched = pending.filter((item) => matchDiscoveryCandidates(groups.find((group) => group.source === item.skill.source)?.candidates ?? [], item.skill.id.slice(item.skill.source.length + 1)).length === 0).length;
  const ambiguous = pending.filter((item) => matchDiscoveryCandidates(groups.find((group) => group.source === item.skill.source)?.candidates ?? [], item.skill.id.slice(item.skill.source.length + 1)).length > 1).length;

  return <Dialog title="批量导入发现技能" onClose={onClose} disableClose={!!busy}>
    <div className="workspace-import">
      <p className="skillhub-hint" role="status">共 {skills.length} 项 · 已处理 {done} 项（本次新增 {added}、已有 {existing}）· 可收录 {ready} 项 · 未匹配 {unmatched} 项 · 多候选 {ambiguous} 项 · 其他待选择 {pending.length - unmatched - ambiguous} 项 · 收录失败 {groups.flatMap((group) => group.items).filter((item) => item.error).length} 项 · 待扫描 {pendingScans} 个仓库 · 仓库错误 {groups.filter((group) => group.error).length} 个{duplicates.size > 0 && ` · 重复目录 ${duplicates.size} 个仓库`}{busy && ` · ${busy}…`}</p>
      <p className="skillhub-hint">按仓库扫描一次，相同版本且内容一致的候选自动选择；其余请核对目录。收录使用扫描时的 commit。关闭页面会停止任务；恢复后会核对技能库。</p>
      {storageError && <p className="skillhub-alert" role="alert">浏览器无法保存进度，关闭页面后无法恢复。</p>}
      <label>筛选结果 <select value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)}><option value="all">全部仓库</option><option value="issues">需要处理</option><option value="ready">可收录</option><option value="done">已处理</option></select></label>
      <div className="workspace-import-list">{groups.filter((group) => filter === "all" || (filter === "issues" && (!!group.error || duplicates.has(group.source) || group.items.some((item) => !item.done && (!item.choice || !!item.error)))) || (filter === "ready" && group.items.some((item) => !item.done && !!item.choice)) || (filter === "done" && group.items.some((item) => item.done))).map((group) => <section className="workspace-import-item" key={group.source}>
        <div className="workspace-import-heading"><strong>{group.source}</strong><span>{group.commit ? `已扫描 · ${group.items.length} 项 · 新增 ${group.added ?? 0} · 已有 ${group.existing ?? 0}` : "待扫描"}</span></div>
        {group.error && <p className="skillhub-alert" role="alert">{group.error}。请检查提示后重试。 {!busy && <button type="button" className="skillhub-text-button" onClick={() => void (group.commit ? commit(group.source) : scan(group.source))}>重试此仓库</button>}</p>}
        {duplicates.has(group.source) && <p className="skillhub-alert" role="alert">多个榜单技能选择了同一目录，请调整选择或跳过重复项；其他仓库仍可收录。</p>}
        {group.candidates?.filter((candidate) => candidate.problem).map((candidate) => <p className="skillhub-hint" key={candidate.path}>{candidate.path || "仓库根目录"} · {candidate.problem}</p>)}
        {group.commit && group.items.filter((item) => filter === "done" ? item.done : !item.done && (filter !== "issues" || !item.choice || !!item.error || duplicates.has(group.source)) && (filter !== "ready" || !!item.choice)).map((item) => {
          const matches = matchDiscoveryCandidates(group.candidates ?? [], item.skill.id.slice(group.source.length + 1));
          const search = (searches[item.skill.id] ?? "").trim().toLowerCase();
          if (item.done) return <p key={item.skill.id}>{item.skill.name} · 已处理</p>;
          return <label key={item.skill.id}>{item.skill.name}{item.error && <span role="alert">{item.error}</span>}
            {matches.length > 1 && !item.choice && <span className="skillhub-hint">候选内容不同或无法比较，请核对完整路径和说明。</span>}
            {!item.choice && <input type="search" placeholder="搜索候选名称或路径" value={searches[item.skill.id] ?? ""} onChange={(event) => setSearches((current) => ({ ...current, [item.skill.id]: event.target.value }))} />}
            <select value={item.choice} disabled={!!busy} onChange={(event) => { const choice = event.target.value; update(group.source, (current) => ({ ...current, items: current.items.map((entry) => entry.skill.id === item.skill.id ? { ...entry, choice, error: undefined } : entry) })); }}>
              <option value="">{matches.length > 1 ? "多个匹配，请选择目录或跳过" : matches.length === 0 ? "未匹配，请选择目录或跳过" : "跳过此项"}</option>
              {(group.candidates ?? []).map((candidate, index) => ({ candidate, index })).filter(({ candidate, index }) => String(index + 1) === item.choice || (search ? `${candidate.name} ${candidate.path ?? ""}`.toLowerCase().includes(search) : !matches.length || matches.includes(candidate))).map(({ candidate, index }) => <option value={String(index + 1)} key={`${candidate.path}:${index}`} disabled={!!candidate.problem}>{candidate.name} · {candidate.path || "仓库根目录"}{candidate.description ? ` · ${candidate.description}` : ""}{candidate.problem ? "（需要处理）" : ""}</option>)}
            </select>
          </label>;
        })}
        {group.commit && !group.candidates?.length && <p className="skillhub-hint">仓库中没有找到可收录的 Skill。</p>}
      </section>)}</div>
      <div className="workspace-import-actions">
        {busy ? <button type="button" className="secondary" onClick={() => controller.current?.abort()}>停止</button> : <>
          <button type="button" className="secondary" onClick={onClose}>关闭</button>
          {pendingScans > 0 && <button type="button" className="secondary" onClick={() => void scan()}>扫描或重试 {pendingScans} 个仓库</button>}
          <button type="button" disabled={!ready} onClick={() => void commit()}>收录已选择的 {ready} 项</button>
        </>}
      </div>
    </div>
  </Dialog>;
}
