import { ArrowLeft, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { getDiscoveryCatalog, getSkill } from "@/generated/api-client";
import { bundledCatalog, BUNDLED_DATE, CATALOG_TTL, readCatalog, writeCatalog, type Catalog, type CatalogItem } from "./discovery-catalog-cache";
import { buildInstalledDiscoveryIndex, discoveryInstalledMatch } from "./discovery-batch-state";
import GitHubIntake from "./github-intake";
import { fetchAllSkills, invalidateLibraryCache, type Skill } from "./library-api";
import { Loading } from "./loading";
import { Dialog, Menu, OperationFeedback, OverlayStack, PageState, SearchInput, useSkillOperation } from "./skill-ui";
import { useLibraryFacets } from "./use-library-facets";
import { WorkspaceInstall } from "./workspace-install";
import "./discovery-catalog.css";

type Source = { url: string; skillId?: string };

export default function DiscoveryCatalog({ view }: { view: "topics" | "official" }) {
  const [params, setParams] = useSearchParams();
  const slug = params.get("item") ?? "";
  const query = params.get("q") ?? "";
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
  const items = (catalog?.items ?? []).filter((item) => {
    const keyword = query.trim().toLowerCase();
    return !keyword || [item.title, item.id, item.description].some((value) => value?.toLowerCase().includes(keyword));
  });
  const title = slug ? catalog?.title || slug : view === "topics" ? "主题" : "官方技能";
  const label = kind === "topics" ? "主题" : kind === "official" ? "发布者" : kind === "creator" ? "仓库" : "技能";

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
          <button type="button" className="secondary toolbar-icon-button" disabled={loading} aria-busy={loading} aria-label={loading ? "刷新中…" : "刷新"} title={loading ? "刷新中…" : "刷新"} onClick={refreshCatalog}>
            <RefreshCw className={loading ? "is-loading" : ""} size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="filter-bar">
        <SearchInput label={`搜索${label}`} placeholder={`搜索${label}`} value={query} onChange={updateQuery} shortcut />
        <div className="filter-bar-status" role="status">{catalog ? `共 ${items.length} 项` : ""}</div>
      </div>
      <OverlayStack>
        <OperationFeedback {...operation} floating action={operation.notice ? <Link to="/">查看技能库</Link> : undefined} />
      </OverlayStack>
      {catalog && dataSource === "bundled" && <p className="hint" role="status">当前显示内置数据（{BUNDLED_DATE}）。</p>}
      {catalog && error && <div className="inline-alert" role="alert">刷新失败，仍显示{dataSource === "bundled" ? "内置数据" : "上次加载的内容"}。{error}</div>}
      {!catalog && !error && <div className="empty-state" role="status"><Loading>正在加载目录…</Loading></div>}
      {!catalog && error && <PageState kind="error" title="暂时无法加载目录" description={error}>
        <button type="button" className="secondary" onClick={refreshCatalog}>重新加载</button>
      </PageState>}
      {catalog && items.length === 0 && <PageState kind="search" title={`没有找到匹配的${label}`} description="试试其他关键词。">
        {query && <button type="button" className="text-button" onClick={() => updateQuery("")}>清除搜索</button>}
      </PageState>}
      {catalog && items.length > 0 && (
        <table className="data-table discovery-catalog-table" aria-label={`${label}列表`}>
          <thead><tr>
            <th scope="col">{label}</th>
            <th scope="col" className="catalog-description">{kind === "official" ? "仓库" : kind === "creator" ? "技能" : "说明"}</th>
            {kind !== "topic" && <th scope="col" className="catalog-count">{kind === "official" ? "仓库 / 技能" : kind === "creator" ? "安装量" : "技能数"}</th>}
            {(kind === "topic" || kind === "creator") && <th scope="col" className="catalog-actions">操作</th>}
          </tr></thead>
          <tbody>
            {items.map((item) => {
              const parts = item.id.split("/");
              const sourceName = parts.slice(0, 2).join("/");
              const installed = kind === "topic" && parts[0] !== "site"
                ? discoveryInstalledMatch({ id: item.id, name: item.title, source: sourceName, installs: 0 }, installedIndex)
                : null;
              return <tr className="data-entry" key={item.id}>
                <td>
                  <div className="entry-headline">
                    {kind === "topics" || kind === "official" ? (
                      <Link className="entry-title" to={`/discover?view=${view}&item=${encodeURIComponent(item.id)}${query ? `&from=${encodeURIComponent(query)}` : ""}`}>{item.title}</Link>
                    ) : <span className="entry-title">{item.title}</span>}
                    {installed?.kind === "skill" && <Link className="badge is-ok discover-installed-link" to={`/skills/${encodeURIComponent(installed.skillId)}`}>已保存</Link>}
                    {installed?.kind === "repo" && <span className="badge" title="已保存这个来源的其他技能">同来源</span>}
                  </div>
                  {kind === "topic" && <div className="catalog-source">{sourceName}</div>}
                  {item.description && <div className="catalog-mobile-description">{item.description}</div>}
                </td>
                <td className="catalog-description">{item.description}</td>
                {kind !== "topic" && <td className="catalog-count">{kind === "official" ? `${item.detail} / ${item.count}` : item.count}</td>}
                {(kind === "topic" || kind === "creator") && <td className="catalog-actions">
                  <div className="row-controls">
                    {kind === "topic" && parts[0] === "site" ? <span className="hint">暂不支持导入</span> : installed?.kind === "skill" ? <>
                      <button type="button" className="text-button" disabled={!!operation.busy} onClick={() => void operation.run(installed.skillId, () => installSavedSkill(installed.skillId))}>添加到助手</button>
                      <Menu label={`${item.title} 更多操作`}><button type="button" onClick={() => openImport(item)}>重新导入</button></Menu>
                    </> : <button type="button" className="text-button" aria-label={`预览 ${item.title}`} onClick={() => openImport(item)}>预览</button>}
                  </div>
                </td>}
              </tr>;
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
