import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { listDiscovery, listFacets, searchDiscovery } from "@/generated/api-client";
import GitHubIntake from "./github-intake";
import { libraryNavigation, type Facets } from "./library-api";
import "./skillhub.css";

type DiscoverySkill = { id: string; name: string; source: string; installs: string | number };

export default function DiscoverPage() {
  const [facets, setFacets] = useState<Facets>({});
  const [formKey, setFormKey] = useState(0);
  const [notice, setNotice] = useState("");
  const [source, setSource] = useState("");
  const [query, setQuery] = useState("");
  const intakeRef = useRef<HTMLElement>(null);
  const [board, setBoard] = useState("all-time");
  const [retry, setRetry] = useState(0);
  const [visibleCount, setVisibleCount] = useState(30);
  const [results, setResults] = useState<DiscoverySkill[]>([]);
  const [searchState, setSearchState] = useState<"idle" | "loading" | "ready" | "error">("idle");

  useEffect(() => {
    const text = query.trim();
    if (text.length === 1) { setResults([]); setSearchState("idle"); return; }
    const controller = new AbortController();
    setResults([]);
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

  function selectSource(url: string) {
    setSource(url);
    setNotice("");
    setFormKey((value) => value + 1);
    intakeRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return <main className="skillhub-shell discover-shell">
    <div className="skillhub-heading"><h1>发现</h1></div>
    <p className="discover-intro">探索适合你的 Agent 技能，预览后收录到技能库。</p>
    <nav className="discover-site-nav" aria-label="skills.sh 网站栏目">
      <span>在 skills.sh 查看</span>
      {[
        ["主题", "https://www.skills.sh/topic"],
        ["官方技能", "https://www.skills.sh/official"],
        ["技能包", "https://www.skills.sh/packs"],
        ["安全审计", "https://www.skills.sh/audits"],
      ].map(([label, url]) => <a key={url} href={url} target="_blank" rel="noreferrer">{label} ↗</a>)}
    </nav>
    <section className="discover-directory" aria-labelledby="discover-directory-heading">
      <label className="skillhub-search discover-search">
        <span aria-hidden="true">⌕</span><span className="sr-only">搜索 skills.sh</span>
        <input type="search" placeholder="搜索 skills.sh 技能" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="discover-directory-heading">
        <div><h2 id="discover-directory-heading">{query.trim() ? "搜索结果" : "技能榜单"}</h2><p>来自 skills.sh，选择 GitHub 仓库后可预览收录</p></div>
        <a href="https://www.skills.sh/" target="_blank" rel="noreferrer">浏览 skills.sh ↗</a>
      </div>
      {!query.trim() && <div className="discover-tabs" role="group" aria-label="选择榜单">
        {[["all-time", "总榜"], ["trending", "趋势榜"], ["hot", "热门榜"]].map(([value, label]) =>
          <button key={value} type="button" className="secondary" aria-pressed={board === value} onClick={() => setBoard(value)}>{label}</button>)}
      </div>}
      {searchState === "idle" && <p className="skillhub-empty">输入至少两个字符，搜索 skills.sh 技能。</p>}
      {searchState === "loading" && <p className="skillhub-empty" role="status">正在加载 skills.sh…</p>}
      {searchState === "error" && <p className="skillhub-empty" role="alert">加载失败，请检查网络或打开 skills.sh 浏览。 <button type="button" className="skillhub-text-button" onClick={() => setRetry((value) => value + 1)}>重试</button></p>}
      {searchState === "ready" && (results.length ? <ul className="discover-list">
        {results.slice(0, visibleCount).map((skill, index) => <li className="discover-item" key={skill.id}>
          {!query.trim() && <span className="discover-rank" aria-label={`排名 ${index + 1}`}>{index + 1}</span>}
          <div className="discover-item-copy"><a href={`https://www.skills.sh/${skill.source.includes("/") ? "" : "site/"}${skill.id.split("/").map(encodeURIComponent).join("/")}`} target="_blank" rel="noreferrer">{skill.name}</a>
            <span>{skill.source}</span><p>{Number(skill.installs).toLocaleString()} 次安装</p></div>
          {/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(skill.source) && <button type="button" className="secondary" onClick={() => selectSource(`https://github.com/${skill.source}`)}>选择仓库</button>}
        </li>)}
      </ul> : <p className="skillhub-empty" role="status">没有找到匹配的技能。试试其他关键词。</p>)}
      {searchState === "ready" && visibleCount < results.length && <button className="secondary skillhub-more" type="button" onClick={() => setVisibleCount((value) => value + 30)}>加载更多</button>}
    </section>
    <section ref={intakeRef} className="discover-section" aria-labelledby="discover-github-heading">
      <h2 id="discover-github-heading">从 GitHub 收录</h2>
      <p>输入仓库或技能目录链接，扫描并预览内容后收录到技能库。</p>
      {notice && <p role="status">{notice} <Link to="/">查看技能库</Link></p>}
      <GitHubIntake key={formKey} initialLink={source} categories={facets.categories ?? []} existingTags={facets.tags ?? []} onComplete={(result) => {
        libraryNavigation.revision += 1;
        setNotice(`新增 ${result.addedCount ?? 0} 项，已有 ${result.existingCount ?? 0} 项。`);
        if (!result.failures?.length) { setSource(""); setFormKey((value) => value + 1); }
      }} />
    </section>
    <section className="discover-sources" aria-labelledby="discover-sources-heading">
      <h2 id="discover-sources-heading">推荐来源</h2>
      <p>选择仓库填入链接，扫描后查看可收录的技能。</p>
      {[
        { name: "Vercel Agent Skills", url: "https://github.com/vercel-labs/agent-skills", description: "前端开发、部署与界面设计相关技能" },
        { name: "Anthropic Skills", url: "https://github.com/anthropics/skills", description: "文档、设计与开发相关技能" },
      ].map((item) => <div className="discover-source" key={item.url}>
        <div><strong>{item.name}</strong><p>{item.description}</p><span>{item.url.replace("https://github.com/", "")}</span></div>
        <button type="button" className="secondary" onClick={() => selectSource(item.url)}>选择来源</button>
      </div>)}
    </section>
  </main>;
}
