import { useEffect, useRef, useState, type FormEvent } from "react";
import { useOutletContext, useSearchParams } from "react-router-dom";
import { defaults, type Workspace, type WorkspaceContext } from "./workspace-state";
import { listUserWorkspaces, scanProject } from "@/generated/api-client";
import { canPickDirectory, message, pickDirectory, type Candidate } from "./library-api";
import { Dialog } from "./skill-ui";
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
  const request = useRef(0);
  const selected = state.items.find((item) => item.id === state.selected) || state.items[0];
  const defaultResult = userResults.find((item) => item.id === selected.id);
  const defaultWorkspace = defaults.some((item) => item.id === selected.id);
  const selectedPath = defaultWorkspace ? defaultResult?.path || "" : selected.path;
  const invalidUserPath = selected.scope === "user" && !defaultWorkspace && !!selected.path && !isSkillDirectory(selected.path);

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
    request.current += 1;
    setBusy(false);
    setResult(null);
    setFeedback("");
    setNotice("");
    setEditing(null);
  }, [state.selected]);

  useEffect(() => {
    if (searchParams.get("add") !== "project") return;
    setEditing({ id: crypto.randomUUID(), name: "", scope: "project", path: "" });
    setSearchParams((previous) => { const next = new URLSearchParams(previous); next.delete("add"); return next; }, { replace: true });
  }, [searchParams, setSearchParams]);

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
    if (item.scope === "user" && !isSkillDirectory(item.path)) {
      setFeedback("用户级目录可选择主目录下的 .agents/skills 或 .codex/skills。项目根目录请添加到项目工作区。");
      return;
    }
    if (state.items.some((other) => other.id !== item.id && other.path === item.path)) {
      setFeedback("此目标目录已添加到工作区。");
      return;
    }
    setState((previous) => ({ items: previous.items.some((other) => other.id === item.id) ? previous.items.map((other) => other.id === item.id ? item : other) : [...previous.items, item], selected: item.id }));
    request.current += 1;
    setResult(null);
    setBusy(false);
    setFeedback("");
    setEditing(null);
    setNotice("工作区已保存。");
  }

  function remove() {
    if (defaultWorkspace || !window.confirm(`移除“${selected.name}”的工作区记录？目录和技能文件不会被删除。`)) return;
    request.current += 1;
    setState((previous) => ({ items: previous.items.filter((item) => item.id !== selected.id), selected: defaults[0].id }));
    setResult(null);
    setFeedback("");
    setBusy(false);
    setNotice("工作区记录已移除，文件未受影响。");
  }

  async function scan() {
    if (defaultWorkspace) { setUserRevision((value) => value + 1); return; }
    if (!selected.path) return;
    const current = ++request.current;
    setBusy(true);
    setFeedback("");
    setNotice("");
    try {
      const response = await scanProject<{ skills?: Candidate[] }>({ projectPath: selected.path });
      if (current === request.current) setResult({ path: selected.path, skills: response.skills ?? [], time: new Date() });
    } catch (error) {
      if (current === request.current) setFeedback(`扫描失败：${message(error)}。请检查目录是否存在及访问权限。`);
    } finally {
      if (current === request.current) setBusy(false);
    }
  }

  return <main className="skillhub-shell workspace-shell">
    <div className="skillhub-heading"><h1>工作区</h1></div>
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
        <div className="workspace-detail-heading"><div><h2>{selected.name}</h2><p>{invalidUserPath ? "目录类型待确认" : selected.scope === "user" ? "用户级" : "项目级"}</p></div><div className="workspace-actions">{!defaultWorkspace && <button className="secondary" type="button" onClick={() => { setFeedback(""); setEditing({ ...selected }); }}>{selected.path ? "编辑" : "设置目录"}</button>}{!defaultWorkspace && <button className="secondary" type="button" onClick={remove}>移除</button>}<button type="button" disabled={busy || (defaultWorkspace ? userLoading : !selected.path || invalidUserPath)} onClick={() => void scan()}>{busy || (defaultWorkspace && userLoading) ? "扫描中…" : defaultWorkspace || result ? "重新扫描" : "扫描"}</button></div></div>
        <p className="workspace-target">目标目录：{selectedPath ? <code>{selectedPath}</code> : defaultWorkspace ? userError ? "无法获取目录" : "正在获取目录" : "尚未设置，请点击设置目录"}</p>
        {invalidUserPath && <div className="workspace-path-warning" role="status"><p>这个路径不是常见的用户级技能目录。如果它是项目根目录，请添加为项目工作区；用户级目录可设置为主目录下的 .agents/skills 或 .codex/skills。</p><button type="button" className="secondary" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: selected.path.replace(/\/+$/, "").split("/").pop() || "项目", scope: "project", path: projectTarget(selected.path) }); }}>添加为项目</button></div>}
        {feedback && !editing && <p className="skillhub-alert" role="alert">{feedback}</p>}
        {notice && !editing && <p className="workspace-notice" role="status">{notice}</p>}
        {defaultWorkspace && userError && <p className="skillhub-alert" role="alert">{userError}</p>}
        {defaultWorkspace && defaultResult?.missing && <div className="skillhub-empty"><strong>目录不存在</strong><p>该工具的用户技能目录尚未创建；不会自动创建目录。</p></div>}
        {defaultWorkspace && defaultResult?.error && <p className="skillhub-alert" role="alert">{defaultResult.error}</p>}
        {defaultWorkspace && defaultResult && !defaultResult.missing && !defaultResult.error && <div className="workspace-results"><div className="workspace-summary"><strong>技能 · {defaultResult.skills?.length ?? 0}</strong></div><SkillList skills={defaultResult.skills ?? []} /></div>}
        {!defaultWorkspace && result ? <div className="workspace-results"><div className="workspace-summary"><strong>技能 · {result.skills.length}</strong><span>扫描于 {result.time.toLocaleString("zh-CN")}</span></div>
          <SkillList skills={result.skills} />
        </div> : !defaultWorkspace && !invalidUserPath && <div className="skillhub-empty"><strong>{selected.path ? "扫描当前工作区" : "设置目标目录"}</strong><p>{selected.path ? "扫描后查看目标目录中实际保存的技能。" : "设置 Codex 技能目录后即可扫描。"}</p></div>}
      </section>
    </div>
    {editing && <Dialog title={state.items.some((item) => item.id === editing.id) ? "编辑工作区" : "添加项目"} compact onClose={() => { setEditing(null); setFeedback(""); }}><form onSubmit={save} className="workspace-editor-form">
      <label>名称<input autoFocus value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} required /></label>
      <label>技能目录<input value={editing.path} onChange={(event) => setEditing({ ...editing, path: event.target.value })} placeholder={editing.scope === "user" ? "/Users/用户名/.agents/skills" : "/项目路径/.agents/skills"} required /></label>
      <p className="skillhub-hint">{editing.scope === "project" ? "选择或填写项目根目录会使用其中的 .agents/skills，也可以直接填写技能目录。" : "选择或填写用户主目录下的 .agents/skills 或 .codex/skills；项目目录请添加到项目工作区。"}目录需要已经存在。</p>
      {feedback && <p className="skillhub-alert" role="alert">{feedback}</p>}
      <div className="workspace-actions">{canPickDirectory && <button type="button" className="secondary" onClick={() => void chooseDirectory()}>{editing.scope === "project" ? "选择项目" : "选择目录"}</button>}<button type="button" className="secondary" onClick={() => { setEditing(null); setFeedback(""); }}>取消</button><button type="submit">保存</button></div>
    </form></Dialog>}
  </main>;
}

function SkillList({ skills }: { skills: Candidate[] }) {
  if (!skills.length) return <div className="skillhub-empty"><strong>目录中没有发现技能</strong><p>确认目录中包含带有效 SKILL.md 的技能后重新扫描。</p></div>;
  return <div className="workspace-table-wrap" tabIndex={0} aria-label="技能列表"><table className="skillhub-table"><thead><tr><th scope="col">技能</th><th scope="col">目录</th><th scope="col">描述</th></tr></thead><tbody>{skills.map((skill) => <tr className="skillhub-entry" key={skill.path}><td><strong>{skill.name}</strong></td><td><code>{skill.path || "."}</code></td><td>{skill.description || "—"}</td></tr>)}</tbody></table></div>;
}
