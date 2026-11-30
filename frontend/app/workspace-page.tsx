import { useEffect, useState, type FormEvent } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { defaults, workspaceNavigation, type Workspace, type WorkspaceContext } from "./workspace-state";
import { listUserWorkspaces, scanProject } from "@/generated/api-client";
import { canPickDirectory, localCandidate, message, pickDirectory, type Candidate } from "./library-api";
import { Dialog } from "./skill-ui";
import WorkspaceImport from "./workspace-import";
import "./skillhub.css";

type UserResult = { id: string; name: string; path: string; skills?: Candidate[]; missing?: boolean; error?: string };

function projectTarget(root: string) {
  const path = root.replace(/\/+$/, "");
  return path.endsWith("/.agents/skills") ? path : `${path}/.agents/skills`;
}

function isSkillDirectory(path: string) {
  const normalized = path.replace(/\/+$/, "");
  return normalized.endsWith("/.agents/skills") || normalized.endsWith("/.codex/skills");
}

export default function WorkspacePage() {
  const { state, setState, storageError } = useOutletContext<WorkspaceContext>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [editing, setEditing] = useState<Workspace | null>(null);
  const [result, setResult] = useState<{ path: string; skills: Candidate[]; time: Date } | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [notice, setNotice] = useState("");
  const [userResults, setUserResults] = useState<UserResult[]>([]);
  const [userLoading, setUserLoading] = useState(true);
  const [userError, setUserError] = useState("");
  const [userRevision, setUserRevision] = useState(0);
  const [projectRevision, setProjectRevision] = useState(0);
  const selected = state.items.find((item) => item.id === state.selected) || state.items[0];
  const defaultResult = userResults.find((item) => item.id === selected.id);
  const builtIn = defaults.some((item) => item.id === selected.id);
  const customClaude = selected.id === "user-claude" && !!selected.path;
  const defaultWorkspace = builtIn && !customClaude;
  const selectedPath = defaultWorkspace ? defaultResult?.path || "" : selected.path;
  const invalidUserPath = selected.scope === "user" && !builtIn && !!selected.path && !isSkillDirectory(selected.path);

  useEffect(() => {
    const controller = new AbortController();
    setUserLoading(true);
    setUserError("");
    listUserWorkspaces<{ workspaces?: UserResult[] }>({}, { signal: controller.signal }).then((response) => {
      if (!controller.signal.aborted) setUserResults(response.workspaces ?? []);
    }).catch((error) => {
      if (!controller.signal.aborted) setUserError(`无法扫描默认目录：${message(error)}`);
    }).finally(() => { if (!controller.signal.aborted) setUserLoading(false); });
    return () => controller.abort();
  }, [userRevision]);

  useEffect(() => {
    setBusy(false);
    setResult(null);
    setFeedback("");
    setNotice("");
    setEditing(null);
  }, [state.selected]);

  useEffect(() => {
    if (defaultWorkspace || !selected.path || invalidUserPath) { setBusy(false); return; }
    const controller = new AbortController();
    setBusy(true);
    setFeedback("");
    scanProject<{ skills?: Candidate[] }>({ projectPath: selected.path }, { signal: controller.signal }).then((response) => {
      if (!controller.signal.aborted) setResult({ path: selected.path, skills: response.skills ?? [], time: new Date() });
    }).catch((error) => {
      if (!controller.signal.aborted) setFeedback(`扫描失败：${message(error)}。请检查目录是否存在及访问权限。`);
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [selected.id, selected.path, defaultWorkspace, invalidUserPath, projectRevision]);

  useEffect(() => {
    if (searchParams.get("add") !== "project") return;
    setEditing({ id: crypto.randomUUID(), name: "", scope: "project", path: "" });
    setSearchParams((previous) => { const next = new URLSearchParams(previous); next.delete("add"); return next; }, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (workspaceNavigation.workspaceId !== selected.id) return;
    if (defaultWorkspace ? !defaultResult : result?.path !== selected.path) return;
    window.scrollTo(0, workspaceNavigation.scroll);
    workspaceNavigation.workspaceId = "";
  }, [selected.id, selected.path, defaultWorkspace, defaultResult, result]);

  async function chooseDirectory() {
    if (!editing) return;
    setFeedback("");
    try {
      const selectedPath = await pickDirectory();
      if (selectedPath) setEditing((current) => current?.id === editing.id ? { ...current, path: current.scope === "project" ? projectTarget(selectedPath) : selectedPath.replace(/\/+$/, "") || "/" } : current);
    } catch (error) {
      setFeedback(message(error));
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const path = editing.path.trim().replace(/\/+$/, "") || "/";
    const item = { ...editing, name: editing.name.trim(), path: editing.scope === "project" ? projectTarget(path) : path };
    if (!item.name || !editing.path.trim().startsWith("/")) {
      setFeedback("请填写名称和绝对路径。");
      return;
    }
    if (item.scope === "user" && item.id !== "user-claude" && !isSkillDirectory(item.path)) {
      setFeedback("用户级目录可选择主目录下的 .agents/skills 或 .codex/skills。项目根目录请添加到项目工作区。");
      return;
    }
    if (state.items.some((other) => other.id !== item.id && other.path === item.path)) {
      setFeedback("此目标目录已添加到工作区。");
      return;
    }
    setState((previous) => ({ items: previous.items.some((other) => other.id === item.id) ? previous.items.map((other) => other.id === item.id ? item : other) : [...previous.items, item], selected: item.id }));
    if (item.id !== selected.id || item.path !== selected.path) setResult(null);
    setFeedback("");
    setEditing(null);
    setNotice("工作区已保存。");
  }

  function remove() {
    if (builtIn || !window.confirm(`移除“${selected.name}”的工作区记录？目录和技能文件不会被删除。`)) return;
    setState((previous) => ({ items: previous.items.filter((item) => item.id !== selected.id), selected: defaults[0].id }));
    setResult(null);
    setFeedback("");
    setBusy(false);
    setNotice("工作区记录已移除，文件未受影响。");
  }

  function scan() {
    if (defaultWorkspace) { setUserRevision((value) => value + 1); return; }
    setNotice("");
    setProjectRevision((value) => value + 1);
  }

  return <main className="skillhub-shell workspace-shell">
    <h1 className="library-heading">工作区</h1>
    {storageError && <p className="skillhub-alert" role="alert">无法保存工作区记录，请检查浏览器存储权限。</p>}
    <div className="workspace-mobile-switch">
      <label>工作区<select value={state.selected} onChange={(event) => setState((previous) => ({ ...previous, selected: event.target.value }))}>
        <optgroup label="用户级">{state.items.filter((item) => item.scope === "user").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>
        <optgroup label="项目">{state.items.filter((item) => item.scope === "project").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>
      </select></label>
      <button type="button" className="secondary" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: "", scope: "project", path: "" }); }}>添加项目</button>
    </div>
    <div className="workspace-layout">
      <section className="workspace-detail" aria-label="工作区详情">
        <div className="workspace-detail-heading"><nav className="workspace-breadcrumb" aria-label="面包屑导航"><span>工作区</span><span aria-hidden="true">/</span><span aria-current="page">{selected.name}</span></nav><div className="workspace-actions">{(!builtIn || selected.id === "user-claude") && <button className="secondary" type="button" onClick={() => { setFeedback(""); setEditing({ ...selected, path: selectedPath }); }}>{selected.id === "user-claude" ? "更改扫描目录" : selected.path ? "编辑" : "设置目录"}</button>}{customClaude && <button className="secondary" type="button" onClick={() => { setState((previous) => ({ ...previous, items: previous.items.map((item) => item.id === selected.id ? { ...item, path: "" } : item) })); setResult(null); setFeedback(""); setUserRevision((value) => value + 1); setNotice("已恢复默认扫描目录。"); }}>恢复默认</button>}{!builtIn && <button className="secondary" type="button" onClick={remove}>移除</button>}<button type="button" disabled={busy || (defaultWorkspace ? userLoading : !selected.path || invalidUserPath)} onClick={() => void scan()}>{busy || (defaultWorkspace && userLoading) ? "扫描中…" : defaultWorkspace || result ? "重新扫描" : "扫描"}</button></div></div>
        <p className="workspace-target">目标目录{selected.id === "user-claude" ? customClaude ? "（用户指定）" : "（默认）" : ""}：{selectedPath ? <code>{selectedPath}</code> : defaultWorkspace ? userError ? "无法获取目录" : "正在获取目录" : "尚未设置，请点击设置目录"}</p>
        {selected.id === "user-claude" && <p className="skillhub-hint">扫描后端所在环境的目录；扫描结果不能确认 Claude 已加载，也不会修改 Claude 配置。</p>}
        {invalidUserPath && <div className="workspace-path-warning" role="status"><p>这个路径不是常见的用户级技能目录。如果它是项目根目录，请添加为项目工作区；用户级目录可设置为主目录下的 .agents/skills 或 .codex/skills。</p><button type="button" className="secondary" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: selected.path.replace(/\/+$/, "").split("/").pop() || "项目", scope: "project", path: projectTarget(selected.path) }); }}>添加为项目</button></div>}
        {feedback && !editing && <p className="skillhub-alert" role="alert">{feedback}</p>}
        {notice && !editing && <p className="workspace-notice" role="status">{notice}</p>}
        {defaultWorkspace && userError && <p className="skillhub-alert" role="alert">{userError}</p>}
        {defaultWorkspace && defaultResult?.missing && <div className="skillhub-empty"><strong>目录不存在</strong><p>该工具的用户技能目录尚未创建；不会自动创建目录。</p></div>}
        {defaultWorkspace && defaultResult?.error && <p className="skillhub-alert" role="alert">{defaultResult.error}</p>}
        {defaultWorkspace && defaultResult && !defaultResult.missing && !defaultResult.error && <div className="workspace-results"><div className="workspace-summary"><strong>技能 · {defaultResult.skills?.length ?? 0}</strong></div><SkillList key={selected.id} skills={defaultResult.skills ?? []} root={defaultResult.path} workspaceId={selected.id} /></div>}
        {!defaultWorkspace && result?.path === selected.path ? <div className="workspace-results"><div className="workspace-summary"><strong>技能 · {result.skills.length}</strong><span>扫描于 {result.time.toLocaleString("zh-CN")}</span></div>
          <SkillList key={selected.id} skills={result.skills} root={result.path} workspaceId={selected.id} />
        </div> : !defaultWorkspace && !invalidUserPath && !feedback && <div className="skillhub-empty"><strong>{busy ? "正在扫描…" : selected.path ? "准备扫描工作区" : "设置目标目录"}</strong>{!busy && !selected.path && <p>设置技能目录后即可扫描。</p>}</div>}
      </section>
    </div>
    {editing && <Dialog title={state.items.some((item) => item.id === editing.id) ? "编辑工作区" : "添加项目"} compact onClose={() => { setEditing(null); setFeedback(""); }}><form onSubmit={save} className="workspace-editor-form">
      {editing.id !== "user-claude" && <label>名称<input autoFocus value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} required /></label>}
      <label>技能目录<input value={editing.path} onChange={(event) => setEditing({ ...editing, path: event.target.value })} placeholder={editing.id === "user-claude" ? "/Users/用户名/.claude/skills" : editing.scope === "user" ? "/Users/用户名/.agents/skills" : "/项目路径/.agents/skills"} required /></label>
      <p className="skillhub-hint">{editing.id === "user-claude" ? "选择或填写技能目录本身，路径位于后端所在环境。" : editing.scope === "project" ? "选择或填写项目根目录会使用其中的 .agents/skills，也可以直接填写技能目录。" : "选择或填写用户主目录下的 .agents/skills 或 .codex/skills；项目目录请添加到项目工作区。"}目录需要已经存在。</p>
      {feedback && <p className="skillhub-alert" role="alert">{feedback}</p>}
      <div className="workspace-actions">{canPickDirectory && <button type="button" className="secondary" onClick={() => void chooseDirectory()}>{editing.scope === "project" ? "选择项目" : "选择目录"}</button>}<button type="button" className="secondary" onClick={() => { setEditing(null); setFeedback(""); }}>取消</button><button type="submit">保存</button></div>
    </form></Dialog>}
  </main>;
}

function SkillList({ skills, root, workspaceId }: { skills: Candidate[]; root: string; workspaceId: string }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [collecting, setCollecting] = useState<string[] | null>(null);
  if (!skills.length) return <div className="skillhub-empty"><strong>目录中没有发现技能</strong><p>确认目录中包含带有效 SKILL.md 的技能后重新扫描。</p></div>;
  return <>
    {selected.length > 0 && <div className="workspace-collect-bar"><span>已选 {selected.length} 项</span><button type="button" className="secondary" onClick={() => setCollecting(selected.map((path) => localCandidate(root, path)))}>收录所选</button></div>}
    <div className="workspace-table-wrap" tabIndex={0} aria-label="技能列表"><table className="skillhub-table library-table workspace-skill-table"><thead><tr><th scope="col"><span className="sr-only">选择</span></th><th scope="col">Skill / 用途</th><th scope="col">目录</th><th scope="col">操作</th></tr></thead><tbody>{skills.map((skill) => {
      const path = skill.path || ".";
      const query = new URLSearchParams({ workspace: workspaceId, path });
      return <tr className="skillhub-entry" key={path}><td><input type="checkbox" aria-label={`选择 ${skill.name}`} checked={selected.includes(path)} disabled={selected.length >= 100 && !selected.includes(path)} onChange={(event) => { const checked = event.target.checked; setSelected((previous) => checked ? [...previous, path] : previous.filter((item) => item !== path)); }} /></td><td><Link className="library-name" to={`/workspace/skill?${query}`} onClick={() => { workspaceNavigation.workspaceId = workspaceId; workspaceNavigation.scroll = window.scrollY; }}>{skill.name}</Link>{skill.description && <span className="library-purpose" title={skill.description}>{skill.description}</span>}</td><td><code>{path}</code></td><td><Link className="skillhub-text-button" to={`/workspace/skill?${query}`} onClick={() => { workspaceNavigation.workspaceId = workspaceId; workspaceNavigation.scroll = window.scrollY; }}>管理</Link></td></tr>;
    })}</tbody></table></div>
    {collecting && <WorkspaceImport directories={collecting} onClose={() => setCollecting(null)} onComplete={(completed) => setSelected((previous) => previous.filter((path) => !completed.includes(localCandidate(root, path))))} />}
  </>;
}
