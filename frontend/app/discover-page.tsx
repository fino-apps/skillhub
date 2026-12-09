import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { listDiscovery, listFacets, searchDiscovery } from "@/generated/api-client";
import DiscoveryBatch, { isGitHubSource, readDiscoveryBatch, type DiscoverySkill } from "./discovery-batch";
import { discoveryBoard, discoveryBoards } from "./discovery-boards";
import GitHubIntake from "./github-intake";
import { libraryNavigation, type Facets } from "./library-api";
import { Loading } from "./loading";
import { Dialog, Menu, OperationFeedback, OverlayStack, SearchInput } from "./skill-ui";

export default function DiscoverPage() {
  const [facets, setFacets] = useState<Facets>({});
  const [formKey, setFormKey] = useState(0);
  const [notice, setNotice] = useState("");
  const [source, setSource] = useState<{ url: string; skillId?: string } | null>(null);
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [query, setQuery] = useState("");
  const location = useLocation();
  const [, setSearchParams] = useSearchParams();
  const board = discoveryBoard(location.search);
  const [retry, setRetry] = useState(0);
  const [visibleCount, setVisibleCount] = useState(30);
  const loadMore = useRef<HTMLDivElement>(null);
  const [results, setResults] = useState<DiscoverySkill[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [batch, setBatch] = useState<DiscoverySkill[] | null>(null);
  const [savedBatch, setSavedBatch] = useState(readDiscoveryBatch);
  const [resumeBatch, setResumeBatch] = useState(false);
  const [replaceBatch, setReplaceBatch] = useState<DiscoverySkill[] | null>(null);
  const [searchState, setSearchState] = useState<"idle" | "loading" | "ready" | "error">("idle");

  useEffect(() => { setQuery(""); }, [location.key]);

  useEffect(() => {
    const text = query.trim();
    if (text.length === 1) {
      setResults([]);
      setSelected(new Set());
      setSearchState("idle");
      return;
    }
    const controller = new AbortController();
    setResults([]);
    setSelected(new Set());
    setVisibleCount(30);
    setSearchState("loading");
    const timer = window.setTimeout(() => {
      const request = text
        ? searchDiscovery<{ skills?: DiscoverySkill[] }>({ query: text }, { signal: controller.signal })
        : listDiscovery<{ skills?: DiscoverySkill[] }>({ board }, { signal: controller.signal });
      void request.then(
        (data) => { if (!controller.signal.aborted) { setResults(data.skills ?? []); setSearchState("ready"); } },
        () => { if (!controller.signal.aborted) setSearchState("error"); },
      );
    }, text ? 300 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, board, retry]);

  useEffect(() => {
    const controller = new AbortController();
    void listFacets<Facets>({}, { signal: controller.signal }).then(setFacets, () => {});
    return () => controller.abort();
  }, [formKey]);

  useEffect(() => {
    const target = loadMore.current;
    if (!target || searchState !== "ready" || visibleCount >= results.length) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect();
        setVisibleCount((value) => value + 30);
      }
    }, { rootMargin: "200px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [searchState, visibleCount, results.length]);

  function selectSource(url = "", skillId?: string) {
    setNotice("");
    setSource({ url, skillId });
  }

  const searching = Boolean(query.trim());
  const boardLabel = discoveryBoards.find((item) => item.value === board)?.label;
  const selectable = results.filter((skill) => isGitHubSource(skill.source));
  const allSelected = selectable.length > 0 && selectable.every((skill) => selected.has(skill.id));

  return (
    <main className="page-shell">
      <div className="page-toolbar">
        <h1 className="page-heading">发现 / {searching ? "搜索结果" : boardLabel}</h1>
      </div>
      <div className="filter-bar">
        <SearchInput label="搜索 skills.sh" placeholder="搜索 skills.sh 技能…" value={query} onChange={setQuery} shortcut />
        <label className="filter-facet discover-board" data-active={board !== "all-time" || undefined}>
          <span className="filter-facet-text" aria-hidden="true">{searching ? "搜索结果" : boardLabel}</span>
          <select aria-label="榜单" value={board} disabled={searching} onChange={(event) => setSearchParams({ board: event.target.value })}>
            {discoveryBoards.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <div className="filter-bar-status" role="status">
          <span className="result-count">{searchState === "ready" && `共 ${results.length} 项`}</span>
        </div>
        <div className="discover-recommendations" aria-label="推荐仓库">
          <button type="button" className="secondary discover-recommendation" onClick={() => selectSource("https://github.com/vercel-labs/agent-skills")} title="Vercel Skills" aria-label="导入 Vercel Agent Skills">Vercel Skills</button>
          <button type="button" className="secondary discover-recommendation" onClick={() => selectSource("https://github.com/anthropics/skills")} title="Anthropic Skills" aria-label="导入 Anthropic Skills">Anthropic Skills</button>
        </div>
        <div className="action-row library-import-actions">
          {savedBatch && (
            <button type="button" className="secondary" onClick={() => { setResumeBatch(true); setBatch(savedBatch.skills); }}>
              恢复上次批量导入
            </button>
          )}
          <button
            type="button"
            className="discover-batch-button"
            disabled={!selected.size}
            onClick={() => {
              const next = results.filter((skill) => selected.has(skill.id));
              if (savedBatch) setReplaceBatch(next);
              else { setResumeBatch(false); setBatch(next); }
            }}
          >
            批量导入 {selected.size} 项
          </button>
          <Menu label="更多发现">
            <a href="https://www.skills.sh/topic" target="_blank" rel="noreferrer">主题 <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /></a>
            <a href="https://www.skills.sh/official" target="_blank" rel="noreferrer">官方技能 <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /></a>
            <a href="https://www.skills.sh/packs" target="_blank" rel="noreferrer">技能包 <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /></a>
            <a href="https://www.skills.sh/audits" target="_blank" rel="noreferrer">安全审计 <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /></a>
            <a href="https://www.skills.sh/" target="_blank" rel="noreferrer">打开 skills.sh <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /></a>
          </Menu>
        </div>
      </div>

      {notice && (
        <OverlayStack>
          <OperationFeedback notice={notice} action={<Link to="/">查看技能库</Link>} floating dismiss={() => setNotice("")} />
        </OverlayStack>
      )}

      {searchState === "idle" && <div className="empty-state" role="status">输入至少两个字符以搜索。</div>}
      {searchState === "loading" && (
        <div className="empty-state" role="status">
          {searching ? <Loading>正在搜索技能…</Loading> : <Loading>正在加载榜单…</Loading>}
        </div>
      )}
      {searchState === "error" && (
        <div className="empty-state" role="alert">
          <strong>暂时无法加载技能</strong>
          <p>请检查网络后重试，或在 skills.sh 上浏览。</p>
          <button type="button" className="secondary" onClick={() => setRetry((value) => value + 1)}>重新加载</button>
        </div>
      )}

      {searchState === "ready" && (results.length ? (
        <>
          <table className="data-table discover-table" aria-label={searching ? "搜索结果" : "技能榜单"}>
            <thead>
              <tr>
                <th scope="col">
                  <input
                    type="checkbox"
                    aria-label="选择全部 GitHub 结果"
                    ref={(input) => { if (input) input.indeterminate = selected.size > 0 && !allSelected; }}
                    checked={allSelected}
                    disabled={!selectable.length}
                    onChange={(event) => setSelected(event.target.checked ? new Set(selectable.map((skill) => skill.id)) : new Set())}
                  />
                </th>
                <th scope="col" className="col-rank">{!searching && "排名"}</th>
                <th scope="col">Skill</th>
                <th scope="col" className="col-source">来源</th>
                <th scope="col" className="col-count">安装量</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              {results.slice(0, visibleCount).map((skill, index) => {
                const url = `https://www.skills.sh/${skill.source.includes("/") ? "" : "site/"}${skill.id.split("/").map(encodeURIComponent).join("/")}`;
                const sourceURL = isGitHubSource(skill.source) ? `https://github.com/${skill.source}` : "";
                return (
                  <tr className="data-entry" key={skill.id} data-selected={selected.has(skill.id) || undefined}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`选择 ${skill.name}`}
                        disabled={!sourceURL}
                        checked={selected.has(skill.id)}
                        onChange={(event) => {
                          const checked = event.target.checked;
                          setSelected((current) => {
                            const next = new Set(current);
                            if (checked) next.add(skill.id);
                            else next.delete(skill.id);
                            return next;
                          });
                        }}
                      />
                    </td>
                    <td className="col-rank">{!searching && <span aria-label={`排名 ${index + 1}`}>{index + 1}</span>}</td>
                    <td>
                      <a className="entry-title" href={url} target="_blank" rel="noreferrer">
                        {skill.name} <ExternalLink className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" />
                      </a>
                      <span className="mobile-meta">来源：{sourceURL ? <a href={sourceURL} target="_blank" rel="noreferrer">{skill.source}</a> : skill.source}</span>
                      <span className="discover-mobile-count">{Number(skill.installs).toLocaleString()} 次安装</span>
                    </td>
                    <td className="col-source">
                      {sourceURL ? <a className="source-kind" href={sourceURL} title={sourceURL} target="_blank" rel="noreferrer">{skill.source}</a> : <span className="source-kind">{skill.source}</span>}
                    </td>
                    <td className="col-count">{Number(skill.installs).toLocaleString()}</td>
                    <td>
                      <div className="row-controls">
                        {sourceURL ? (
                          <button type="button" className="text-button" aria-label={`导入 ${skill.name}`} onClick={() => selectSource(sourceURL, skill.id.slice(skill.source.length + 1))}>导入</button>
                        ) : (
                          <a href={url} target="_blank" rel="noreferrer" aria-label={`在 skills.sh 查看 ${skill.name}，暂不支持导入`}>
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
          {visibleCount < results.length && <div ref={loadMore} className="load-more" />}
        </>
      ) : (
        <div className="empty-state" role="status">
          <strong>没有找到匹配的技能</strong>
          <p>试试其他关键词，或前往<Link to="/">技能库</Link>导入 GitHub 仓库。</p>
          <button type="button" className="text-button" onClick={() => setQuery("")}>返回榜单</button>
        </div>
      ))}

      {source !== null && (
        <Dialog title="导入 GitHub" compact disableClose={intakeBusy} onClose={() => { setSource(null); setIntakeBusy(false); }}>
          <GitHubIntake
            initialLink={source.url}
            initialSkillId={source.skillId}
            categories={facets.categories ?? []}
            existingTags={facets.tags ?? []}
            onBusyChange={setIntakeBusy}
            onComplete={(result) => {
              libraryNavigation.revision += 1;
              setNotice(`新增 ${result.addedCount ?? 0} 项，已有 ${result.existingCount ?? 0} 项。`);
              if (!result.failures?.length) {
                setSource(null);
                setIntakeBusy(false);
                setFormKey((value) => value + 1);
              }
            }}
          />
        </Dialog>
      )}

      {replaceBatch && (
        <Dialog title="已有批量导入进度" compact onClose={() => setReplaceBatch(null)}>
          <div className="confirm-body">
            <p className="confirm-message">开始新批次会替换浏览器中保存的上次进度。可以先继续处理上次批次。</p>
            <div className="dialog-actions">
              <button type="button" className="secondary" onClick={() => { setReplaceBatch(null); setResumeBatch(true); setBatch(savedBatch!.skills); }}>继续上次批次</button>
              <button type="button" className="danger" onClick={() => { setResumeBatch(false); setBatch(replaceBatch); setReplaceBatch(null); }}>放弃上次并开始新批次</button>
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
            setFormKey((value) => value + 1);
          }}
          onComplete={() => setNotice("批量导入已更新技能库。")}
        />
      )}
    </main>
  );
}
