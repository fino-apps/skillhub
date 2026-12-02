import { useEffect, useRef, useState } from "react";
import { importSkill, previewImport } from "@/generated/api-client";
import { matchDiscoveryCandidates } from "./discovery-candidates";
import { libraryNavigation, message, type Candidate, type ImportResult } from "./library-api";
import { Dialog } from "./skill-ui";

export type DiscoverySkill = { id: string; name: string; source: string; installs: string | number };
export const isGitHubSource = (value: string) => /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(value);

type Item = { skill: DiscoverySkill; choice: string; done?: boolean; error?: string };
type Group = { source: string; items: Item[]; commit?: string; candidates?: Candidate[]; error?: string; summary?: string };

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

export default function DiscoveryBatch({ skills, onClose, onComplete }: { skills: DiscoverySkill[]; onClose: () => void; onComplete: () => void }) {
  const [groups, setGroups] = useState(() => makeGroups(skills));
  const [busy, setBusy] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  function update(source: string, change: (group: Group) => Group) {
    setGroups((current) => current.map((group) => group.source === source ? change(group) : group));
  }

  async function scan() {
    const request = new AbortController();
    controller.current = request;
    setBusy("扫描中");
    await forEachRepository(groups.filter((item) => !item.commit && item.items.some((entry) => !entry.done)), request.signal, async (group) => {
      try {
        const result = await previewImport<{ resolvedCommitSha: string; skills?: Candidate[] }>({ source: { repositoryUrl: `https://github.com/${group.source}` }, scanNested: true }, { signal: request.signal });
        if (request.signal.aborted) return;
        const candidates = result.skills ?? [];
        update(group.source, (current) => ({ ...current, error: undefined, commit: result.resolvedCommitSha, candidates, items: current.items.map((item) => {
          if (item.done) return item;
          const matches = matchDiscoveryCandidates(candidates, item.skill.id.slice(group.source.length + 1));
          return { ...item, error: undefined, choice: matches.length === 1 && !matches[0].problem ? String(candidates.indexOf(matches[0]) + 1) : "" };
        }) }));
      } catch (error) {
        if (!request.signal.aborted) update(group.source, (current) => ({ ...current, error: message(error) }));
      }
    });
    controller.current = null;
    setBusy("");
  }

  async function commit() {
    const request = new AbortController();
    controller.current = request;
    setBusy("收录中");
    await forEachRepository(groups, request.signal, async (group) => {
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
          update(group.source, (current) => ({ ...current, error: undefined, summary: `本批新增 ${result.addedCount ?? 0} 项，已有 ${result.existingCount ?? 0} 项`, items: current.items.map((item) => {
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

  return <Dialog title="批量导入发现技能" onClose={onClose} disableClose={!!busy}>
    <div className="workspace-import">
      <p className="skillhub-hint" role="status">共 {skills.length} 项 · 已处理 {done} 项 · 可收录 {ready} 项 · 待扫描仓库 {pendingScans} 个{duplicates.size > 0 && ` · 待解决重复目录 ${duplicates.size} 个仓库`}{busy && ` · ${busy}…`}</p>
      <p className="skillhub-hint">按仓库扫描一次；未匹配或存在多个候选时，请选择实际目录。收录使用扫描时的 commit。停止后，正在处理的请求可能已经完成，可重试核对。</p>
      <div className="workspace-import-list">{groups.map((group) => <section className="workspace-import-item" key={group.source}>
        <div className="workspace-import-heading"><strong>{group.source}</strong><span>{group.summary || (group.commit ? `已扫描 · ${group.items.length} 项` : "待扫描")}</span></div>
        {group.error && <p className="skillhub-alert" role="alert">{group.error}。可重试{group.commit ? "收录" : "扫描"}。</p>}
        {duplicates.has(group.source) && <p className="skillhub-alert" role="alert">多个榜单技能选择了同一目录，请调整选择或跳过重复项；其他仓库仍可收录。</p>}
        {group.candidates?.filter((candidate) => candidate.problem).map((candidate) => <p className="skillhub-hint" key={candidate.path}>{candidate.path || "仓库根目录"} · {candidate.problem}</p>)}
        {group.commit && group.items.filter((item) => !item.done).map((item) => {
          const matches = matchDiscoveryCandidates(group.candidates ?? [], item.skill.id.slice(group.source.length + 1));
          return <label key={item.skill.id}>{item.skill.name}{item.error && <span role="alert">{item.error}</span>}
            <select value={item.choice} disabled={!!busy} onChange={(event) => { const choice = event.target.value; update(group.source, (current) => ({ ...current, items: current.items.map((entry) => entry.skill.id === item.skill.id ? { ...entry, choice, error: undefined } : entry) })); }}>
              <option value="">{matches.length > 1 ? "多个匹配，请选择目录或跳过" : matches.length === 0 ? "未匹配，请选择目录或跳过" : "跳过此项"}</option>
              {(group.candidates ?? []).map((candidate, index) => <option value={String(index + 1)} key={`${candidate.path}:${index}`} disabled={!!candidate.problem}>{candidate.name} · {candidate.path || "仓库根目录"}{candidate.problem ? "（需要处理）" : ""}</option>)}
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
