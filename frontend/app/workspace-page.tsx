import { Loading } from "./loading";
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { FolderPlus, Search, SlidersHorizontal } from "lucide-react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { defaults, workspaceNavigation, type Workspace, type WorkspaceContext } from "./workspace-state";
import { listUserWorkspaces, manageWorkspaceSkill, scanProject } from "@/generated/api-client";
import { canPickDirectory, localCandidate, message, pickDirectory, type Candidate } from "./library-api";
import { Dialog } from "./skill-ui";
import WorkspaceImport from "./workspace-import";
import { WorkspaceAdd, WorkspaceSkillActions, WorkspaceTrash } from "./workspace-manage";
import { findUserPreset, userPresets } from "./workspace-presets";
import { ProjectIcon, projectIconColors, projectIcons } from "./workspace-icons";
import "./skillhub.css";

type UserResult = { id: string; name: string; path: string; skills?: Candidate[]; missing?: boolean; error?: string };
const EmojiPicker = lazy(() => import("emoji-picker-react"));

function UserPresetPicker({ item, home, onChange }: { item: Workspace; home: string; onChange: (item: Workspace) => void }) {
  const [selected, setSelected] = useState("");

  return <div className="workspace-preset-picker"><span className="workspace-preset-label">快速选择</span><div className="workspace-preset-grid" role="group" aria-label="快速选择工作区">
    {userPresets.map((preset) => <button key={preset.name} type="button" aria-pressed={selected === preset.name} onClick={() => { setSelected(preset.name); onChange({ ...item, name: preset.name, path: home ? `${home}/${preset.path}` : "" }); }}><img className={"monochrome" in preset ? "workspace-brand-monochrome" : undefined} src={preset.icon} alt="" /><span>{preset.name}</span></button>)}
    <button type="button" aria-pressed={!selected} onClick={() => setSelected("")}><SlidersHorizontal size={18} strokeWidth={1.7} aria-hidden="true" /><span>自定义</span></button>
  </div></div>;
}

function ProjectIconPicker({ item, onChange }: { item: Workspace; onChange: (item: Workspace) => void }) {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"icons" | "emoji">("icons");
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  function reposition() {
    if (!trigger.current) return;
    const bounds = trigger.current.getBoundingClientRect();
    const width = Math.min(440, window.innerWidth - 32);
    setPosition({ top: Math.max(16, Math.min(bounds.bottom + 8, window.innerHeight - 320)), left: Math.max(16, Math.min(bounds.left + bounds.width / 2 - width / 2, window.innerWidth - width - 16)) });
  }

  useEffect(() => {
    if (!position) return;
    window.addEventListener("resize", reposition);
    return () => window.removeEventListener("resize", reposition);
  }, [!!position]);

  const matches = projectIcons.filter((icon) => `${icon.label} ${icon.id}`.toLowerCase().includes(query.trim().toLowerCase()));
  const selectedColor = projectIconColors.some((color) => color.id === item.iconColor) ? item.iconColor : "default";
  const preset = item.scope === "user" && !item.icon ? findUserPreset(item) : undefined;

  return <><button ref={trigger} type="button" className="project-icon-trigger" aria-label="选择图标" aria-haspopup="dialog" onClick={() => { setMode("icons"); setQuery(""); reposition(); }}>{preset ? <img className={"monochrome" in preset ? "workspace-brand-monochrome" : undefined} src={preset.icon} alt="" /> : <ProjectIcon icon={item.icon} color={item.iconColor} size={20} />}</button>
    {position && createPortal(<Dialog title="选择图标" className="project-icon-dialog" focusDialog dismissOnBackdrop style={{ top: position.top, left: position.left, maxHeight: `calc(100dvh - ${position.top + 16}px)` }} onClose={() => setPosition(null)}>
    <div className="project-icon-panel">
      <div className="project-icon-tabs" role="group" aria-label="图标类型">
        <button type="button" aria-pressed={mode === "icons"} onClick={() => setMode("icons")}>图标</button>
        <button type="button" aria-pressed={mode === "emoji"} onClick={() => setMode("emoji")}>表情符号</button>
        {item.icon && <button type="button" className="project-icon-reset" onClick={() => onChange({ ...item, icon: undefined, iconColor: undefined })}>恢复默认</button>}
      </div>
      {mode === "icons" ? <>
        <input type="search" aria-label="搜索图标" placeholder="搜索图标" value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className="project-icon-colors" role="group" aria-label="图标颜色">
          {projectIconColors.map((color) => <button key={color.id} type="button" className={`project-icon-color-choice project-icon-color-${color.id}`} aria-label={color.label} aria-pressed={selectedColor === color.id} onClick={() => onChange({ ...item, icon: preset ? "lucide:folder" : item.icon, iconColor: color.id })}><span /></button>)}
        </div>
        <div className={`project-icon-grid project-icon-color-${selectedColor}`} role="group" aria-label="选择图标">
          {matches.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-label={label} title={label} aria-pressed={!preset && (item.icon || "lucide:folder") === `lucide:${id}`} onClick={() => onChange({ ...item, icon: `lucide:${id}` })}><Icon size={20} strokeWidth={1.7} aria-hidden="true" /></button>)}
        </div>
        {matches.length === 0 && <p className="skillhub-hint">没有找到匹配的图标。</p>}
      </> : <Suspense fallback={<p className="skillhub-hint"><Loading>正在加载表情…</Loading></p>}><EmojiPicker width="100%" height={Math.min(330, Math.max(160, window.innerHeight - position.top - 150))} theme={document.documentElement.dataset.theme === "dark" ? "dark" : "light"} emojiStyle="native" searchPlaceholder="搜索表情（英文）" previewConfig={{ showPreview: false }} onEmojiClick={(emoji) => { onChange({ ...item, icon: emoji.emoji }); setPosition(null); }} /></Suspense>}
    </div>
    </Dialog>, document.body)}
  </>;
}

function projectTarget(root: string) {
  const path = root.replace(/\/+$/, "");
  return path.endsWith("/.agents/skills") ? path : `${path}/.agents/skills`;
}

export default function WorkspacePage() {
  const { state, setState, storageError } = useOutletContext<WorkspaceContext>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [editing, setEditing] = useState<Workspace | null>(null);
  const [adding, setAdding] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [undo, setUndo] = useState<{ path: string; name: string } | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);
  const [initialSkillId, setInitialSkillId] = useState("");
  const [result, setResult] = useState<{ path: string; skills: Candidate[]; time: Date } | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [notice, setNotice] = useState("");
  const [noticePersistent, setNoticePersistent] = useState(false);
  const [userResults, setUserResults] = useState<UserResult[]>([]);
  const [userLoading, setUserLoading] = useState(true);
  const [userError, setUserError] = useState("");
  const [userRevision, setUserRevision] = useState(0);
  const [projectRevision, setProjectRevision] = useState(0);
  const selected = state.items.find((item) => item.id === state.selected) || state.items[0];
  const defaultResult = userResults.find((item) => item.id === selected.id);
  const builtIn = defaults.some((item) => item.id === selected.id);
  const defaultWorkspace = selected.id === "user-agents";
  const selectedPath = defaultWorkspace ? defaultResult?.path || "" : selected.path;
  const home = userResults.find((item) => item.id === "user-agents")?.path.replace(/\/\.agents\/skills\/?$/, "") || "";

  useEffect(() => {
    if (!notice || noticePersistent || undo || editing) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice, noticePersistent, undo, editing]);

  useEffect(() => {
    const controller = new AbortController();
    setUserLoading(true);
    setUserError("");
    listUserWorkspaces<{ workspaces?: UserResult[] }>({ sharedOnly: true }, { signal: controller.signal }).then((response) => {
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
    setNoticePersistent(false);
    setUndo(null);
    setTrashOpen(false);
    setEditing(null);
  }, [state.selected]);

  useEffect(() => {
    if (defaultWorkspace || !selected.path) { setBusy(false); return; }
    const controller = new AbortController();
    setBusy(true);
    setFeedback("");
    scanProject<{ skills?: Candidate[] }>({ projectPath: selected.path }, { signal: controller.signal }).then((response) => {
      if (!controller.signal.aborted) setResult({ path: selected.path, skills: response.skills ?? [], time: new Date() });
    }).catch((error) => {
      if (!controller.signal.aborted) setFeedback(`扫描失败：${message(error)}。请检查目录是否存在及访问权限。`);
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [selected.id, selected.path, defaultWorkspace, projectRevision]);

  useEffect(() => {
    const skillId = searchParams.get("addSkill");
    if (!skillId || searchParams.has("add") || editing) return;
    setInitialSkillId(skillId);
    setAdding(true);
    setSearchParams((previous) => { const next = new URLSearchParams(previous); next.delete("addSkill"); return next; }, { replace: true });
  }, [searchParams, setSearchParams, editing]);

  useEffect(() => {
    const scope = searchParams.get("add");
    if (scope !== "project" && scope !== "user") return;
    setEditing({ id: crypto.randomUUID(), name: "", scope, path: "" });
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
      if (selectedPath) setEditing((current) => {
        if (current?.id !== editing.id) return current;
        const path = selectedPath.replace(/\/+$/, "") || "/";
        const projectRoot = path.replace(/\/\.agents\/skills$/, "");
        const name = current.scope === "project" && !current.name.trim() ? projectRoot.split("/").filter(Boolean).pop() || "" : current.name;
        return { ...current, name, path: current.scope === "project" ? projectTarget(path) : path };
      });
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
    if (state.items.some((other) => other.id !== item.id && (other.path || userResults.find((entry) => entry.id === other.id)?.path) === item.path)) {
      setFeedback("此目标目录已添加到工作区。");
      return;
    }
    setState((previous) => ({ ...previous, items: previous.items.some((other) => other.id === item.id) ? previous.items.map((other) => other.id === item.id ? item : other) : [...previous.items, item], selected: item.id }));
    if (item.id !== selected.id || item.path !== selected.path) setResult(null);
    setFeedback("");
    setEditing(null);
    setUndo(null);
    setNoticePersistent(false);
    setNotice("工作区已保存。");
  }

  function remove() {
    if (builtIn || !window.confirm(`移除“${selected.name}”的工作区记录？目录和技能文件不会被删除。`)) return;
    setState((previous) => ({ ...previous, items: previous.items.filter((item) => item.id !== selected.id), selected: defaults[0].id }));
    setResult(null);
    setFeedback("");
    setBusy(false);
    setNoticePersistent(false);
    setNotice("工作区记录已移除，文件未受影响。");
  }

  function scan() {
    setNotice("");
    setNoticePersistent(false);
    if (defaultWorkspace) { setUserRevision((value) => value + 1); return; }
    setProjectRevision((value) => value + 1);
  }

  function removed(recovery: string, name: string) {
    const recoveryName = recovery.split("/").at(-2) || "";
    scan();
    setUndo({ path: `.skillhub-trash/${recoveryName}`, name });
    setNotice(`已将 ${name} 移至回收站。`);
  }

  async function undoRemoval() {
    if (!undo) return;
    setUndoBusy(true); setFeedback("");
    try { const result = await manageWorkspaceSkill<{ warning?: string }>({ action: "restore", directory: selectedPath, path: undo.path }); scan(); setNoticePersistent(!!result.warning); setNotice(result.warning || `已恢复 ${undo.name}。`); setUndo(null); }
    catch (error) { setFeedback(message(error)); }
    finally { setUndoBusy(false); }
  }

  return <main className="skillhub-shell library-shell workspace-shell">
    <div className="library-toolbar workspace-page-heading">
      <h1 className="library-heading">工作区 / {selected.scope === "user" ? "用户区" : "项目"} / {selected.name}</h1>
    </div>
    {storageError && <p className="skillhub-alert" role="alert">无法保存工作区记录，请检查浏览器存储权限。</p>}
    <div className="workspace-mobile-switch">
      <label>工作区<select value={state.selected} onChange={(event) => setState((previous) => ({ ...previous, selected: event.target.value }))}>
        <optgroup label="用户级">{state.items.filter((item) => item.scope === "user").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>
        <optgroup label="项目">{state.items.filter((item) => item.scope === "project").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>
      </select></label>
      <button type="button" className="secondary" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: "", scope: "user", path: "" }); }}>添加用户级</button>
      <button type="button" className="secondary" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: "", scope: "project", path: "" }); }}>添加项目</button>
    </div>
    <div className="workspace-layout">
      <section className="workspace-detail" aria-label="工作区详情">
        <div className="workspace-detail-heading">
          <p className="workspace-target">目标目录：{selectedPath ? <code>{selectedPath}</code> : defaultWorkspace ? userError ? "无法获取目录" : <Loading>正在获取目录…</Loading> : "尚未设置，请点击设置目录"}</p>
          <div className="workspace-actions"><button type="button" disabled={!selectedPath} onClick={() => { setInitialSkillId(""); setAdding(true); }}>添加 Skill</button><button type="button" className="secondary" disabled={!selectedPath} onClick={() => setTrashOpen(true)}>回收站</button>{!builtIn && <button className="secondary" type="button" onClick={() => { setFeedback(""); setEditing({ ...selected, path: selectedPath }); }}>{selected.path ? "编辑" : "设置目录"}</button>}{!builtIn && <button className="secondary" type="button" onClick={remove}>移除</button>}<button className="workspace-scan-button" type="button" disabled={busy || (defaultWorkspace ? userLoading : !selected.path)} onClick={() => void scan()}>{busy || (defaultWorkspace && userLoading) ? <Loading>扫描中…</Loading> : defaultWorkspace || result ? "重新扫描" : "扫描"}</button></div>
        </div>
        {feedback && !editing && <p className="skillhub-alert" role="alert">{feedback}</p>}
        {defaultWorkspace && userError && <p className="skillhub-alert" role="alert">{userError}</p>}
        {defaultWorkspace && defaultResult?.missing && <div className="skillhub-empty"><strong>目录不存在</strong><p>添加 Skill 时会创建该目录。</p></div>}
        {defaultWorkspace && defaultResult?.error && <p className="skillhub-alert" role="alert">{defaultResult.error}</p>}
        {defaultWorkspace && defaultResult && !defaultResult.missing && !defaultResult.error && <div className="workspace-results"><SkillList key={selected.id} skills={defaultResult.skills ?? []} root={defaultResult.path} workspace={selected} revision={userRevision} onChanged={scan} onRemoved={removed} /></div>}
        {!defaultWorkspace && result?.path === selected.path ? <div className="workspace-results">
          <SkillList key={selected.id} skills={result.skills} root={result.path} workspace={selected} scannedAt={result.time} revision={projectRevision} onChanged={scan} onRemoved={removed} />
        </div> : !defaultWorkspace && !feedback && <div className="skillhub-empty"><strong>{busy ? <Loading>正在扫描…</Loading> : selected.path ? "准备扫描工作区" : "设置目标目录"}</strong>{!busy && !selected.path && <p>设置技能目录后即可扫描。</p>}</div>}
      </section>
    </div>
    {notice && !editing && createPortal(<div className="library-overlays"><div className="operation-feedback operation-feedback-floating discover-feedback">
      <div className="operation-feedback-content"><span role="status">{notice}</span>{undo && <button className="skillhub-text-button" type="button" disabled={undoBusy} onClick={() => void undoRemoval()}>{undoBusy ? <Loading>恢复中…</Loading> : "撤销"}</button>}</div>
      <button type="button" className="dialog-close" aria-label="关闭提示" onClick={() => { setNotice(""); setNoticePersistent(false); setUndo(null); }}>×</button>
    </div></div>, document.body)}
    {adding && <WorkspaceAdd root={selectedPath} initialSkillId={initialSkillId} onClose={() => setAdding(false)} onChanged={scan} />}
    {trashOpen && <WorkspaceTrash root={selectedPath} onClose={() => setTrashOpen(false)} onChanged={() => { setUndo(null); scan(); }} />}
    {editing && <Dialog title={state.items.some((item) => item.id === editing.id) ? "编辑工作区" : editing.scope === "user" ? "添加用户级工作区" : "添加项目"} compact onClose={() => { setEditing(null); setFeedback(""); }}><form onSubmit={save} className="workspace-editor-form">
      {editing.scope === "user" && !state.items.some((item) => item.id === editing.id) && <UserPresetPicker key={editing.id} item={editing} home={home} onChange={setEditing} />}
      <div className="project-name-field"><label htmlFor="project-name">名称</label><div className="project-name-row"><ProjectIconPicker key={editing.id} item={editing} onChange={setEditing} /><input id="project-name" autoFocus placeholder={editing.scope === "project" ? "项目名称" : "工作区名称"} value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} required /></div></div>
      <div className="workspace-directory-field"><label htmlFor="workspace-directory">{editing.scope === "project" ? "源文件夹" : "技能目录"}</label><div className="project-directory-card"><div className="project-directory-heading"><FolderPlus size={19} strokeWidth={1.7} aria-hidden="true" /><span>{canPickDirectory ? "本机文件夹" : "后端所在机器的文件夹"}</span>{canPickDirectory && <button type="button" className="secondary" onClick={() => void chooseDirectory()}>{editing.path ? "更换" : "添加文件夹"}</button>}</div><input id="workspace-directory" value={editing.path} onChange={(event) => setEditing({ ...editing, path: event.target.value })} placeholder={editing.scope === "project" ? "输入项目文件夹的绝对路径" : "输入技能目录的绝对路径"} required />{editing.scope === "project" && <p className="skillhub-hint">使用项目中的 .agents/skills 目录；也可直接输入该目录。</p>}</div></div>
      {feedback && <p className="skillhub-alert" role="alert">{feedback}</p>}
      <div className="workspace-actions workspace-editor-actions"><button type="submit">{state.items.some((item) => item.id === editing.id) ? "保存更改" : editing.scope === "project" ? "添加项目" : "添加工作区"}</button></div>
    </form></Dialog>}
  </main>;
}

function SkillList({ skills, root, workspace, scannedAt, revision, onChanged, onRemoved }: { skills: Candidate[]; root: string; workspace: Workspace; scannedAt?: Date; revision: number; onChanged: () => void; onRemoved: (recovery: string, name: string) => void }) {
  const workspaceId = workspace.id;
  const project = workspace.scope === "project" ? { name: workspace.name, path: workspace.path } : undefined;
  const [selected, setSelected] = useState<string[]>([]);
  const [collecting, setCollecting] = useState<string[] | null>(null);
  const [queryText, setQueryText] = useState("");
  const matches = skills.filter((skill) => `${skill.name} ${skill.description || ""}`.toLowerCase().includes(queryText.trim().toLowerCase()));
  const eligible = matches.filter((skill) => !skill.problem).map((skill) => skill.path || ".");
  const hiddenCount = selected.filter((path) => !matches.some((skill) => (skill.path || ".") === path)).length;
  const allVisibleSelected = eligible.length > 0 && eligible.every((path) => selected.includes(path));
  const visibleSelected = eligible.filter((path) => selected.includes(path)).length;
  const selectVisible = (checked: boolean) => setSelected((previous) => checked ? [...previous, ...eligible.filter((path) => !previous.includes(path)).slice(0, 100 - previous.length)] : previous.filter((path) => !eligible.includes(path)));
  const selectAll = <input type="checkbox" aria-label="选择当前结果中的 Skill" title="选择当前结果中的 Skill（最多 100 项）" ref={(input) => { if (input) input.indeterminate = visibleSelected > 0 && !allVisibleSelected; }} checked={allVisibleSelected} disabled={!eligible.length || (!visibleSelected && selected.length >= 100)} onChange={(event) => selectVisible(selected.length >= 100 && visibleSelected > 0 ? false : event.target.checked)} />;
  useEffect(() => {
    const available = new Set(skills.filter((skill) => !skill.problem).map((skill) => skill.path || "."));
    setSelected((previous) => {
      const current = previous.filter((path) => available.has(path));
      return current.length === previous.length ? previous : current;
    });
  }, [skills]);
  return <>
    <div className="library-filter-bar workspace-filter-bar">
      {skills.length > 0 && <label className="skillhub-search"><Search size={17} strokeWidth={1.7} aria-hidden="true" /><span className="sr-only">搜索工作区 Skill</span><input type="search" autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} placeholder="搜索名称或用途…" value={queryText} onChange={(event) => setQueryText(event.target.value)} /></label>}
      <span className="library-result-count" role="status">{queryText.trim() ? "匹配" : "共"} {matches.length} 项</span>
      {queryText && <button type="button" className="skillhub-text-button" onClick={() => setQueryText("")}>清除搜索</button>}
      {matches.length > 0 && <label className="workspace-mobile-select-all">{selectAll} 选择当前结果</label>}
      {scannedAt && <span className="workspace-scan-time">扫描于 {scannedAt.toLocaleString("zh-CN")}</span>}
    </div>
    {selected.length > 0 && <div className="library-overlays"><div className="library-actions library-selection" role="group" aria-label="批量操作"><span role="status">已选 {selected.length} 项{selected.length === 100 && "（已达上限）"}{hiddenCount > 0 && `，其中 ${hiddenCount} 项不在当前结果`}</span><button type="button" className="secondary" onClick={() => setCollecting(selected.map((path) => localCandidate(root, path)))}>保存所选到技能库</button><button type="button" className="skillhub-text-button" onClick={() => setSelected([])}>清除选择</button></div></div>}
    {!skills.length ? <div className="skillhub-empty"><strong>暂无 Skill</strong><p>添加或新建 Skill 时会按需创建目标目录。</p></div> : !matches.length ? <div className="skillhub-empty"><strong>没有匹配的 Skill</strong><p>请调整搜索条件或清除搜索。</p></div> : <div className="workspace-table-wrap" tabIndex={0} aria-label="技能列表"><table className="skillhub-table library-table workspace-skill-table"><thead><tr><th scope="col">{selectAll}</th><th scope="col">Skill / 用途</th><th scope="col">目录</th><th scope="col">操作</th></tr></thead><tbody>{matches.map((skill) => {
      const path = skill.path || ".";
      const query = new URLSearchParams({ workspace: workspaceId, path });
      if (skill.problem) return <tr className="skillhub-entry" key={path}><td><input type="checkbox" aria-label={`选择 ${skill.name}`} disabled /></td><td><strong>{skill.name}</strong><span className="library-purpose">{skill.problem}</span></td><td><code>{path}</code></td><td>需要处理</td></tr>;
      return <WorkspaceSkillActions key={path} root={root} path={path} name={skill.name} workspaceId={workspaceId} revision={revision} onRemoved={onRemoved} onCollect={() => setCollecting([localCandidate(root, path)])}>{(update, actions) => <tr className="skillhub-entry" data-selected={selected.includes(path) || undefined}><td><input type="checkbox" aria-label={`选择 ${skill.name}`} title={selected.length >= 100 && !selected.includes(path) ? "每次最多选择 100 项" : undefined} checked={selected.includes(path)} disabled={selected.length >= 100 && !selected.includes(path)} onChange={(event) => { const checked = event.target.checked; setSelected((previous) => checked ? [...previous, path] : previous.filter((item) => item !== path)); }} /></td><td><Link className="library-name" to={`/workspace/skill?${query}`} onClick={() => { workspaceNavigation.workspaceId = workspaceId; workspaceNavigation.scroll = window.scrollY; }}>{skill.name}</Link>{update?.state === "available" && !update.checkError && !update.saveError && <span className="library-update-label">有更新</span>}{skill.description && <span className="library-purpose" title={skill.description}>{skill.description}</span>}</td><td><code>{path}</code></td><td className="library-row-actions">{actions}</td></tr>}</WorkspaceSkillActions>;
    })}</tbody></table></div>}
    {collecting && <WorkspaceImport project={project} directories={collecting} onClose={() => setCollecting(null)} onComplete={(completed) => { setSelected((previous) => previous.filter((path) => !completed.includes(localCandidate(root, path)))); if (completed.length) onChanged(); }} />}
  </>;
}
