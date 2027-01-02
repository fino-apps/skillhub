import { getLocale, t } from "@/i18n";
import { useI18n } from "@/i18n/context";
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
import { localizedGuideTitle, showGuideOriginalName, skillGuide } from "./skill-guide";
import { Dialog, Menu, OperationFeedback, OverlayStack, PageState, SearchInput, useSkillOperation } from "./skill-ui";
import { useLibraryFacets } from "./use-library-facets";
import { WorkspaceInstall } from "./workspace-install";

type Source = { url: string; skillId?: string };

const topicKeys = {
  office: ["catalog.topic.office.title", "catalog.topic.office.description"],
  engineering: ["catalog.topic.engineering.title", "catalog.topic.engineering.description"],
  writing: ["catalog.topic.writing.title", "catalog.topic.writing.description"],
  react: ["catalog.topic.react.title", "catalog.topic.react.description"],
  nextjs: ["catalog.topic.nextjs.title", "catalog.topic.nextjs.description"],
  design: ["catalog.topic.design.title", "catalog.topic.design.description"],
  mobile: ["catalog.topic.mobile.title", "catalog.topic.mobile.description"],
  "agent-workflows": ["catalog.topic.agent-workflows.title", "catalog.topic.agent-workflows.description"],
  databases: ["catalog.topic.databases.title", "catalog.topic.databases.description"],
  testing: ["catalog.topic.testing.title", "catalog.topic.testing.description"],
  marketing: ["catalog.topic.marketing.title", "catalog.topic.marketing.description"],
} as const;

function topicText(id: string) {
  const keys = topicKeys[id as keyof typeof topicKeys];
  return keys ? { title: t(keys[0]), description: t(keys[1]) } : undefined;
}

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
  const { locale } = useI18n();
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
        setError(err instanceof Error ? err.message : t("review.please.try.again.later"));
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
      !keyword || [item.title, item.id, item.description, ...(kind === "topics" ? Object.values(topicText(item.id) ?? {}) : [])].some((value) => value?.toLowerCase().includes(keyword)),
    );
  }, [allItems, query, kind, locale]);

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

  const title = slug ? (view === "topics" ? topicText(slug)?.title : undefined) || catalog?.title || slug : view === "topics" ? t("review.topics") : t("review.official.skills");
  const label = kind === "topics" ? t("review.topics") : kind === "official" ? t("review.publishers") : kind === "creator" ? t("review.repositories") : t("review.skills");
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
    if (!skill.defaultVersion?.available) throw new Error(t("review.the.saved.version.is.incomplete.restore"));
    setInstall(skill);
  }

  return (
    <main className="page-shell discovery-catalog">
      {slug && (
        <Link className="detail-back" to={`/discover?view=${view}${returnQuery ? `&q=${encodeURIComponent(returnQuery)}` : ""}`}>
          <ArrowLeft size={14} strokeWidth={1.7} aria-hidden="true" /> {view === "topics" ? t("review.topics") : t("review.official.skills")}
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
            aria-label={loading ? t("review.refreshing") : t("review.refresh")}
            title={loading ? t("review.refreshing") : t("review.refresh")}
            onClick={refreshCatalog}
          >
            <RefreshCw className={loading ? "is-loading" : ""} size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="filter-bar discover-filter-bar">
        <SearchInput label={t("catalog.search", { label })} placeholder={t("catalog.search", { label })} value={query} onChange={updateQuery} shortcut />
        {kind === "topic" && (installedCount > 0 || hideInstalled) && (
          <button
            type="button"
            className="secondary discover-filter-toggle"
            aria-pressed={hideInstalled}
            onClick={toggleHideInstalled}
          >
            {t("review.unsaved.only")}
          </button>
        )}
        <div className="filter-bar-status" role="status">
          <span className="result-count">
            {refreshing ? (
              <Loading>{t("review.loading.showing.previous.results")}</Loading>
            ) : catalog ? (
              kind === "topic" && hideInstalled
                ? t("catalog.unsavedCount", { shown: visibleEntries.length, total: searchedItems.length })
                : t("catalog.count", { count: visibleEntries.length })
            ) : ""}
          </span>
          {hasActiveFilters && (
            <button type="button" className="text-button" onClick={clearFilters}>{t("review.clear.filters")}</button>
          )}
        </div>
      </div>

      <OverlayStack>
        <OperationFeedback {...operation} floating action={operation.notice ? <Link to="/">{t("review.view.library")}</Link> : undefined} />
      </OverlayStack>

      {catalog && error && (
        <div className="inline-alert" role="alert">
          {t("catalog.refreshFailure", { source: t(dataSource === "bundled" ? "catalog.bundled" : "catalog.previous"), error })}
        </div>
      )}
      {!catalog && !error && <div className="empty-state" role="status"><Loading>{t("review.loading.catalog")}</Loading></div>}
      {!catalog && error && (
        <PageState kind="error" title={t("review.unable.to.load.catalog")} description={error}>
          <button type="button" className="secondary" onClick={refreshCatalog}>{t("review.reload")}</button>
        </PageState>
      )}
      {catalog && visibleEntries.length === 0 && (
        kind === "topic" && hideInstalled && searchedItems.length > 0 ? (
          <PageState title={t("review.all.these.skills.are.saved")} description={t("review.view.their.descriptions.or.add.them")}>
            <Link to="/">{t("review.view.library")}</Link>
            <button type="button" className="text-button" onClick={toggleHideInstalled}>{t("review.show.all")}</button>
          </PageState>
        ) : (
          <PageState kind="search" title={t("catalog.noMatch", { label })} description={t("review.try.another.search")}>
            {query && <button type="button" className="text-button" onClick={() => updateQuery("")}>{t("review.clear.search")}</button>}
          </PageState>
        )
      )}

      {catalog && visibleEntries.length > 0 && (
        <table
          className={`data-table discover-table discovery-catalog-table is-${kind}`}
          aria-label={t("catalog.list", { label })}
          aria-busy={loading}
          data-refreshing={refreshing || undefined}
        >
          <thead>
            <tr>
              <th scope="col">{kind === "topics" ? t("review.topic.description") : kind === "creator" ? t("review.repositories") : label}</th>
              {kind === "official" && <th scope="col" className="col-source">{t("review.featured.repository")}</th>}
              {kind === "official" && <th scope="col" className="col-count col-repos">{t("review.repositories2")}</th>}
              {kind === "topic" && <th scope="col" className="col-source">{t("review.source")}</th>}
              {kind !== "topic" && <th scope="col" className="col-count">{kind === "creator" ? t("review.installs") : t("review.skills2")}</th>}
              <th scope="col" className="col-actions">{t("review.actions")}</th>
            </tr>
          </thead>
          <tbody>
            {visibleEntries.map(({ item, sourceName, github, installed }) => {
              const topic = kind === "topics" ? topicText(item.id) : undefined;
              const detailLink = `/discover?view=${view}&item=${encodeURIComponent(item.id)}${query ? `&from=${encodeURIComponent(query)}` : ""}`;
              const sourceURL = github ? `https://github.com/${sourceName}` : "";
              const repoURL = kind === "official" ? repoSourceURL(item.id, item.description) : "";
              const skillURL = kind === "topic" ? skillsShURL(item.id) : "";
              const guide = kind === "topic" ? skillGuide({ name: item.title, repositoryUrl: sourceURL }) : undefined;
              const topicCount = kind === "topics" ? formatTopicCount(item.count) : "";
              const creatorInstalls = kind === "creator" ? formatInstalls(item.count, locale) : null;
              const creatorRepoURL = kind === "creator" ? `https://github.com/${item.id}` : "";

              return (
                <tr className="data-entry" key={item.id}>
                  <td>
                    <div className="entry-headline">
                      {kind === "topics" || kind === "official" ? (
                        <Link className="entry-title" to={detailLink}>{topic?.title ?? item.title}</Link>
                      ) : kind === "topic" ? (
                        <a className="entry-title" href={skillURL} target="_blank" rel="noreferrer">
                          {localizedGuideTitle(guide, item.title, locale)} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
                        </a>
                      ) : (
                        <a className="entry-title" href={creatorRepoURL} target="_blank" rel="noreferrer">
                          {item.title} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
                        </a>
                      )}
                      {showGuideOriginalName(guide, locale) && <span className="skill-original-name">{item.title}</span>}
                      {installed?.kind === "skill" && (
                        <Link className="badge is-ok discover-installed-link" to={`/skills/${encodeURIComponent(installed.skillId)}`} title={t("review.view.saved.skill")}>
                          {t("review.saved")}
                        </Link>
                      )}
                      {installed?.kind === "repo" && (
                        <span className="badge" title={t("review.other.skills.from.this.source.are")}>{t("review.same.source")}</span>
                      )}
                    </div>

                    {kind !== "official" && item.description && (
                      <span className="entry-summary" title={topic?.description ?? item.description}>{topic?.description ?? item.description}</span>
                    )}

                    <div className="mobile-meta">
                      {kind === "topics" && topicCount && <span>{t("catalog.skillsCount", { count: topicCount })}</span>}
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
                          <span>{item.detail ? t("catalog.repositoriesCount", { count: item.detail }) : ""}{item.detail && item.count ? " · " : ""}{item.count ? t("catalog.skillsCount", { count: item.count }) : ""}</span>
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
                        <span title={creatorInstalls.exact}>{t("catalog.installsCount", { count: creatorInstalls.label })}</span>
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
                        <span className="source-kind discover-site-source" title={t("review.direct.import.from.self.hosted.sites")}>{sourceName}</span>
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
                        <Link className="text-button" to={detailLink}>{t("review.view")}</Link>
                      ) : kind === "topic" && !github ? (
                        <a
                          href={skillURL}
                          target="_blank"
                          rel="noreferrer"
                          title={t("review.direct.import.from.non.github.sources")}
                          aria-label={t("catalog.viewSource", { name: item.title })}
                        >
                          {t("review.view.source")} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
                        </a>
                      ) : installed?.kind === "skill" ? (
                        <>
                          <button
                            type="button"
                            className="text-button"
                            disabled={!!operation.busy}
                            onClick={() => void operation.run(installed.skillId, () => installSavedSkill(installed.skillId))}
                          >
                            {t("review.add.to.assistant")}
                          </button>
                          <Menu label={t("catalog.more", { name: item.title })}>
                            <button type="button" onClick={() => openImport(item)}>{t("review.import.again")}</button>
                          </Menu>
                        </>
                      ) : (
                        <button type="button" className="text-button" aria-label={t("catalog.preview", { name: item.title })} onClick={() => openImport(item)}>
                          {t("review.preview")}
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
        <Dialog title={source.skillId ? t("review.preview.community.skill") : t("review.import.from.github")} compact disableClose={busy} onClose={() => setSource(null)}>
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
              operation.setNotice(t("catalog.importResult", { added: result.addedCount ?? 0, existing: result.existingCount ?? 0 }));
              if (!result.failures?.length) finishIntake();
            }}
          />
        </Dialog>
      )}
    </main>
  );
}
