import { Loading } from "./loading";
import { Search } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { batchDeleteSkills, listFacets, listSkills, repairVersion } from "@/generated/api-client";
import GitHubIntake from "./github-intake";
import { GitHubUpdateBadge, useGitHubUpdates } from "./github-update";
import LibraryBackup, { downloadLibraryBackup } from "./library-backup";
import { UploadIntake } from "./local-intake";
import { BatchMetadata } from "./skill-metadata";
import { libraryNavigation, message, sourceLabel, sourceURL, type Facets, type ImportResult, type LibraryPage, type Skill } from "./library-api";
import { mergeSummaryText } from "./skill-merge";
import { Dialog, ExportVersionDialog, Failure, Menu, OperationFeedback, Popover, useSkillOperation } from "./skill-ui";
import { WorkspaceInstall } from "./workspace-install";

import "./skillhub.css";

type Panel =
  | { kind: "github" }
  | { kind: "backup" }
  | { kind: "export"; skillId: string; versionId: string }
  | { kind: "workspace"; skillId: string; skillName: string; versionId: string }
  | { kind: "batch"; skills: Skill[] }
  | { kind: "file"; zip?: boolean };

function LibraryFilter({ name, options, selected, onChange }: {
  name: string; options: { value: string; label: string }[]; selected: string[] | null;
  onChange: (values: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const selectAll = useRef<HTMLInputElement>(null);
  const values = selected ?? options.map((option) => option.value);
  const matches = options.filter(({ label }) => label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const matchedValues = matches.map((option) => option.value);
  const checkedCount = matchedValues.filter((value) => values.includes(value)).length;
  const allChecked = matches.length > 0 && checkedCount === matches.length;
  useEffect(() => { if (selectAll.current) selectAll.current.indeterminate = checkedCount > 0 && !allChecked; }, [checkedCount, allChecked]);
  const display = selected === null ? `全部${name}` : selected.length === 1
    ? options.find((option) => option.value === selected[0])?.label ?? `已选${name}` : `${name}（${selected.length}）`;

  return <Popover className={`skill-filter${selected !== null ? " has-filters" : ""}`} label={`${name}：${display}`}
    summary={<span className="library-facet-text">{display}</span>}>
    <div className="filter-panel">
      <input type="search" aria-label={`搜索${name}`} placeholder={`搜索${name}`} value={search} onChange={(event) => setSearch(event.target.value)} />
      <label className="filter-option filter-select-all"><input ref={selectAll} type="checkbox" checked={allChecked} disabled={!matches.length}
        onChange={() => onChange(allChecked ? values.filter((value) => !matchedValues.includes(value)) : [...new Set([...values, ...matchedValues])])} />全选{search.trim() ? "搜索结果" : ""}</label>
      {matches.map(({ value, label }) => <label key={value} className="filter-option"><input type="checkbox" checked={values.includes(value)}
        onChange={() => onChange(values.includes(value) ? values.filter((item) => item !== value) : [...values, value])} />{label}</label>)}
      {!matches.length && <p>没有匹配的{name}</p>}
    </div>
  </Popover>;
}

function LibraryToolbar({ params, facets, onChange, status, children }: {
  params: URLSearchParams; facets: Facets; onChange: (next: URLSearchParams) => void; status: ReactNode; children: ReactNode;
}) {
  const [composition, setComposition] = useState<string | null>(null);
  const composing = useRef(false);
  const query = params.get("q") ?? "";
  const sourceOptions = (facets.sourceOptions ?? []).map((option) => ({ value: option.key, label: option.label }));
  const readSelection = (name: string) => params.has(name) ? params.getAll(name).filter(Boolean) : null;
  const sources = readSelection("sourceKey");
  const categories = readSelection("category");
  const tags = readSelection("tag");
  const categoryValues = Array.from(new Set([...(facets.categories ?? []), ...(categories ?? []).map((value) => value.slice(2))])).filter(Boolean);
  const categoryOptions = [{ value: "c:", label: "未分类" }, ...categoryValues.map((value) => ({ value: `c:${value}`, label: value }))];
  const tagValues = Array.from(new Set([...(facets.tags ?? []), ...(tags ?? []).map((value) => value.slice(2))])).filter(Boolean);
  const tagOptions = [{ value: "t:", label: "无标签" }, ...tagValues.map((value) => ({ value: `t:${value}`, label: value }))];
  for (const value of sources ?? []) {
    if (!sourceOptions.some((option) => option.value === value)) sourceOptions.push({ value, label: "已选来源" });
  }

  function set(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    onChange(next);
  }

  function setSelection(name: string, values: string[], options: { value: string }[]) {
    const next = new URLSearchParams(params);
    next.delete(name);
    if (values.length !== options.length || options.some((option) => !values.includes(option.value))) {
      (values.length ? values : [""]).forEach((value) => next.append(name, value));
    }
    onChange(next);
  }

  return <>
    <div className="library-toolbar">
      <h1 id="skill-library-heading" className="library-heading" tabIndex={-1}>技能库</h1>
    </div>
    <div className="library-filter-bar">
      <label className="skillhub-search">
        <Search size={17} strokeWidth={1.7} aria-hidden="true" /><span className="sr-only">搜索 Skill</span>
        <input type="search" name="q" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
          placeholder="搜索名称、用途或标签…" value={composition ?? query}
          onCompositionStart={(event) => {
            composing.current = true;
            setComposition(event.currentTarget.value);
          }}
          onCompositionEnd={(event) => {
            composing.current = false;
            setComposition(null);
            if (event.currentTarget.value !== query) set("q", event.currentTarget.value);
          }}
          onChange={(event) => {
            const value = event.currentTarget.value;
            if (composing.current) setComposition(value);
            else if (value !== query) set("q", value);
          }} />
      </label>
      <div className="library-facets" role="group" aria-label="筛选技能">
        <LibraryFilter name="来源" options={sourceOptions} selected={sources} onChange={(values) => setSelection("sourceKey", values, sourceOptions)} />
        <LibraryFilter name="分类" options={categoryOptions} selected={categories} onChange={(values) => setSelection("category", values, categoryOptions)} />
        <LibraryFilter name="标签" options={tagOptions} selected={tags} onChange={(values) => setSelection("tag", values, tagOptions)} />
      </div>
      <div className="library-filter-status">
        {status}
        <button type="button" className="skillhub-text-button" disabled={!params.size}
          onClick={() => onChange(new URLSearchParams())}>清除筛选</button>
      </div>
      {children}
    </div>

  </>;
}

export default function HomePage() {
  const { libraryRevision } = useOutletContext<{ libraryRevision: number }>();
  const [params, setParams] = useSearchParams();
  const scope = params.toString();
  const initial = useRef(libraryNavigation.returning?.scope === scope ? libraryNavigation.returning : null);
  const request = useRef<AbortController | null>(null);
  const selectAll = useRef<HTMLInputElement>(null);
  const loadMore = useRef<HTMLDivElement>(null);
  const [results, setResults] = useState<{ scope: string; skills: Skill[]; total: number; token: string } | null>(initial.current);
  const [selected, setSelected] = useState<string[]>([]);
  const [facets, setFacets] = useState<Facets>({});
  const [panel, setPanel] = useState<Panel | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState(!initial.current);
  const [failure, setFailure] = useState<{ scope: string; pageToken: string; message: string } | null>(null);
  const operation = useSkillOperation();
  const current = results?.scope === scope ? results : null;
  const skills = current?.skills ?? [];
  const githubUpdates = useGitHubUpdates(skills.filter((skill) => !!skill.repositoryUrl).map((skill) => skill.id));
  const token = current?.token ?? "";
  const error = failure?.scope === scope ? failure : null;
  const loading = !error && (pending || !current);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    const saved = refresh === 0 && initial.current?.scope === scope ? initial.current : null;
    let frame = 0;
    const delay = setTimeout(async () => {
      if (!saved || saved.revision !== libraryNavigation.revision) {
        await load("", controller, saved?.skills.length ?? 0);
      }
      if (saved && !controller.signal.aborted) {
        frame = requestAnimationFrame(() => {
          initial.current = null;
          libraryNavigation.returning = null;
          const link = document.getElementById(`skill-link-${saved.skillId}`);
          if (link) window.scrollTo(0, saved.scroll);
          (link ?? document.getElementById("skill-library-heading"))?.focus({ preventScroll: !!link });
        });
      }
    }, saved ? 0 : 140);
    return () => {
      clearTimeout(delay);
      cancelAnimationFrame(frame);
      controller.abort();
      request.current?.abort();
    };
  }, [scope, refresh, libraryRevision]);

  useEffect(() => {
    const controller = new AbortController();
    void listFacets<Facets>({}, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setFacets(result);
    }, () => {});
    return () => controller.abort();
  }, [refresh, libraryRevision]);

  async function load(pageToken: string, controller = new AbortController(), restoreCount = 0) {
    if (request.current !== controller) {
      request.current?.abort();
      request.current = controller;
    }
    setPending(true);
    setFailure(null);
    const emptySelection = ["sourceKey", "category", "tag"].some((name) => params.has(name) && !params.getAll(name).some(Boolean));
    const filter = {
      keyword: params.get("q") ?? "", sourceKeys: params.getAll("sourceKey").filter(Boolean),
      categories: params.getAll("category").filter(Boolean).map((value) => value.slice(2)),
      tags: params.getAll("tag").filter(Boolean).map((value) => value.slice(2)), pageSize: 30,
    };
    if (emptySelection) {
      setResults({ scope, skills: [], total: 0, token: "" });
      setPending(false);
      return;
    }
    try {
      const items: Skill[] = [];
      let next = pageToken;
      let total = 0;
      do {
        const result = await listSkills<LibraryPage>({ ...filter, pageToken: next }, { signal: controller.signal });
        items.push(...(result.skills ?? []));
        total = result.totalCount ?? 0;
        next = result.nextPageToken ?? "";
      } while (next && items.length < restoreCount && !controller.signal.aborted);
      if (controller.signal.aborted) return;
      setResults((previous) => {
        const loaded = pageToken && previous?.scope === scope ? previous.skills : [];
        const ids = new Set(loaded.map(({ id }) => id));
        return { scope, skills: [...loaded, ...items.filter(({ id }) => !ids.has(id))], total, token: next };
      });
    } catch (err) {
      if (!controller.signal.aborted) setFailure({ scope, pageToken, message: message(err) });
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  useEffect(() => {
    const target = loadMore.current;
    if (!target || !token || loading || error) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect();
        void load(token);
      }
    }, { rootMargin: "200px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [scope, token, loading, error]);

  function updateFilters(next: URLSearchParams) {
    if (next.toString() === scope) return;
    setSelected([]);
    setParams(next, { replace: true });
  }

  function reload() {
    setSelected([]);
    setRefresh((value) => value + 1);
  }

  function imported(result: ImportResult, pending = false) {
    reload();
    if (pending || result.failures?.length) return;
    setPanel(null);
    operation.setNotice(`新增 ${result.addedCount ?? 0} 项，已有 ${result.existingCount ?? 0} 项。`);
  }

  function exportBackup() {
    void operation.run("backup-export", async () => {
      await downloadLibraryBackup();
      operation.setNotice("已发起备份下载。");
    });
  }

  function removeSelected() {
    if (!window.confirm(`删除选中的 ${selected.length} 项 Skill 及其已保存版本？`)) return;
    void operation.run("batch-delete", async () => {
      await batchDeleteSkills({ skillIds: selected });
      libraryNavigation.revision += 1;
      reload();
      operation.setNotice(`已删除 ${selected.length} 项 Skill。`);
    });
  }

  const selectable = skills.slice(0, 100);
  const allSelected = selectable.length > 0 && selectable.every(({ id }) => selected.includes(id));
  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = selected.length > 0 && !allSelected;
  }, [selected.length, allSelected, current]);
  const library = scope ? `/?${scope}` : "/";
  const editComplete = () => { setPanel(null); reload(); };

  return <main className="skillhub-shell library-shell">
    <LibraryToolbar params={params} facets={facets} onChange={updateFilters} status={
      <span className="library-result-count" role="status">{!current && loading
        ? <Loading>正在查找技能…</Loading> : current && `共 ${current.total} 项`}</span>
    }>
      <div className="library-actions library-import-actions">
        <button type="button" onClick={() => setPanel({ kind: "file" })}>导入文件</button>
        <button type="button" className="secondary" onClick={() => setPanel({ kind: "github" })}>导入 GitHub</button>
        <Menu label="备份与恢复">
          <button type="button" disabled={!!operation.busy} onClick={exportBackup}>
            {operation.busy === "backup-export" ? <Loading>正在导出备份…</Loading> : "导出技能库备份"}
          </button>
          <button type="button" onClick={() => setPanel({ kind: "backup" })}>导入备份</button>
        </Menu>
      </div>
    </LibraryToolbar>
    {createPortal(<div className="library-overlays">
      {panel?.kind !== "export" && <OperationFeedback {...operation} floating />}
      {selected.length > 0 && <div className="library-actions library-selection" role="group" aria-label="批量操作">
        <span role="status">已选 {selected.length} 项</span>
        <button type="button" className="secondary" onClick={() => setPanel({ kind: "batch", skills: skills.filter(({ id }) => selected.includes(id)) })}>批量编辑</button>
        <button type="button" className="secondary" disabled={!!operation.busy} onClick={removeSelected}>批量删除</button>
        <button type="button" className="skillhub-text-button" onClick={() => {
          setSelected([]);
          selectAll.current?.focus({ preventScroll: true });
        }}>清除选择</button>
      </div>}
    </div>, document.body)}
    {error && !error.pageToken && <div className="library-actions"><Failure error={error.message} /><button type="button" className="secondary" onClick={() => void load("")}>重试</button></div>}
    {!loading && !error && skills.length === 0 && <div className="skillhub-empty">
      <strong>{scope ? "没有匹配的技能" : "技能库还是空的"}</strong>
      <p>{scope ? "试试调整搜索条件或清除筛选。" : "导入本机文件或 GitHub 仓库，开始整理技能。"}</p>
      {scope && <button type="button" className="skillhub-text-button" onClick={() => updateFilters(new URLSearchParams())}>清除筛选</button>}
      {!scope && <div className="library-actions library-empty-actions">
        <button type="button" onClick={() => setPanel({ kind: "file" })}>导入文件</button>
        <button type="button" className="secondary" onClick={() => setPanel({ kind: "github" })}>导入 GitHub</button>
      </div>}
    </div>}
    {skills.length > 0 && <table className="skillhub-table library-table library-home-table" aria-busy={loading}>
      <thead><tr>
        <th scope="col"><input ref={selectAll} type="checkbox" aria-label={skills.length > 100 ? "选择前 100 项" : "选择当前已加载条目"} checked={allSelected}
          onChange={() => setSelected(allSelected ? [] : selectable.map(({ id }) => id))} /></th>
        <th scope="col">Skill / 用途</th>
        <th scope="col" className="library-source">来源</th>
        <th scope="col" className="library-category">分类</th>
        <th scope="col" className="library-skill-tags">标签</th>
        <th scope="col">操作</th>
      </tr></thead>
      <tbody>{skills.map((skill) => {
        const version = skill.defaultVersion;
        const source = sourceLabel(skill);
        const url = sourceURL(skill);
        const tags = (skill.tags ?? []).join(" · ");
        const purpose = skill.purpose?.trim() || skill.description;
        const update = githubUpdates[skill.id];
        return <tr key={skill.id} className="skillhub-entry" data-selected={selected.includes(skill.id) || undefined}>
          <td><input type="checkbox" aria-label={`选择 ${skill.name}`} checked={selected.includes(skill.id)}
            disabled={selected.length >= 100 && !selected.includes(skill.id)}
            onChange={() => setSelected((ids) => ids.includes(skill.id) ? ids.filter((id) => id !== skill.id) : [...ids, skill.id])} /></td>
          <td>
            <Link id={`skill-link-${skill.id}`} className="library-name" to={`/skills/${skill.id}`} state={{ library }}
              onClick={() => { libraryNavigation.returning = { scope, skills, total: current?.total ?? 0, token, scroll: window.scrollY, skillId: skill.id, revision: libraryNavigation.revision }; }}>{skill.name}</Link>
            {update?.state === "available" && !update.checkError && !update.saveError && <span className="library-update-label">有更新</span>}
            {purpose && <span className="library-purpose" title={purpose}>{purpose}</span>}
            <span className="library-mobile-source">来源：{url ? <a href={url} target="_blank" rel="noreferrer">{source}</a> : source}</span>
            <span className="library-mobile-source" title={skill.category || undefined}>分类：{skill.category || "未分类"}</span>
            {tags && <span className="library-mobile-source" title={tags}>标签：{tags}</span>}
          </td>
          <td className="library-source">
            {url ? <a className="library-source-kind" href={url} title={url} target="_blank" rel="noreferrer">{source}</a> : <span className="library-source-kind">{source}</span>}
          </td>
          <td className="library-category"><span title={skill.category || undefined}>{skill.category || "未分类"}</span></td>
          <td className="library-skill-tags"><span title={tags || undefined}>{tags || "—"}</span></td>
          <td className="library-row-actions"><div className="library-row-controls">
            {version && (version.available
              ? <button type="button" className="skillhub-text-button" disabled={!!operation.busy}
                onClick={() => { operation.dismiss(); setPanel({ kind: "workspace", skillId: skill.id, skillName: skill.name, versionId: version.id }); }}>添加到工作区</button>
              : <button type="button" className="skillhub-text-button" disabled={!!operation.busy} onClick={() => void operation.run(version.id, async () => {
                await repairVersion({ skillId: skill.id, versionId: version.id });
                operation.setNotice("版本已补齐，可以导出。");
                reload();
              })}>补齐版本</button>)}
            {version?.available && <Menu label={`${skill.name} 更多操作`}><button type="button" onClick={() => { operation.dismiss(); setPanel({ kind: "export", skillId: skill.id, versionId: version.id }); }}>导出</button></Menu>}
          </div>{skill.repositoryUrl && <div className="library-update-status"><GitHubUpdateBadge skillId={skill.id} library={library} update={update} /></div>}</td>
        </tr>;
      })}</tbody>
    </table>}
    {token && <div ref={loadMore} className="skillhub-more">
      {error?.pageToken ? <><Failure error={error.message} /><button className="secondary" type="button" onClick={() => void load(token)}>重试</button></>
        : loading && <span role="status"><Loading>加载中…</Loading></span>}
    </div>}

    {panel?.kind === "file" && <Dialog title="导入文件" compact className="library-intake-dialog" onClose={() => setPanel(null)}>
      <UploadIntake directory categories={facets.categories ?? []} existingTags={facets.tags ?? []} onComplete={imported} />
    </Dialog>}
    {panel?.kind === "export" && <ExportVersionDialog skillId={panel.skillId} versionId={panel.versionId} operation={operation} onClose={() => setPanel(null)} />}
    {panel?.kind === "workspace" && <WorkspaceInstall {...panel} onClose={() => setPanel(null)} onAdded={(name) => { setPanel(null); operation.setNotice(`已添加到「${name}」。`); }} />}
    {panel?.kind === "github" && <Dialog title="导入 GitHub" compact className="library-intake-dialog" onClose={() => setPanel(null)}>
      <GitHubIntake categories={facets.categories ?? []} existingTags={facets.tags ?? []} onComplete={imported} />
    </Dialog>}
    {panel?.kind === "backup" && <Dialog title="导入备份" compact onClose={() => setPanel(null)}>
      <LibraryBackup onImported={(result) => {
        setPanel((current) => current?.kind === "backup" ? null : current);
        libraryNavigation.revision += 1;
        reload();
        const stats = `新增 ${result.addedCount ?? 0} 项，合并 ${result.mergedCount ?? 0} 项，跳过 ${result.skippedCount ?? 0} 项。`;
        operation.setNotice((result.mergedCount ?? 0) > 0 && result.versions ? `${stats}${mergeSummaryText(result.versions)}` : stats);
      }} />
    </Dialog>}
    {panel?.kind === "batch" && <Dialog title="批量编辑" compact onClose={() => setPanel(null)}>
      <BatchMetadata skills={panel.skills} categories={facets.categories ?? []} onSaved={() => {
        editComplete();
        operation.setNotice(`已更新 ${panel.skills.length} 项 Skill。`);
      }} />
    </Dialog>}
  </main>;
}
