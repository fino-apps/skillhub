import { ExternalLink, RefreshCw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { getSkill, listDiscovery, searchDiscovery } from "@/generated/api-client";
import { useLibraryFacets } from "./use-library-facets";
import DiscoveryBatch, { isGitHubSource, readDiscoveryBatch, type DiscoverySkill } from "./discovery-batch";
import {
  buildInstalledDiscoveryIndex,
  discoveryInstalledMatch,
  formatInstalls,
  statusCounts,
} from "./discovery-batch-state";
import GitHubIntake from "./github-intake";
import DiscoveryCatalog from "./discovery-catalog";
import { skillGuide, taskKeyword } from "./skill-guide";
import { WorkspaceInstall } from "./workspace-install";
import { fetchAllSkills, invalidateLibraryCache, type Skill } from "./library-api";
import { Loading } from "./loading";
import { PageState, Dialog, Menu, OperationFeedback, OverlayStack, SearchInput, useSkillOperation } from "./skill-ui";

const RECOMMENDED_REPOS = [
  { name: "Vercel Agent Skills", repo: "vercel-labs/agent-skills", url: "https://github.com/vercel-labs/agent-skills" },
  { name: "Anthropic Skills", repo: "anthropics/skills", url: "https://github.com/anthropics/skills" },
] as const;

const examples = [
  ["做演示文稿", "pptx"],
  ["处理表格", "xlsx"],
  ["整理 PDF", "pdf"],
  ["写周报", "周报"],
  ["写营销文案", "copywriting"],
] as const;

const PAGE_STEP = 100;

export default function DiscoverPage() {
  const [params] = useSearchParams();
  const view = params.get("view");
  if (view === "topics" || view === "official") {
    return <DiscoveryCatalog key={`${view}:${params.get("item") ?? ""}`} view={view} />;
  }
  return <DiscoveryLeaderboard />;
}

function DiscoveryLeaderboard() {
  const { libraryRevision } = useOutletContext<{ libraryRevision: number }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get("q") ?? "";
  const hideInstalled = searchParams.get("uninstalled") === "1";
  const trimmedQuery = query.trim();
  const shortQuery = trimmedQuery.length === 1;
  const activeQuery = trimmedQuery.length >= 2 ? trimmedQuery : "";
  const searching = Boolean(activeQuery);

  const [library, setLibrary] = useState<Skill[]>([]);
  const installedIndex = useMemo(() => buildInstalledDiscoveryIndex(library), [library]);
  const keyword = taskKeyword(activeQuery.toLowerCase());
  const localMatch = searching && !hideInstalled && keyword !== activeQuery.toLowerCase()
    ? library.find((skill) => skill.name === keyword && skill.defaultVersion?.available && skillGuide(skill))
    : undefined;
  const [formKey, setFormKey] = useState(0);
  const facets = useLibraryFacets(libraryRevision, formKey);
  const operation = useSkillOperation(0);
  const [install, setInstall] = useState<Skill | null>(null);
  const [source, setSource] = useState<{ url: string; skillId?: string } | null>(null);
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const forceRefresh = useRef(false);
  const [compactNavigation, setCompactNavigation] = useState(() => window.matchMedia("(max-width: 720px)").matches);
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);
  const [showExamples, setShowExamples] = useState(() => {
    try { return localStorage.getItem("skillhub-hide-discover-tasks") !== "1"; } catch { return true; }
  });
  const loadMore = useRef<HTMLDivElement>(null);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const lastCheckedIndex = useRef<number | null>(null);

  const [results, setResults] = useState<DiscoverySkill[]>([]);
  const [loadedScope, setLoadedScope] = useState("");
  const [loading, setLoading] = useState(true);
  const [failedScope, setFailedScope] = useState("");
  const [failureMessage, setFailureMessage] = useState("");

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batch, setBatch] = useState<DiscoverySkill[] | null>(null);
  const [savedBatch, setSavedBatch] = useState(readDiscoveryBatch);
  const [resumeBatch, setResumeBatch] = useState(false);
  const [replaceBatch, setReplaceBatch] = useState<DiscoverySkill[] | null>(null);

  const targetScope = activeQuery ? `search:${activeQuery}` : "board:all-time";

  useEffect(() => {
    const media = window.matchMedia("(max-width: 720px)");
    const update = () => setCompactNavigation(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (shortQuery) {
      setResults([]);
      setLoadedScope("");
      clearSelection();
      setLoading(false);
      setFailedScope("");
      return;
    }
    const controller = new AbortController();
    const force = forceRefresh.current;
    forceRefresh.current = false;
    setLoading(true);
    setFailedScope("");
    const timer = window.setTimeout(() => {
      const request = activeQuery
        ? searchDiscovery<{ skills?: DiscoverySkill[] }>({ query: activeQuery, refresh: force }, { signal: controller.signal })
        : listDiscovery<{ skills?: DiscoverySkill[] }>({ board: "all-time", refresh: force }, { signal: controller.signal });
      void request.then(
        (data) => {
          if (controller.signal.aborted) return;
          setResults(data.skills ?? []);
          setLoadedScope(targetScope);
          setSelected(new Set());
          lastCheckedIndex.current = null;
          setVisibleCount(PAGE_STEP);
          setLoading(false);
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setFailedScope(targetScope);
          setFailureMessage(error instanceof Error ? error.message : "请检查网络连接，或到 skills.sh 查看。");
          setLoading(false);
        },
      );
    }, activeQuery ? 300 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeQuery, retry, shortQuery, targetScope]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchAllSkills(controller.signal).then(
      (skills) => {
        if (!controller.signal.aborted) setLibrary(skills);
      },
      () => {},
    );
    return () => controller.abort();
  }, [formKey, libraryRevision]);

  const hasCurrentData = loadedScope === targetScope;
  const hasError = failedScope === targetScope && !hasCurrentData;
  const refreshError = failedScope === targetScope && hasCurrentData;

  const rankedResults = useMemo(
    () => results.map((skill, index) => ({
      skill,
      rank: index + 1,
      installed: isGitHubSource(skill.source) ? discoveryInstalledMatch(skill, installedIndex) : null,
    })),
    [results, installedIndex],
  );
  const installedCount = useMemo(
    () => rankedResults.filter((entry) => entry.installed?.kind === "skill").length,
    [rankedResults],
  );
  const filteredResults = useMemo(
    () => hideInstalled ? rankedResults.filter((entry) => entry.installed?.kind !== "skill") : rankedResults,
    [rankedResults, hideInstalled],
  );

  const showTable = !shortQuery && filteredResults.length > 0 && !hasError && (searching || loadedScope === targetScope);
  const refreshing = loading && showTable;
  const showingStale = refreshing && !hasCurrentData;
  const displaySearching = loadedScope.startsWith("search:");

  useEffect(() => {
    const target = loadMore.current;
    if (!target || !hasCurrentData || visibleCount >= filteredResults.length) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect();
        setVisibleCount((value) => value + PAGE_STEP);
      }
    }, { rootMargin: "200px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasCurrentData, visibleCount, filteredResults.length]);

  function refreshDiscovery() {
    forceRefresh.current = true;
    setRetry((value) => value + 1);
  }

  function updateQuery(nextQuery: string) {
    const next = new URLSearchParams(searchParams);
    if (nextQuery) next.set("q", nextQuery);
    else next.delete("q");
    setSearchParams(next, { replace: true });
  }

  function toggleHideInstalled() {
    const next = new URLSearchParams(searchParams);
    if (hideInstalled) next.delete("uninstalled");
    else next.set("uninstalled", "1");
    setVisibleCount(PAGE_STEP);
    setSelected(new Set());
    lastCheckedIndex.current = null;
    setSearchParams(next, { replace: true });
  }

  function clearFilters() {
    const next = new URLSearchParams(searchParams);
    next.delete("q");
    next.delete("uninstalled");
    setVisibleCount(PAGE_STEP);
    setSelected(new Set());
    lastCheckedIndex.current = null;
    setSearchParams(next, { replace: true });
  }

  function finishIntake() {
    invalidateLibraryCache();
    setSource(null);
    setIntakeBusy(false);
    setFormKey((value) => value + 1);
  }

  async function installSavedSkill(skillId: string) {
    const { skill } = await getSkill<{ skill: Skill }>({ skillId });
    if (!skill.defaultVersion?.available) throw new Error("已保存的版本文件不完整，请前往技能库恢复。");
    setInstall(skill);
  }

  function selectSource(url = "", skillId?: string) {
    operation.dismiss();
    setSource({ url, skillId });
  }

  const selectable = useMemo(
    () => filteredResults.filter((entry) => isGitHubSource(entry.skill.source)).map((entry) => entry.skill),
    [filteredResults],
  );
  const allSelected = selectable.length > 0 && selectable.every((skill) => selected.has(skill.id));
  const visibleResults = filteredResults.slice(0, visibleCount);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = selected.size > 0 && !allSelected;
    }
  }, [selected.size, allSelected]);

  const savedBatchSummary = useMemo(() => {
    if (!savedBatch) return null;
    const counts = statusCounts(savedBatch.groups);
    const total = savedBatch.skills.length;
    const remaining = Math.max(0, total - counts.done);
    return { total, done: counts.done, remaining };
  }, [savedBatch]);

  function handleSelectRow(index: number, skillId: string, event: MouseEvent<HTMLInputElement>) {
    const checked = event.currentTarget.checked;
    setSelected((current) => {
      const next = new Set(current);
      if (event.shiftKey && lastCheckedIndex.current !== null) {
        const start = Math.min(lastCheckedIndex.current, index);
        const end = Math.max(lastCheckedIndex.current, index);
        for (let i = start; i <= end; i++) {
          const item = visibleResults[i]?.skill;
          if (!item || !isGitHubSource(item.source)) continue;
          if (checked) next.add(item.id);
          else next.delete(item.id);
        }
      } else if (checked) {
        next.add(skillId);
      } else {
        next.delete(skillId);
      }
      return next;
    });
    lastCheckedIndex.current = index;
  }

  function startBatchImport() {
    const next = results.filter((skill) => selected.has(skill.id));
    if (!next.length) return;
    if (savedBatch) setReplaceBatch(next);
    else {
      setResumeBatch(false);
      setBatch(next);
    }
  }

  function clearSelection() {
    setSelected(new Set());
    lastCheckedIndex.current = null;
    selectAllRef.current?.focus({ preventScroll: true });
  }

  const hasActiveFilters = Boolean(query) || hideInstalled;

  return (
    <main className="page-shell">
      <div className="page-toolbar">
        <h1 className="page-heading">{searching ? "发现" : "总榜"}</h1>
        <div className="action-row">
          <button type="button" className="secondary toolbar-icon-button" disabled={loading || shortQuery} aria-busy={loading} aria-label={loading ? "刷新中…" : "刷新"} title={loading ? "刷新中…" : "刷新"} onClick={refreshDiscovery}>
            <RefreshCw className={loading ? "is-loading" : ""} size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
          <Menu label="更多发现">
            {!showExamples && <>
              <button type="button" onClick={() => {
                setShowExamples(true);
                try { localStorage.removeItem("skillhub-hide-discover-tasks"); } catch { /* 仅本次显示 */ }
              }}>显示任务快捷入口</button>
              <div className="discover-menu-divider" role="separator" />
            </>}
            {compactNavigation && <>
              <div className="discover-menu-group">发现</div>
              <Link to="/discover?view=topics">主题</Link>
              <Link to="/discover?view=official">官方技能</Link>
              <Link to="/discover/recommendations">项目推荐</Link>
              <div className="discover-menu-divider" role="separator" />
            </>}
            <div className="discover-menu-group">推荐仓库</div>
            {RECOMMENDED_REPOS.map((item) => (
              <button key={item.repo} type="button" onClick={() => selectSource(item.url)}>
                <span className="discover-recommend-name">{item.name}</span>
                <span className="discover-recommend-repo">{item.repo}</span>
              </button>
            ))}
            <div className="discover-menu-divider" role="separator" />
            <div className="discover-menu-group">skills.sh</div>
            <a href="https://www.skills.sh/packs" target="_blank" rel="noreferrer">技能包 <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /></a>
            <a href="https://www.skills.sh/audits" target="_blank" rel="noreferrer">安全审计 <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /></a>
            <a href="https://www.skills.sh/" target="_blank" rel="noreferrer">打开 skills.sh <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /></a>
          </Menu>
        </div>
      </div>

      <div className="filter-bar discover-filter-bar">
        <SearchInput label="搜索 skills.sh" placeholder="搜索社区技能，如 PDF、Excel" value={query} onChange={updateQuery} shortcut />
        {(installedCount > 0 || hideInstalled) && (
          <button
            type="button"
            className="secondary discover-filter-toggle"
            aria-pressed={hideInstalled}
            onClick={toggleHideInstalled}
          >
            只看未保存
          </button>
        )}
        <div className="filter-bar-status" role="status">
          {shortQuery ? (
            <span className="discover-search-hint">输入至少 2 个字符以搜索</span>
          ) : (
            <span className="result-count">
              {refreshing ? (
                <Loading>
                  {showingStale
                    ? (searching ? "正在搜索 skills.sh，暂显示此前结果…" : "正在加载榜单，暂显示此前结果…")
                    : "正在加载…"}
                </Loading>
              ) : hasCurrentData ? (
                hideInstalled
                  ? `未保存 ${filteredResults.length} / ${results.length} 项`
                  : `共 ${results.length} 项`
              ) : ""}
            </span>
          )}
          {hasActiveFilters && (
            <button type="button" className="text-button" onClick={clearFilters}>清除筛选</button>
          )}
        </div>
      </div>

      {localMatch && (
        <div className="discover-examples">
          <span>技能库已有</span>
          <Link to={`/skills/${encodeURIComponent(localMatch.id)}`}>{skillGuide(localMatch)?.title}</Link>
          <button type="button" className="text-button" onClick={() => setInstall(localMatch)}>添加到助手</button>
        </div>
      )}

      {!searching && showExamples && (
        <div className="discover-examples" role="group" aria-label="按任务搜索">
          <span>按任务搜索</span>
          {examples.map(([label, keyword]) => (
            <button type="button" className="text-button" key={keyword} onClick={() => updateQuery(keyword)}>{label}</button>
          ))}
          <button type="button" className="text-button discover-examples-close" aria-label="隐藏任务搜索" onClick={() => {
            setShowExamples(false);
            try { localStorage.setItem("skillhub-hide-discover-tasks", "1"); } catch { /* 仅本次隐藏 */ }
          }}><X size={15} aria-hidden="true" /></button>
        </div>
      )}

      <OverlayStack>
        <OperationFeedback
          {...operation}
          floating
          action={operation.notice ? <Link to="/">查看技能库</Link> : undefined}
        />
        {hasCurrentData && selected.size > 0 && (
          <div className="action-row selection-bar" role="group" aria-label="批量导入操作">
            <span role="status">已选 {selected.size} 项</span>
            <button type="button" onClick={startBatchImport}>批量导入</button>
            <button type="button" className="text-button" onClick={clearSelection}>清除选择</button>
          </div>
        )}
      </OverlayStack>

      {loading && !showTable && (
        <div className="empty-state" role="status">
          {searching ? <Loading>正在搜索技能…</Loading> : <Loading>正在加载榜单…</Loading>}
        </div>
      )}

      {refreshError && <div className="inline-alert" role="alert">刷新失败，仍显示上次的内容。{failureMessage}</div>}
      {hasError && (
        <PageState kind="error" title="暂时无法加载社区技能" description={failureMessage}>
          <button type="button" className="secondary" onClick={refreshDiscovery}>重新加载</button>
          <a className="source-external-link" href="https://skills.sh/" target="_blank" rel="noreferrer">
            <span>打开数据源</span>
            <ExternalLink className="inline-icon" size={13} strokeWidth={1.7} aria-hidden="true" />
          </a>
        </PageState>
      )}

      {showTable && (
        <>
          <table
            className="data-table discover-table"
            aria-label={displaySearching ? "搜索结果" : "技能榜单"}
            aria-busy={loading}
            data-refreshing={refreshing || undefined}
          >
            <thead>
              <tr>
                <th scope="col">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    aria-label={selectable.length ? `选择全部 ${selectable.length} 项 GitHub 结果` : "暂无可批量导入的结果"}
                    checked={allSelected}
                    disabled={!selectable.length || refreshing}
                    onChange={(event) => {
                      lastCheckedIndex.current = null;
                      setSelected(event.target.checked ? new Set(selectable.map((skill) => skill.id)) : new Set());
                    }}
                  />
                </th>
                {!displaySearching && <th scope="col" className="col-rank">排名</th>}
                <th scope="col">技能</th>
                <th scope="col" className="col-source">来源</th>
                <th scope="col" className="col-count">安装量</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleResults.map(({ skill, rank, installed }, index) => {
                const url = `https://www.skills.sh/${skill.source.includes("/") ? "" : "site/"}${skill.id.split("/").map(encodeURIComponent).join("/")}`;
                const sourceURL = isGitHubSource(skill.source) ? `https://github.com/${skill.source}` : "";
                const guide = skillGuide({ name: skill.name, repositoryUrl: sourceURL });
                const installs = formatInstalls(skill.installs);
                const openSource = () => selectSource(sourceURL, skill.id.slice(skill.source.length + 1));
                return (
                  <tr className="data-entry" key={skill.id} data-selected={selected.has(skill.id) || undefined}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`选择 ${skill.name}`}
                        disabled={!sourceURL || refreshing}
                        title={!sourceURL ? "仅支持从 GitHub 仓库批量导入" : undefined}
                        checked={selected.has(skill.id)}
                        onChange={() => {}}
                        onClick={(event) => handleSelectRow(index, skill.id, event)}
                      />
                    </td>
                    {!displaySearching && (
                      <td className="col-rank">
                        <span aria-label={`排名 ${rank}`}>{rank}</span>
                      </td>
                    )}
                    <td>
                      <div className="entry-headline">
                        <a className="entry-title" href={url} target="_blank" rel="noreferrer">
                          {guide?.title ?? skill.name} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
                        </a>
                        {guide && <span className="skill-original-name">{skill.name}</span>}
                        {installed?.kind === "skill" && (
                          <Link
                            className="badge is-ok discover-installed-link"
                            to={`/skills/${encodeURIComponent(installed.skillId)}`}
                            title="查看本地技能详情"
                          >
                            已保存
                          </Link>
                        )}
                        {installed?.kind === "repo" && (
                          <span className="badge" title="已保存这个来源的其他技能">同来源</span>
                        )}
                      </div>
                      <div className="mobile-meta">
                        <span className="mobile-meta-source">
                          {sourceURL ? (
                            <a className="source-external-link" href={sourceURL} target="_blank" rel="noreferrer">
                              <span className="source-external-text">{skill.source}</span>
                              <ExternalLink className="inline-icon" size={12} strokeWidth={1.7} aria-hidden="true" />
                            </a>
                          ) : skill.source}
                        </span>
                        <span className="mobile-meta-sep" aria-hidden="true">·</span>
                        <span title={installs.exact}>{installs.label} 次安装</span>
                      </div>
                    </td>
                    <td className="col-source">
                      {sourceURL ? (
                        <a className="source-kind source-external-link" href={sourceURL} title={sourceURL} target="_blank" rel="noreferrer">
                          <span className="source-external-text">{skill.source}</span>
                          <ExternalLink className="inline-icon" size={13} strokeWidth={1.7} aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="source-kind discover-site-source" title="自托管站点来源，暂不支持直接导入">{skill.source}</span>
                      )}
                    </td>
                    <td className="col-count" title={installs.exact}>{installs.label}</td>
                    <td>
                      <div className="row-controls">
                        {installed?.kind === "skill" ? (
                          <>
                            <button type="button" className="text-button" disabled={!!operation.busy} onClick={() => void operation.run(installed.skillId, () => installSavedSkill(installed.skillId))}>
                              添加到助手
                            </button>
                            {sourceURL && <Menu label={`${skill.name} 更多操作`}><button type="button" onClick={openSource}>重新导入</button></Menu>}
                          </>
                        ) : sourceURL ? (
                          <button type="button" className="text-button" aria-label={`预览 ${skill.name}`} onClick={openSource}>预览</button>
                        ) : (
                          <a
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            title="非 GitHub 来源，暂不支持直接导入"
                            aria-label={`在 skills.sh 查看 ${skill.name}，暂不支持导入`}
                          >
                            原站查看 <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visibleCount < filteredResults.length ? (
            <div ref={loadMore} className="load-more">
              <span>已显示 {visibleCount} / {filteredResults.length} 项</span>
              <button type="button" className="text-button" onClick={() => setVisibleCount((value) => value + PAGE_STEP)}>
                加载更多
              </button>
            </div>
          ) : filteredResults.length > PAGE_STEP && (
            <p className="list-end-note">已显示全部 {filteredResults.length} 项</p>
          )}
        </>
      )}

      {!loading && hasCurrentData && filteredResults.length === 0 && (
        hideInstalled && results.length > 0 ? (
          <PageState title="这些技能都已保存" description="可以在技能库中查看说明或添加到助手。">
            <Link to="/">查看技能库</Link>
            <button type="button" className="text-button" onClick={toggleHideInstalled}>显示全部</button>
          </PageState>
        ) : (
          <PageState kind="search" title={searching ? "没有找到匹配的社区技能" : "这个榜单暂时没有技能"}
            description={searching ? "试试英文关键词，例如 pptx、pdf 或 copywriting。" : "可以换个榜单，或按任务搜索。"}>
            {searching && <button type="button" className="secondary" onClick={() => updateQuery("")}>返回榜单</button>}
          </PageState>
        )
      )}

      {install && <WorkspaceInstall skill={install} onClose={() => setInstall(null)} />}
      {source !== null && (
        <Dialog title={source.skillId ? "预览社区技能" : "导入 GitHub"} compact disableClose={intakeBusy} onClose={() => { setSource(null); setIntakeBusy(false); }}>
          <GitHubIntake
            initialLink={source.url}
            initialSkillId={source.skillId}
            onInstall={source.skillId ? async (skillId) => {
              await installSavedSkill(skillId);
              finishIntake();
            } : undefined}
            categories={facets.categories ?? []}
            existingTags={facets.tags ?? []}
            onBusyChange={setIntakeBusy}
            onComplete={(result) => {
              operation.setNotice(`新增 ${result.addedCount ?? 0} 项，已有 ${result.existingCount ?? 0} 项。`);
              if (!result.failures?.length) finishIntake();
            }}
          />
        </Dialog>
      )}

      {replaceBatch && (
        <Dialog title="已有未完成的批量导入" compact onClose={() => setReplaceBatch(null)}>
          <div className="confirm-body">
            <p className="confirm-message">
              {savedBatchSummary
                ? `上次批次共 ${savedBatchSummary.total} 项（已完成 ${savedBatchSummary.done} 项，剩余 ${savedBatchSummary.remaining} 项）。开始新批次会替换已保存的进度。`
                : "开始新批次会替换浏览器中保存的上次进度。可以先继续处理上次批次。"}
            </p>
            <div className="dialog-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setReplaceBatch(null);
                  setResumeBatch(true);
                  setBatch(savedBatch!.skills);
                }}
              >
                继续上次批次
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  setResumeBatch(false);
                  setBatch(replaceBatch);
                  setReplaceBatch(null);
                }}
              >
                替换并开始新批次
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {batch && (
        <DiscoveryBatch
          skills={batch}
          saved={resumeBatch ? savedBatch : null}
          onClose={() => {
            setBatch(null);
            setSavedBatch(readDiscoveryBatch());
            setSelected(new Set());
            lastCheckedIndex.current = null;
            setFormKey((value) => value + 1);
          }}
          onComplete={() => operation.setNotice("本批收录已处理，请查看各项结果。")}
        />
      )}
    </main>
  );
}
