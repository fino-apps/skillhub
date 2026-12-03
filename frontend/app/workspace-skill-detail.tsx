import { useEffect, useMemo, useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { getWorkspaceSkill, listUserWorkspaces } from "@/generated/api-client";
import { localCandidate, message } from "./library-api";
import SkillContent from "./skill-content";
import SkillDescription from "./skill-description";
import { Failure } from "./skill-ui";
import { defaults, type WorkspaceContext } from "./workspace-state";
import WorkspaceImport from "./workspace-import";
import WorkspaceLink from "./workspace-link";
import { useDetailTabScroll } from "./use-detail-tab-scroll";
import "./skillhub.css";

type WorkspaceSkill = { name: string; description?: string; files?: string[] };
type UserWorkspace = { id: string; path: string; missing?: boolean; error?: string };

export default function WorkspaceSkillDetail() {
  const { state, setState, libraryRevision } = useOutletContext<WorkspaceContext>();
  const [params] = useSearchParams();
  const workspaceId = params.get("workspace") ?? "";
  const relative = params.get("path") ?? "";
  const workspace = state.items.find((item) => item.id === workspaceId);
  const [directory, setDirectory] = useState("");
  const importDirectories = useMemo(() => [directory], [directory]);
  const [skill, setSkill] = useState<WorkspaceSkill | null>(null);
  const [error, setError] = useState("");
  const [collecting, setCollecting] = useState(false);
  const [revision, setRevision] = useState(0);
  const [contentRevision, setContentRevision] = useState(0);
  const [retry, setRetry] = useState(0);
  const [linkTab, setLinkTab] = useState(false);
  const [linkStatus, setLinkStatus] = useState("正在检查关联…");
  const saveTabScroll = useDetailTabScroll(linkTab);

  useEffect(() => {
    if (workspace && state.selected !== workspace.id) setState((current) => ({ ...current, selected: workspace.id }));
  }, [workspace, state.selected, setState]);

  useEffect(() => {
    const controller = new AbortController();
    setDirectory(""); setSkill(null); setError("");
    setLinkTab(params.get("tab") === "versions");
    if (!workspace || !relative || relative.startsWith("/") || relative.includes("\\") || relative.split("/").some((part) => part === ".." || part === "")) {
      setError("工作区或技能路径无效，请返回工作区重新选择。");
      return () => controller.abort();
    }
    const load = async () => {
      let root = workspace.path;
      if (!root && defaults.some((item) => item.id === workspace.id)) {
        const response = await listUserWorkspaces<{ workspaces?: UserWorkspace[] }>({ sharedOnly: true }, { signal: controller.signal });
        const found = response.workspaces?.find((item) => item.id === workspace.id);
        if (!found || found.missing || found.error) throw new Error(found?.error || "技能目录不存在");
        root = found.path;
      }
      if (!root) throw new Error("工作区目录未设置");
      const fullPath = localCandidate(root, relative);
      const response = await getWorkspaceSkill<WorkspaceSkill>({ directory: fullPath }, { signal: controller.signal });
      if (!controller.signal.aborted) { setDirectory(fullPath); setSkill(response); }
    };
    void load().catch((err) => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [workspace?.id, workspace?.path, relative, retry]);

  useEffect(() => {
    if (!directory || !revision) return;
    const controller = new AbortController();
    void getWorkspaceSkill<WorkspaceSkill>({ directory }, { signal: controller.signal })
      .then(setSkill, (err) => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [directory, revision]);

  function switchTab(next: boolean) {
    if (next === linkTab) return;
    saveTabScroll();
    setLinkTab(next);
  }

  const description = skill?.description?.trim() ?? "";
  const scope = workspace?.scope === "user" ? "用户级" : "项目级";
  const skillInfo = <aside className="skill-detail-sidebar" aria-label="技能信息">
    <h2>技能信息</h2>
    <dl className="skill-facts">
      <dt className="skill-fact-primary">工作区</dt><dd className="skill-fact-primary">{workspace?.name || "工作区"} <span className="skill-info-badge">{scope}</span></dd>
      <dt>技能目录</dt><dd><code>{directory}</code></dd>
      {skill?.files && <><dt className={skill.files.length > 1 ? "skill-fact-file-count" : undefined}>文件</dt><dd className={skill.files.length > 1 ? "skill-fact-file-count" : undefined}>{skill.files.length} 个</dd></>}
    </dl>
  </aside>;

  return <main className="skillhub-shell skill-detail-shell">
    <nav className="workspace-breadcrumb" aria-label="面包屑导航"><Link to="/workspace">工作区</Link><span aria-hidden="true">/</span><Link to="/workspace">{workspace?.name || "工作区"}</Link><span aria-hidden="true">/</span><span aria-current="page">{skill?.name || "Skill"}</span></nav>
    <Failure error={error} />
    {error && <button type="button" className="secondary" onClick={() => setRetry((value) => value + 1)}>重试</button>}
    {!skill && !error && <p role="status">读取中…</p>}
    {skill && <>
      <div className="skillhub-heading skill-detail-heading"><div className="skill-identity"><h1>{skill.name}</h1>
        {description && <SkillDescription key={description} description={description} />}
      </div>{!linkTab && <div className="workspace-detail-status"><span>{linkStatus}</span><button type="button" className="skillhub-text-button" onClick={() => switchTab(true)}>查看版本</button></div>}</div>
      {!linkTab && <div className="skill-detail-compact-meta" aria-label="当前技能信息"><span>{workspace?.name || "工作区"} · {scope}</span></div>}
      <nav className="skill-tabs" aria-label="Skill 详情">
          <button type="button" aria-pressed={!linkTab} onClick={() => switchTab(false)}>内容</button>
          <button type="button" aria-pressed={linkTab} onClick={() => switchTab(true)}>版本</button>
      </nav>
      <div className={`skill-detail-layout${linkTab ? " is-versions" : ""}`}><div className="skill-detail-main">
        <div hidden={linkTab}><SkillContent key={`${directory}:${contentRevision}`} skillId="" versionId="" available description={description} workspaceDirectory={directory} sidebar={skillInfo} /></div>
        <div hidden={!linkTab}><WorkspaceLink directory={directory} revision={revision + libraryRevision} onCollect={() => setCollecting(true)} onUpdated={() => { setRevision((value) => value + 1); setContentRevision((value) => value + 1); }} onStatus={setLinkStatus} /></div>
      </div>{linkTab && skillInfo}</div>
      {collecting && <WorkspaceImport directories={importDirectories} onClose={() => setCollecting(false)} onComplete={() => setRevision((value) => value + 1)} />}
    </>}
  </main>;
}
