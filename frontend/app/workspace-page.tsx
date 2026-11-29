import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { scanProject } from "@/generated/api-client";
import { canPickDirectory, message, pickDirectory, type Candidate } from "./library-api";
import { Dialog } from "./skill-ui";
import "./skillhub.css";

type Workspace = { id: string; name: string; scope: "user" | "project"; path: string };
type WorkspaceState = { items: Workspace[]; selected: string };
const storageKey = "skillhub-workspaces-v1";
const userWorkspace: Workspace = { id: "user", name: "Codex 用户技能", scope: "user", path: "" };

function readWorkspaces(): WorkspaceState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (saved && Array.isArray(saved.items)) {
      const items: Workspace[] = saved.items.filter((item: Workspace) => item && typeof item.id === "string" && typeof item.name === "string" && typeof item.path === "string" && (item.scope === "user" || item.scope === "project"));
      if (!items.some((item) => item.id === "user")) items.unshift(userWorkspace);
      return { items, selected: items.some((item) => item.id === saved.selected) ? saved.selected : "user" };
    }
    const previous = JSON.parse(localStorage.getItem("skillhub-workspace-directories") || "{}");
    const items: Workspace[] = [{ ...userWorkspace, path: typeof previous.user === "string" ? previous.user : "" }];
    if (typeof previous.project === "string" && previous.project) items.push({ id: "legacy-project", name: "项目工作区", scope: "project", path: previous.project });
    return { items, selected: "user" };
  } catch {
    return { items: [userWorkspace], selected: "user" };
  }
}

function projectTarget(root: string) {
  const path = root.replace(/\/+$/, "");
  return path.endsWith("/.agents/skills") ? path : `${path}/.agents/skills`;
}

function isSkillDirectory(path: string) {
  const normalized = path.replace(/\/+$/, "");
  return normalized.endsWith("/.agents/skills") || normalized.endsWith("/.codex/skills");
}

export default function WorkspacePage() {
  const [state, setState] = useState(readWorkspaces);
  const [editing, setEditing] = useState<Workspace | null>(null);
  const [result, setResult] = useState<{ path: string; skills: Candidate[]; time: Date } | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [notice, setNotice] = useState("");
  const [storageError, setStorageError] = useState(false);
  const request = useRef(0);
  const selected = state.items.find((item) => item.id === state.selected) || state.items[0];
  const invalidUserPath = selected.scope === "user" && !!selected.path && !isSkillDirectory(selected.path);

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(state)); setStorageError(false); }
    catch { setStorageError(true); }
  }, [state]);

  function select(id: string) {
    if (id === state.selected && !editing) return;
    request.current += 1;
    setBusy(false);
    setResult(null);
    setFeedback("");
    setNotice("");
    setEditing(null);
    setState((previous) => ({ ...previous, selected: id }));
  }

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
    if (selected.scope === "user" || !window.confirm(`移除“${selected.name}”的工作区记录？项目目录和技能文件不会被删除。`)) return;
    request.current += 1;
    setState((previous) => ({ items: previous.items.filter((item) => item.id !== selected.id), selected: "user" }));
    setResult(null);
    setFeedback("");
    setBusy(false);
    setNotice("工作区记录已移除，文件未受影响。");
  }

  async function scan() {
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
    <p className="workspace-intro">记录并切换 Codex 用户级和项目级技能目录。切换工作区不会修改文件。</p>
    {storageError && <p className="skillhub-alert" role="alert">无法保存工作区记录，请检查浏览器存储权限。</p>}
    <div className="workspace-layout">
      <aside className="workspace-list" aria-label="工作区列表">
        <h2>用户级</h2>
        {state.items.filter((item) => item.scope === "user").map((item) => <button key={item.id} type="button" className="workspace-list-item" aria-current={item.id === selected.id ? "true" : undefined} onClick={() => select(item.id)}>{item.name}</button>)}
        <div className="workspace-list-heading"><h2>项目</h2><button type="button" className="skillhub-text-button" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: "", scope: "project", path: "" }); }}>＋ 添加</button></div>
        {state.items.filter((item) => item.scope === "project").map((item) => <button key={item.id} type="button" className="workspace-list-item" aria-current={item.id === selected.id ? "true" : undefined} onClick={() => select(item.id)}>{item.name}<small>{item.path}</small></button>)}
      </aside>
      <section className="workspace-detail" aria-label="工作区详情">
        <div className="workspace-detail-heading"><div><h2>{selected.name}</h2><p>{invalidUserPath ? "目录类型待确认" : selected.scope === "user" ? "用户级" : "项目级"} · Codex</p></div><div className="workspace-actions"><button className="secondary" type="button" onClick={() => { setFeedback(""); setEditing({ ...selected }); }}>{selected.path ? "编辑" : "设置目录"}</button>{selected.scope === "project" && <button className="secondary" type="button" onClick={remove}>移除</button>}<button type="button" disabled={busy || !selected.path || invalidUserPath} onClick={() => void scan()}>{busy ? "扫描中…" : result ? "重新扫描" : "扫描"}</button></div></div>
        <p className="workspace-target">目标目录：{selected.path ? <code>{selected.path}</code> : "尚未设置，请点击设置目录"}</p>
        {invalidUserPath && <div className="workspace-path-warning" role="status"><p>这个路径不是常见的用户级技能目录。如果它是项目根目录，请添加为项目工作区；用户级目录可设置为主目录下的 .agents/skills 或 .codex/skills。</p><button type="button" className="secondary" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: selected.path.replace(/\/+$/, "").split("/").pop() || "项目", scope: "project", path: projectTarget(selected.path) }); }}>添加为项目</button></div>}
        <p className="skillhub-hint">扫描反映此目录中的文件，不代表 Codex 已加载；支持目标目录下的技能目录符号链接。</p>
        {feedback && !editing && <p className="skillhub-alert" role="alert">{feedback}</p>}
        {notice && !editing && <p className="workspace-notice" role="status">{notice}</p>}
        {result ? <div className="workspace-results"><div className="workspace-summary"><strong>技能 · {result.skills.length}</strong><span>扫描于 {result.time.toLocaleString("zh-CN")}</span></div>
          {result.skills.length ? <div className="workspace-table-wrap" tabIndex={0} aria-label="技能列表"><table className="skillhub-table"><thead><tr><th scope="col">技能</th><th scope="col">目录</th><th scope="col">描述</th></tr></thead><tbody>{result.skills.map((skill) => <tr className="skillhub-entry" key={skill.path}><td><strong>{skill.name}</strong></td><td><code>{skill.path || "."}</code></td><td>{skill.description || "—"}</td></tr>)}</tbody></table></div> : <div className="skillhub-empty"><strong>目录中没有发现技能</strong><p>确认目录中包含带有效 SKILL.md 的技能后重新扫描。</p></div>}
        </div> : !invalidUserPath && <div className="skillhub-empty"><strong>{selected.path ? "扫描当前工作区" : "设置目标目录"}</strong><p>{selected.path ? "扫描后查看目标目录中实际保存的技能。" : "设置 Codex 技能目录后即可扫描。"}</p></div>}
        <p className="skillhub-hint">版本部署和部署记录尚未接入。可先在<Link to="/">技能库</Link>中查看、导出已保存版本。</p>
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
