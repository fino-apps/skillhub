import { ExternalLink, ArrowLeft, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { getDiscoveryCatalog, getSkill } from "@/generated/api-client";
import { bundledCatalog, CATALOG_TTL, readCatalog, writeCatalog, type Catalog, type CatalogItem } from "./discovery-catalog-cache";
import { isGitHubSource } from "./discovery-batch";
import { buildInstalledDiscoveryIndex, discoveryInstalledMatch, formatInstalls } from "./discovery-batch-state";
import GitHubIntake from "./github-intake";
import { fetchAllSkills, invalidateLibraryCache, type Skill } from "./library-api";
import { Loading } from "./loading";
import { skillGuide } from "./skill-guide";
import { Dialog, Menu, OperationFeedback, OverlayStack, PageState, SearchInput, useSkillOperation } from "./skill-ui";
import { useLibraryFacets } from "./use-library-facets";
import { WorkspaceInstall } from "./workspace-install";

type Source = { url: string; skillId?: string };

function formatTopicCount(value?: string) {
  const raw = value?.trim() ?? "";
  if (!raw) return "";
  const match = raw.match(/^(\d+)\s+skills?$/i);
  return match ? match[1] : raw;
}

function repoSourceURL(creatorId: string, repoName?: string) {
  const name = repoName?.trim() ?? "";
  if (!name || /\s/.test(name) || name.includes("/")) return "";
  return `https://github.com/${encodeURIComponent(creatorId)}/${encodeURIComponent(name)}`;
}

function skillsShURL(id: string) {
  const encoded = id.split("/").map(encodeURIComponent).join("/");
  return `https://www.skills.sh/${encoded}`;
}

export default function DiscoveryCatalog({ view }: { view: "topics" | "official" }) {
  const [params, setParams] = useSearchParams();
  const slug = params.get("item") ?? "";
  const query = params.get("q") ?? "";
  const hideInstalled = params.get("uninstalled") === "1";
  const returnQuery = params.get("from") ?? "";
  const kind = slug ? (view === "topics" ? "topic" : "creator") : view;
  const { libraryRevision } = useOutletContext<{ libraryRevision: number }>();
  const [revision, setRevision] = useState(0);
  const facets = useLibraryFacets(libraryRevision, revision);
  const operation = useSkillOperation(0);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [library, setLibrary] = useState<Skill[]>([]);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false);
  const [dataSource, setDataSource] = useState<"live" | "cached" | "bundled">("live");
  const forceRefresh = useRef(false);
  const [source, setSource] = useState<Source | null>(null);
  const [install, setInstall] = useState<Skill | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const key = `${kind}:${slug}`;
    const cached = readCatalog(key);
    const bundled = bundledCatalog(kind, slug);
    const force = forceRefresh.current;
    const initial = (force ? catalog : null) ?? cached?.data ?? bundled;
    forceRefresh.current = false;
    setCatalog(initial);
    setDataSource(force && catalog ? dataSource : cached ? "cached" : bundled ? "bundled" : "live");
    setError("");
    if (!force && cached && Date.now() - cached.savedAt < CATALOG_TTL) {
      setLoading(false);
      return () => controller.abort();
    }

    setLoading(true);
    void getDiscoveryCatalog<Catalog>({ kind, slug }, { signal: controller.signal }).then(
      (data) => {
        if (controller.signal.aborted) return;
        writeCatalog(key, data);
        setCatalog(data);
        setDataSource("live");
        setLoading(false);
      },
      (err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "请稍后重试。");
        setLoading(false);
      },
    );
    return () => controller.abort();
  }, [kind, slug, retry]);

  useEffect(() => {
    if (kind !== "topic") return;
    const controller = new AbortController();
    void fetchAllSkills(controller.signal).then(
      (skills) => { if (!controller.signal.aborted) setLibrary(skills); },
      () => {},
    );
    return () => controller.abort();
  }, [kind, libraryRevision, revision]);

  const installedIndex = useMemo(() => buildInstalledDiscoveryIndex(library), [library]);
  const allItems = catalog?.items ?? [];
  const searchedItems = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return allItems.filter((item) =>
      !keyword || [item.title, item.id, item.description].some((value) => value?.toLowerCase().includes(keyword)),
    );
  }, [allItems, query]);

  const topicEntries = useMemo(
    () => searchedItems.map((item) => {
      const parts = item.id.split("/");
      const sourceName = parts.slice(0, 2).join("/");
      const github = parts.length >= 2 && isGitHubSource(sourceName);
      const installed = kind === "topic" && github
        ? discoveryInstalledMatch({ id: item.id, name: item.title, source: sourceName, installs: 0 }, installedIndex)
        : null;
      return { item, sourceName, github, installed };
    }),
    [searchedItems, kind, installedIndex],
  );

  const installedCount = kind === "topic"
    ? topicEntries.filter((entry) => entry.installed?.kind === "skill").length
    : 0;
  const visibleEntries = kind === "topic" && hideInstalled
    ? topicEntries.filter((entry) => entry.installed?.kind !== "skill")
    : topicEntries;

  const title = slug ? catalog?.title || slug : view === "topics" ? "主题" : "官方技能";
  const label = kind === "topics" ? "主题" : kind === "official" ? "发布者" : kind === "creator" ? "仓库" : "技能";
  const hasActiveFilters = Boolean(query) || (kind === "topic" && hideInstalled);
  const refreshing = loading && Boolean(catalog);

  function refreshCatalog() {
    forceRefresh.current = true;
    setRetry((value) => value + 1);
  }

  function updateQuery(value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set("q", value);
    else next.delete("q");
    setParams(next, { replace: true });
  }

  function toggleHideInstalled() {
    const next = new URLSearchParams(params);
    if (hideInstalled) next.delete("uninstalled");
    else next.set("uninstalled", "1");
    setParams(next, { replace: true });
  }

  function clearFilters() {
    const next = new URLSearchParams(params);
    next.delete("q");
    next.delete("uninstalled");
    setParams(next, { replace: true });
  }

  function openImport(item: CatalogItem) {
    const parts = item.id.split("/");
    if (parts.length < 2) return;
    operation.dismiss();
    setSource({
      url: `https://github.com/${parts[0]}/${parts[1]}`,
      skillId: kind === "topic" ? parts[2] : undefined,
    });
  }

  function finishIntake() {
    invalidateLibraryCache();
    setRevision((value) => value + 1);
    setSource(null);
    setBusy(false);
  }

  async function installSavedSkill(skillId: string) {
    const { skill } = await getSkill<{ skill: Skill }>({ skillId });
    if (!skill.defaultVersion?.available) throw new Error("已保存的版本文件不完整，请前往技能库恢复。");
    setInstall(skill);
  }

  return (
    <main className="page-shell discovery-catalog">
      {slug && (
        <Link className="detail-back" to={`/discover?view=${view}${returnQuery ? `&q=${encodeURIComponent(returnQuery)}` : ""}`}>
          <ArrowLeft size={14} strokeWidth={1.7} aria-hidden="true" /> {view === "topics" ? "主题" : "官方技能"}
        </Link>
      )}
      <div className="page-toolbar">
        <h1 className="page-heading">{title}</h1>
        <div className="action-row">
          <button
            type="button"
            className="secondary toolbar-icon-button"
            disabled={loading}
            aria-busy={loading}
            aria-label={loading ? "刷新中…" : "刷新"}
            title={loading ? "刷新中…" : "刷新"}
            onClick={refreshCatalog}
          >
            <RefreshCw className={loading ? "is-loading" : ""} size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="filter-bar discover-filter-bar">
        <SearchInput label={`搜索${label}`} placeholder={`搜索${label}`} value={query} onChange={updateQuery} shortcut />
        {kind === "topic" && (installedCount > 0 || hideInstalled) && (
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
          <span className="result-count">
            {refreshing ? (
              <Loading>正在加载，暂显示此前内容…</Loading>
            ) : catalog ? (
              kind === "topic" && hideInstalled
                ? `未保存 ${visibleEntries.length} / ${searchedItems.length} 项`
                : `共 ${visibleEntries.length} 项`
            ) : ""}
          </span>
          {hasActiveFilters && (
            <button type="button" className="text-button" onClick={clearFilters}>清除筛选</button>
          )}
        </div>
      </div>

      <OverlayStack>
        <OperationFeedback {...operation} floating action={operation.notice ? <Link to="/">查看技能库</Link> : undefined} />
      </OverlayStack>

      {catalog && error && (
        <div className="inline-alert" role="alert">
          刷新失败，仍显示{dataSource === "bundled" ? "内置数据" : "上次加载的内容"}。{error}
        </div>
      )}
      {!catalog && !error && <div className="empty-state" role="status"><Loading>正在加载目录…</Loading></div>}
      {!catalog && error && (
        <PageState kind="error" title="暂时无法加载目录" description={error}>
          <button type="button" className="secondary" onClick={refreshCatalog}>重新加载</button>
        </PageState>
      )}
      {catalog && visibleEntries.length === 0 && (
        kind === "topic" && hideInstalled && searchedItems.length > 0 ? (
          <PageState title="这些技能都已保存" description="可以在技能库中查看说明或添加到助手。">
            <Link to="/">查看技能库</Link>
            <button type="button" className="text-button" onClick={toggleHideInstalled}>显示全部</button>
          </PageState>
        ) : (
          <PageState kind="search" title={`没有找到匹配的${label}`} description="试试其他关键词。">
            {query && <button type="button" className="text-button" onClick={() => updateQuery("")}>清除搜索</button>}
          </PageState>
        )
      )}

      {catalog && visibleEntries.length > 0 && (
        <table
          className={`data-table discover-table discovery-catalog-table is-${kind}`}
          aria-label={`${label}列表`}
          aria-busy={loading}
          data-refreshing={refreshing || undefined}
        >
          <thead>
            <tr>
              <th scope="col">{kind === "topics" ? "主题 / 说明" : kind === "creator" ? "仓库" : label}</th>
              {kind === "official" && <th scope="col" className="col-source">代表仓库</th>}
              {kind === "official" && <th scope="col" className="col-count col-repos">仓库数</th>}
              {kind === "topic" && <th scope="col" className="col-source">来源</th>}
              {kind !== "topic" && <th scope="col" className="col-count">{kind === "creator" ? "安装量" : "技能数"}</th>}
              <th scope="col" className="col-actions">操作</th>
            </tr>
          </thead>
          <tbody>
            {visibleEntries.map(({ item, sourceName, github, installed }) => {
              const detailLink = `/discover?view=${view}&item=${encodeURIComponent(item.id)}${query ? `&from=${encodeURIComponent(query)}` : ""}`;
              const sourceURL = github ? `https://github.com/${sourceName}` : "";
              const repoURL = kind === "official" ? repoSourceURL(item.id, item.description) : "";
              const skillURL = kind === "topic" ? skillsShURL(item.id) : "";
              const guide = kind === "topic" ? skillGuide({ name: item.title, repositoryUrl: sourceURL }) : undefined;
              const topicCount = kind === "topics" ? formatTopicCount(item.count) : "";
              const creatorInstalls = kind === "creator" ? formatInstalls(item.count) : null;
              const creatorRepoURL = kind === "creator" ? `https://github.com/${item.id}` : "";

              return (
                <tr className="data-entry" key={item.id}>
                  <td>
                    <div className="entry-headline">
                      {kind === "topics" || kind === "official" ? (
                        <Link className="entry-title" to={detailLink}>{item.title}</Link>
                      ) : kind === "topic" ? (
                        <a className="entry-title" href={skillURL} target="_blank" rel="noreferrer">
                          {guide?.title ?? item.title} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
                        </a>
                      ) : (
                        <a className="entry-title" href={creatorRepoURL} target="_blank" rel="noreferrer">
                          {item.title} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
                        </a>
                      )}
                      {guide && <span className="skill-original-name">{item.title}</span>}
                      {installed?.kind === "skill" && (
                        <Link className="badge is-ok discover-installed-link" to={`/skills/${encodeURIComponent(installed.skillId)}`} title="查看本地技能详情">
                          已保存
                        </Link>
                      )}
                      {installed?.kind === "repo" && (
                        <span className="badge" title="已保存这个来源的其他技能">同来源</span>
                      )}
                    </div>

                    {kind !== "official" && item.description && (
                      <span className="entry-summary" title={item.description}>{item.description}</span>
                    )}

                    <div className="mobile-meta">
                      {kind === "topics" && topicCount && <span>{topicCount} 项技能</span>}
                      {kind === "official" && (
                        <>
                          {item.description && (
                            <>
                              <span className="mobile-meta-source">
                                {repoURL ? (
                                  <a className="source-external-link" href={repoURL} target="_blank" rel="noreferrer">
                                    <span>{item.description}</span>
                                    <ExternalLink className="inline-icon" size={12} strokeWidth={1.7} aria-hidden="true" />
                                  </a>
                                ) : item.description}
                              </span>
                              <span className="mobile-meta-sep" aria-hidden="true">·</span>
                            </>
                          )}
                          <span>{item.detail ? `${item.detail} 个仓库` : ""}{item.detail && item.count ? " · " : ""}{item.count ? `${item.count} 项技能` : ""}</span>
                        </>
                      )}
                      {kind === "topic" && (
                        <span className="mobile-meta-source">
                          {sourceURL ? (
                            <a className="source-external-link" href={sourceURL} target="_blank" rel="noreferrer">
                              <span className="source-external-text">{sourceName}</span>
                              <ExternalLink className="inline-icon" size={12} strokeWidth={1.7} aria-hidden="true" />
                            </a>
                          ) : sourceName}
                        </span>
                      )}
                      {kind === "creator" && creatorInstalls?.label && (
                        <span title={creatorInstalls.exact}>{creatorInstalls.label} 次安装</span>
                      )}
                    </div>
                  </td>

                  {kind === "official" && (
                    <td className="col-source">
                      {item.description ? (
                        repoURL ? (
                          <a className="source-kind source-external-link" href={repoURL} title={repoURL} target="_blank" rel="noreferrer">
                            <span className="source-external-text">{item.description}</span>
                            <ExternalLink className="inline-icon" size={13} strokeWidth={1.7} aria-hidden="true" />
                          </a>
                        ) : (
                          <span className="source-kind">{item.description}</span>
                        )
                      ) : (
                        <span className="table-empty-cell">—</span>
                      )}
                    </td>
                  )}
                  {kind === "official" && <td className="col-count col-repos">{item.detail || <span className="table-empty-cell">—</span>}</td>}

                  {kind === "topic" && (
                    <td className="col-source">
                      {sourceURL ? (
                        <a className="source-kind source-external-link" href={sourceURL} title={sourceURL} target="_blank" rel="noreferrer">
                          <span className="source-external-text">{sourceName}</span>
                          <ExternalLink className="inline-icon" size={13} strokeWidth={1.7} aria-hidden="true" />
                        </a>
                      ) : (
                        <span className="source-kind discover-site-source" title="自托管站点来源，暂不支持直接导入">{sourceName}</span>
                      )}
                    </td>
                  )}

                  {kind !== "topic" && (
                    <td className="col-count" title={creatorInstalls?.exact}>
                      {kind === "topics" ? topicCount : (creatorInstalls?.label || item.count || <span className="table-empty-cell">—</span>)}
                    </td>
                  )}

                  <td className="col-actions">
                    <div className="row-controls">
                      {kind === "topics" || kind === "official" ? (
                        <Link className="text-button" to={detailLink}>查看</Link>
                      ) : kind === "topic" && !github ? (
                        <a
                          href={skillURL}
                          target="_blank"
                          rel="noreferrer"
                          title="非 GitHub 来源，暂不支持直接导入"
                          aria-label={`在 skills.sh 查看 ${item.title}，暂不支持导入`}
                        >
                          原站查看 <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
                        </a>
                      ) : installed?.kind === "skill" ? (
                        <>
                          <button
                            type="button"
                            className="text-button"
                            disabled={!!operation.busy}
                            onClick={() => void operation.run(installed.skillId, () => installSavedSkill(installed.skillId))}
                          >
                            添加到助手
                          </button>
                          <Menu label={`${item.title} 更多操作`}>
                            <button type="button" onClick={() => openImport(item)}>重新导入</button>
                          </Menu>
                        </>
                      ) : (
                        <button type="button" className="text-button" aria-label={`预览 ${item.title}`} onClick={() => openImport(item)}>
                          预览
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {install && <WorkspaceInstall skill={install} onClose={() => setInstall(null)} />}
      {source && (
        <Dialog title={source.skillId ? "预览社区技能" : "导入 GitHub"} compact disableClose={busy} onClose={() => setSource(null)}>
          <GitHubIntake
            initialLink={source.url}
            initialSkillId={source.skillId}
            onInstall={source.skillId ? async (skillId) => {
              await installSavedSkill(skillId);
              finishIntake();
            } : undefined}
            categories={facets.categories ?? []}
            existingTags={facets.tags ?? []}
            onBusyChange={setBusy}
            onComplete={(result) => {
              operation.setNotice(`新增 ${result.addedCount ?? 0} 项，已有 ${result.existingCount ?? 0} 项。`);
              if (!result.failures?.length) finishIntake();
            }}
          />
        </Dialog>
      )}
    </main>
  );
}
