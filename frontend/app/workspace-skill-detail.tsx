import { useEffect, useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { getWorkspaceSkill, listUserWorkspaces } from "@/generated/api-client";
import { localCandidate, message } from "./library-api";
import SkillContent from "./skill-content";
import { Failure } from "./skill-ui";
import { defaults, type WorkspaceContext } from "./workspace-state";
import WorkspaceImport from "./workspace-import";
import WorkspaceLink from "./workspace-link";
import "./skillhub.css";

type WorkspaceSkill = { name: string; description?: string; files?: string[] };
type UserWorkspace = { id: string; path: string; missing?: boolean; error?: string };

export default function WorkspaceSkillDetail() {
  const { state, setState } = useOutletContext<WorkspaceContext>();
  const [params] = useSearchParams();
  const workspaceId = params.get("workspace") ?? "";
  const relative = params.get("path") ?? "";
  const workspace = state.items.find((item) => item.id === workspaceId);
  const [directory, setDirectory] = useState("");
  const [skill, setSkill] = useState<WorkspaceSkill | null>(null);
  const [error, setError] = useState("");
  const [collecting, setCollecting] = useState(false);
  const [revision, setRevision] = useState(0);
  const [linkTab, setLinkTab] = useState(false);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);

  useEffect(() => {
    if (workspace && state.selected !== workspace.id) setState((current) => ({ ...current, selected: workspace.id }));
  }, [workspace, state.selected, setState]);

  useEffect(() => {
    const controller = new AbortController();
    setDirectory(""); setSkill(null); setError("");
    setLinkTab(false); setDescriptionExpanded(false);
    if (!workspace || !relative || relative.startsWith("/") || relative.includes("\\") || relative.split("/").some((part) => part === ".." || part === "")) {
      setError("工作区或技能路径无效，请返回工作区重新选择。");
      return () => controller.abort();
    }
    const load = async () => {
      let root = workspace.path;
      if (!root && defaults.some((item) => item.id === workspace.id)) {
        const response = await listUserWorkspaces<{ workspaces?: UserWorkspace[] }>({}, { signal: controller.signal });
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
  }, [workspace?.id, workspace?.path, relative]);

  const description = skill?.description?.trim() ?? "";
  const scope = workspace?.scope === "user" ? "用户级" : "项目级";
  const skillInfo = <aside className="skill-detail-sidebar" aria-label="技能信息">
    <h2>技能信息</h2>
    <dl className="skill-facts">
      <dt>工作区</dt><dd>{workspace?.name || "工作区"} · {scope}</dd>
      <dt>技能目录</dt><dd><code>{directory}</code></dd>
    </dl>
  </aside>;

  return <main className="skillhub-shell skill-detail-shell">
    <nav className="workspace-breadcrumb" aria-label="面包屑导航"><Link to="/workspace">工作区</Link><span aria-hidden="true">/</span><Link to="/workspace">{workspace?.name || "工作区"}</Link><span aria-hidden="true">/</span><span aria-current="page">{skill?.name || "Skill"}</span></nav>
    <Failure error={error} />
    {!skill && !error && <p role="status">读取中…</p>}
    {skill && <>
      <div className="skillhub-heading skill-detail-heading"><div className="skill-identity"><h1>{skill.name}</h1>
        {description && <><p className={`skill-detail-purpose${description.length > 240 && !descriptionExpanded ? " is-collapsed" : ""}`}>{description}</p>
          {description.length > 240 && <button type="button" className="skillhub-text-button skill-description-toggle" aria-expanded={descriptionExpanded}
            onClick={() => setDescriptionExpanded((expanded) => !expanded)}>{descriptionExpanded ? "收起简介" : "展开简介"}</button>}</>}
      </div></div>
      <div className="skill-detail-compact-meta" aria-label="当前技能信息"><span>{workspace?.name || "工作区"} · {scope}</span></div>
      <div className="skill-detail-main">
        <nav className="skill-tabs" aria-label="Skill 详情">
          <button type="button" aria-pressed={!linkTab} onClick={() => setLinkTab(false)}>内容</button>
          <button type="button" aria-pressed={linkTab} onClick={() => setLinkTab(true)}>技能库关联</button>
        </nav>
        {!linkTab && <SkillContent key={`${directory}:${revision}`} skillId="" versionId="" available description={description} workspaceDirectory={directory} sidebar={skillInfo} />}
        {linkTab && <><WorkspaceLink directory={directory} revision={revision} onCollect={() => setCollecting(true)} onUpdated={() => setRevision((value) => value + 1)} />{skillInfo}</>}
      </div>
      {collecting && <WorkspaceImport directories={[directory]} onClose={() => setCollecting(false)} onComplete={() => setRevision((value) => value + 1)} />}
    </>}
  </main>;
}
