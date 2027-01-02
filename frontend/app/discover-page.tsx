import { ExternalLink, RefreshCw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { getSkill, listDiscovery, searchDiscovery } from "@/generated/api-client";
import { useI18n } from "@/i18n/context";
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
import { localizedGuideTitle, showGuideOriginalName, skillGuide, taskKeyword } from "./skill-guide";
import { WorkspaceInstall } from "./workspace-install";
import { fetchAllSkills, invalidateLibraryCache, type Skill } from "./library-api";
import { Loading } from "./loading";
import { PageState, Dialog, Menu, OperationFeedback, OverlayStack, SearchInput, useSkillOperation } from "./skill-ui";

const RECOMMENDED_REPOS = [
  { name: "Vercel Agent Skills", repo: "vercel-labs/agent-skills", url: "https://github.com/vercel-labs/agent-skills" },
  { name: "Anthropic Skills", repo: "anthropics/skills", url: "https://github.com/anthropics/skills" },
] as const;

const examples = [
  ["discover.example.pptx", "pptx"],
  ["discover.example.xlsx", "xlsx"],
  ["discover.example.pdf", "pdf"],
  ["discover.example.weekly", "周报"],
  ["discover.example.copywriting", "copywriting"],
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
  const { t, locale } = useI18n();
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
          setFailureMessage(error instanceof Error ? error.message : t("discover.error.network"));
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
    if (!skill.defaultVersion?.available) throw new Error(t("discover.error.incompleteVersion"));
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
        <h1 className="page-heading">{searching ? t("discover.heading.discover") : t("discover.heading.allTime")}</h1>
        <div className="action-row">
          <button type="button" className="secondary toolbar-icon-button" disabled={loading || shortQuery} aria-busy={loading} aria-label={loading ? t("discover.actions.refreshing") : t("discover.actions.refresh")} title={loading ? t("discover.actions.refreshing") : t("discover.actions.refresh")} onClick={refreshDiscovery}>
            <RefreshCw className={loading ? "is-loading" : ""} size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
          <Menu label={t("discover.actions.more")}>
            {!showExamples && <>
              <button type="button" onClick={() => {
                setShowExamples(true);
                try { localStorage.removeItem("skillhub-hide-discover-tasks"); } catch { /* 仅本次显示 */ }
              }}>{t("discover.actions.showExamples")}</button>
              <div className="discover-menu-divider" role="separator" />
            </>}
            {compactNavigation && <>
              <div className="discover-menu-group">{t("discover.menu.discover")}</div>
              <Link to="/discover?view=topics">{t("discover.menu.topics")}</Link>
              <Link to="/discover?view=official">{t("discover.menu.official")}</Link>
              <Link to="/discover/recommendations">{t("discover.menu.recommendations")}</Link>
              <div className="discover-menu-divider" role="separator" />
            </>}
            <div className="discover-menu-group">{t("discover.menu.recommendedRepos")}</div>
            {RECOMMENDED_REPOS.map((item) => (
              <button key={item.repo} type="button" onClick={() => selectSource(item.url)}>
                <span className="discover-recommend-name">{item.name}</span>
                <span className="discover-recommend-repo">{item.repo}</span>
              </button>
            ))}
            <div className="discover-menu-divider" role="separator" />
            <div className="discover-menu-group">skills.sh</div>
            <a href="https://www.skills.sh/packs" target="_blank" rel="noreferrer">{t("discover.menu.packs")} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /></a>
            <a href="https://www.skills.sh/audits" target="_blank" rel="noreferrer">{t("discover.menu.audits")} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /></a>
            <a href="https://www.skills.sh/" target="_blank" rel="noreferrer">{t("discover.menu.openSite")} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /></a>
          </Menu>
        </div>
      </div>

      <div className="filter-bar discover-filter-bar">
        <SearchInput label={t("discover.filter.searchLabel")} placeholder={t("discover.filter.searchPlaceholder")} value={query} onChange={updateQuery} shortcut />
        {(installedCount > 0 || hideInstalled) && (
          <button
            type="button"
            className="secondary discover-filter-toggle"
            aria-pressed={hideInstalled}
            onClick={toggleHideInstalled}
          >
            {t("discover.filter.uninstalledOnly")}
          </button>
        )}
        <div className="filter-bar-status" role="status">
          {shortQuery ? (
            <span className="discover-search-hint">{t("discover.filter.shortQuery")}</span>
          ) : (
            <span className="result-count">
              {refreshing ? (
                <Loading>
                  {showingStale
                    ? (searching ? t("discover.filter.searchingStale") : t("discover.filter.loadingStale"))
                    : t("discover.filter.loading")}
                </Loading>
              ) : hasCurrentData ? (
                hideInstalled
                  ? t("discover.filter.uninstalledCount", { filtered: filteredResults.length, total: results.length })
                  : t("discover.filter.totalCount", { total: results.length })
              ) : ""}
            </span>
          )}
          {hasActiveFilters && (
            <button type="button" className="text-button" onClick={clearFilters}>{t("discover.filter.clear")}</button>
          )}
        </div>
      </div>

      {localMatch && (
        <div className="discover-examples">
          <span>{t("discover.localMatch.label")}</span>
          <Link to={`/skills/${encodeURIComponent(localMatch.id)}`}>{localizedGuideTitle(skillGuide(localMatch), localMatch.name, locale)}</Link>
          <button type="button" className="text-button" onClick={() => setInstall(localMatch)}>{t("discover.actions.addToAssistant")}</button>
        </div>
      )}

      {!searching && showExamples && (
        <div className="discover-examples" role="group" aria-label={t("discover.examples.label")}>
          <span>{t("discover.examples.label")}</span>
          {examples.map(([labelKey, keyword]) => (
            <button type="button" className="text-button" key={keyword} onClick={() => updateQuery(keyword)}>{t(labelKey)}</button>
          ))}
          <button type="button" className="text-button discover-examples-close" aria-label={t("discover.examples.hideAria")} onClick={() => {
            setShowExamples(false);
            try { localStorage.setItem("skillhub-hide-discover-tasks", "1"); } catch { /* 仅本次隐藏 */ }
          }}><X size={15} aria-hidden="true" /></button>
        </div>
      )}

      <OverlayStack>
        <OperationFeedback
          {...operation}
          floating
          action={operation.notice ? <Link to="/">{t("discover.actions.viewLibrary")}</Link> : undefined}
        />
        {hasCurrentData && selected.size > 0 && (
          <div className="action-row selection-bar" role="group" aria-label={t("discover.batch.aria")}>
            <span role="status">{t("discover.batch.selected", { count: selected.size })}</span>
            <button type="button" onClick={startBatchImport}>{t("discover.actions.batchImport")}</button>
            <button type="button" className="text-button" onClick={clearSelection}>{t("discover.actions.clearSelection")}</button>
          </div>
        )}
      </OverlayStack>

      {loading && !showTable && (
        <div className="empty-state" role="status">
          {searching ? <Loading>{t("discover.loading.search")}</Loading> : <Loading>{t("discover.loading.board")}</Loading>}
        </div>
      )}

      {refreshError && <div className="inline-alert" role="alert">{t("discover.error.refreshFailed")}{failureMessage}</div>}
      {hasError && (
        <PageState kind="error" title={t("discover.error.loadFailed")} description={failureMessage}>
          <button type="button" className="secondary" onClick={refreshDiscovery}>{t("discover.actions.reload")}</button>
          <a className="source-external-link" href="https://skills.sh/" target="_blank" rel="noreferrer">
            <span>{t("discover.actions.openDataSource")}</span>
            <ExternalLink className="inline-icon" size={13} strokeWidth={1.7} aria-hidden="true" />
          </a>
        </PageState>
      )}

      {showTable && (
        <>
          <table
            className="data-table discover-table"
            aria-label={displaySearching ? t("discover.table.searchResults") : t("discover.table.leaderboard")}
            aria-busy={loading}
            data-refreshing={refreshing || undefined}
          >
            <thead>
              <tr>
                <th scope="col">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    aria-label={selectable.length ? t("discover.table.selectAllAria", { count: selectable.length }) : t("discover.table.selectNoneAria")}
                    checked={allSelected}
                    disabled={!selectable.length || refreshing}
                    onChange={(event) => {
                      lastCheckedIndex.current = null;
                      setSelected(event.target.checked ? new Set(selectable.map((skill) => skill.id)) : new Set());
                    }}
                  />
                </th>
                {!displaySearching && <th scope="col" className="col-rank">{t("discover.table.colRank")}</th>}
                <th scope="col">{t("discover.table.colSkill")}</th>
                <th scope="col" className="col-source">{t("discover.table.colSource")}</th>
                <th scope="col" className="col-count">{t("discover.table.colInstalls")}</th>
                <th scope="col">{t("discover.table.colActions")}</th>
              </tr>
            </thead>
            <tbody>
              {visibleResults.map(({ skill, rank, installed }, index) => {
                const url = `https://www.skills.sh/${skill.source.includes("/") ? "" : "site/"}${skill.id.split("/").map(encodeURIComponent).join("/")}`;
                const sourceURL = isGitHubSource(skill.source) ? `https://github.com/${skill.source}` : "";
                const guide = skillGuide({ name: skill.name, repositoryUrl: sourceURL });
                const installs = formatInstalls(skill.installs, locale);
                const openSource = () => selectSource(sourceURL, skill.id.slice(skill.source.length + 1));
                return (
                  <tr className="data-entry" key={skill.id} data-selected={selected.has(skill.id) || undefined}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={t("discover.table.selectSkill", { name: skill.name })}
                        disabled={!sourceURL || refreshing}
                        title={!sourceURL ? t("discover.table.githubOnlyTitle") : undefined}
                        checked={selected.has(skill.id)}
                        onChange={() => {}}
                        onClick={(event) => handleSelectRow(index, skill.id, event)}
                      />
                    </td>
                    {!displaySearching && (
                      <td className="col-rank">
                        <span aria-label={t("discover.table.rankAria", { rank })}>{rank}</span>
                      </td>
                    )}
                    <td>
                      <div className="entry-headline">
                        <a className="entry-title" href={url} target="_blank" rel="noreferrer">
                          {localizedGuideTitle(guide, skill.name, locale)} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
                        </a>
                        {showGuideOriginalName(guide, locale) && <span className="skill-original-name">{skill.name}</span>}
                        {installed?.kind === "skill" && (
                          <Link
                            className="badge is-ok discover-installed-link"
                            to={`/skills/${encodeURIComponent(installed.skillId)}`}
                            title={t("discover.table.savedTitle")}
                          >
                            {t("discover.table.savedBadge")}
                          </Link>
                        )}
                        {installed?.kind === "repo" && (
                          <span className="badge" title={t("discover.table.sameRepoTitle")}>{t("discover.table.sameRepoBadge")}</span>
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
                        <span title={installs.exact}>{t("discover.table.installsSuffix", { count: installs.label })}</span>
                      </div>
                    </td>
                    <td className="col-source">
                      {sourceURL ? (
                        <a className="source-kind source-external-link" href={sourceURL} title={sourceURL} target="_blank" rel="noreferrer">
                          <span className="source-external-text">{skill.source}</span>
                          <ExternalLink className="inline-icon" size={13} strokeWidth={1.7} aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="source-kind discover-site-source" title={t("discover.table.siteSourceTitle")}>{skill.source}</span>
                      )}
                    </td>
                    <td className="col-count" title={installs.exact}>{installs.label}</td>
                    <td>
                      <div className="row-controls">
                        {installed?.kind === "skill" ? (
                          <>
                            <button type="button" className="text-button" disabled={!!operation.busy} onClick={() => void operation.run(installed.skillId, () => installSavedSkill(installed.skillId))}>
                              {t("discover.actions.addToAssistant")}
                            </button>
                            {sourceURL && <Menu label={t("discover.table.moreForSkill", { name: skill.name })}><button type="button" onClick={openSource}>{t("discover.actions.reimport")}</button></Menu>}
                          </>
                        ) : sourceURL ? (
                          <button type="button" className="text-button" aria-label={t("discover.actions.previewAria", { name: skill.name })} onClick={openSource}>{t("discover.actions.preview")}</button>
                        ) : (
                          <a
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            title={t("discover.table.nonGitHubTitle")}
                            aria-label={t("discover.actions.viewUpstreamAria", { name: skill.name })}
                          >
                            {t("discover.actions.viewUpstream")} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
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
              <span>{t("discover.list.shownCount", { shown: visibleCount, total: filteredResults.length })}</span>
              <button type="button" className="text-button" onClick={() => setVisibleCount((value) => value + PAGE_STEP)}>
                {t("discover.actions.loadMore")}
              </button>
            </div>
          ) : filteredResults.length > PAGE_STEP && (
            <p className="list-end-note">{t("discover.list.shownAll", { total: filteredResults.length })}</p>
          )}
        </>
      )}

      {!loading && hasCurrentData && filteredResults.length === 0 && (
        hideInstalled && results.length > 0 ? (
          <PageState title={t("discover.empty.allSavedTitle")} description={t("discover.empty.allSavedDesc")}>
            <Link to="/">{t("discover.actions.viewLibrary")}</Link>
            <button type="button" className="text-button" onClick={toggleHideInstalled}>{t("discover.actions.showAll")}</button>
          </PageState>
        ) : (
          <PageState kind="search" title={searching ? t("discover.empty.searchTitle") : t("discover.empty.boardTitle")}
            description={searching ? t("discover.empty.searchDesc") : t("discover.empty.boardDesc")}>
            {searching && <button type="button" className="secondary" onClick={() => updateQuery("")}>{t("discover.actions.backToBoard")}</button>}
          </PageState>
        )
      )}

      {install && <WorkspaceInstall skill={install} onClose={() => setInstall(null)} />}
      {source !== null && (
        <Dialog title={source.skillId ? t("discover.dialog.previewTitle") : t("discover.dialog.importGitHubTitle")} compact disableClose={intakeBusy} onClose={() => { setSource(null); setIntakeBusy(false); }}>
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
              operation.setNotice(t("discover.notice.imported", { added: result.addedCount ?? 0, existing: result.existingCount ?? 0 }));
              if (!result.failures?.length) finishIntake();
            }}
          />
        </Dialog>
      )}

      {replaceBatch && (
        <Dialog title={t("discover.dialog.replaceTitle")} compact onClose={() => setReplaceBatch(null)}>
          <div className="confirm-body">
            <p className="confirm-message">
              {savedBatchSummary
                ? t("discover.dialog.replaceSummary", {
                  total: savedBatchSummary.total,
                  done: savedBatchSummary.done,
                  remaining: savedBatchSummary.remaining,
                })
                : t("discover.dialog.replaceFallback")}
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
                {t("discover.dialog.resumeBatch")}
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
                {t("discover.dialog.replaceBatch")}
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
          onComplete={() => operation.setNotice(t("discover.notice.batchComplete"))}
        />
      )}
    </main>
  );
}
