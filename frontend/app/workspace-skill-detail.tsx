import { useEffect, useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { getWorkspaceSkill, importSkill, listUserWorkspaces } from "@/generated/api-client";
import { localCandidate, libraryNavigation, message, type ImportResult } from "./library-api";
import SkillContent from "./skill-content";
import { Failure } from "./skill-ui";
import { defaults, type WorkspaceContext } from "./workspace-state";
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
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (workspace && state.selected !== workspace.id) setState((current) => ({ ...current, selected: workspace.id }));
  }, [workspace, state.selected, setState]);

  useEffect(() => {
    const controller = new AbortController();
    setDirectory(""); setSkill(null); setError(""); setNotice("");
    if (!workspace || !relative || relative.startsWith("/") || relative.includes("\\") || relative.split("/").some((part) => part === ".." || part === "")) {
      setError("工作区或技能路径无效，请返回工作区重新选择。");
      return () => controller.abort();
    }
    const load = async () => {
      let root = workspace.path;
      if (defaults.some((item) => item.id === workspace.id)) {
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

  async function addToLibrary() {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await importSkill<ImportResult>({ skillPaths: [directory] });
      if (result.failures?.length) throw new Error(result.failures.map((item) => item.message).join("；"));
      libraryNavigation.revision += 1;
      setNotice(result.addedCount ? "已收录到技能库。" : "技能库中已有相同来源的技能。 ");
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }

  return <main className="skillhub-shell skill-detail-shell">
    <nav className="workspace-breadcrumb" aria-label="面包屑导航"><Link to="/workspace">工作区</Link><span aria-hidden="true">/</span><Link to="/workspace">{workspace?.name || "工作区"}</Link><span aria-hidden="true">/</span><span aria-current="page">{skill?.name || "Skill"}</span></nav>
    <Failure error={error} />
    {!skill && !error && <p role="status">读取中…</p>}
    {skill && <>
      <div className="skillhub-heading skill-detail-heading"><div className="skill-identity"><h1>{skill.name}</h1>{skill.description && <p className="skill-detail-purpose">{skill.description}</p>}</div><div className="library-actions"><button type="button" disabled={busy} onClick={() => void addToLibrary()}>{busy ? "收录中…" : "收录到技能库"}</button></div></div>
      <div className="skill-detail-meta"><span>{workspace?.scope === "user" ? "用户级" : "项目级"} · <code>{directory}</code></span></div>
      {notice && <p className="workspace-notice" role="status">{notice}</p>}
      <nav className="skill-tabs" aria-label="Skill 详情"><button type="button" aria-pressed="true">内容</button></nav>
      <SkillContent key={directory} skillId="" versionId="" skillName={skill.name} available description={skill.description ?? ""} workspaceDirectory={directory} />
    </>}
  </main>;
}
