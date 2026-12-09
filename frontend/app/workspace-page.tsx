import { FolderPlus, SlidersHorizontal, Sparkles } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { getSkillhubMcp, listProjectRecommendations, listUserWorkspaces, manageWorkspaceSkill, scanProject } from "@/generated/api-client";
import { canPickDirectory, localCandidate, message, pickDirectory, type Candidate } from "./library-api";
import { Loading } from "./loading";
import { buildRecommendationPrompt, normalizeProjectPath, workspaceProjectRoot } from "./recommendation-prompt";
import { CopyButton, Dialog, Failure, OperationFeedback, OverlayStack, SearchInput, useConfirm } from "./skill-ui";
import { formatAgentLabel, useRecommendationRunner } from "./use-recommendation-runner";
import { ProjectIcon, projectIconColors, projectIcons } from "./workspace-icons";
import WorkspaceImport from "./workspace-import";
import { WorkspaceAdd, WorkspaceBatchUpdate, WorkspaceSkillActions, WorkspaceTrash, type WorkspaceLinkStatus } from "./workspace-manage";
import { findUserPreset, userPresets } from "./workspace-presets";
import { defaults, workspaceNavigation, type Workspace, type WorkspaceContext } from "./workspace-state";

type UserResult = { id: string; name: string; path: string; skills?: Candidate[]; missing?: boolean; error?: string };
const EmojiPicker = lazy(() => import("emoji-picker-react"));

function UserPresetPicker({ item, home, onChange }: { item: Workspace; home: string; onChange: (item: Workspace) => void }) {
  const [selected, setSelected] = useState("");

  return (
    <div className="field-stack">
      <span className="field-label">快速选择</span>
      <div className="preset-grid" role="group" aria-label="快速选择工作区">
        {userPresets.map((preset) => (
          <button
            key={preset.name}
            type="button"
            aria-pressed={selected === preset.name}
            onClick={() => { setSelected(preset.name); onChange({ ...item, name: preset.name, path: home ? `${home}/${preset.path}` : "" }); }}
          >
            <img className={"monochrome" in preset ? "workspace-brand-monochrome" : undefined} src={preset.icon} alt="" />
            <span>{preset.name}</span>
          </button>
        ))}
        <button type="button" aria-pressed={!selected} onClick={() => setSelected("")}>
          <SlidersHorizontal size={18} strokeWidth={1.7} aria-hidden="true" />
          <span>自定义</span>
        </button>
      </div>
    </div>
  );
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
    setPosition({
      top: Math.max(16, Math.min(bounds.bottom + 8, window.innerHeight - 320)),
      left: Math.max(16, Math.min(bounds.left + bounds.width / 2 - width / 2, window.innerWidth - width - 16)),
    });
  }

  useEffect(() => {
    if (!position) return;
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [!!position]);

  const matches = projectIcons.filter((icon) => `${icon.label} ${icon.id}`.toLowerCase().includes(query.trim().toLowerCase()));
  const selectedColor = projectIconColors.some((color) => color.id === item.iconColor) ? item.iconColor : "default";
  const preset = item.scope === "user" && !item.icon ? findUserPreset(item) : undefined;

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="project-icon-trigger"
        aria-label="选择图标"
        aria-haspopup="dialog"
        onClick={() => { setMode("icons"); setQuery(""); reposition(); }}
      >
        {preset
          ? <img className={"monochrome" in preset ? "workspace-brand-monochrome" : undefined} src={preset.icon} alt="" />
          : <ProjectIcon icon={item.icon} color={item.iconColor} size={20} />}
      </button>
      {position && createPortal(
        <Dialog
          title="选择图标"
          className="project-icon-dialog"
          focusDialog
          dismissOnBackdrop
          style={{ top: position.top, left: position.left, maxHeight: `calc(100dvh - ${position.top + 16}px)` }}
          onClose={() => setPosition(null)}
        >
          <div className="project-icon-panel">
            <div className="project-icon-tabs" role="group" aria-label="图标类型">
              <button type="button" aria-pressed={mode === "icons"} onClick={() => setMode("icons")}>图标</button>
              <button type="button" aria-pressed={mode === "emoji"} onClick={() => setMode("emoji")}>表情符号</button>
              {item.icon && (
                <button type="button" className="project-icon-reset" onClick={() => onChange({ ...item, icon: undefined, iconColor: undefined })}>恢复默认</button>
              )}
            </div>
            {mode === "icons" ? (
              <>
                <SearchInput label="搜索图标" placeholder="搜索图标" value={query} onChange={setQuery} />
                <div className="project-icon-colors" role="group" aria-label="图标颜色">
                  {projectIconColors.map((color) => (
                    <button
                      key={color.id}
                      type="button"
                      className={`project-icon-color-${color.id}`}
                      aria-label={color.label}
                      aria-pressed={selectedColor === color.id}
                      onClick={() => onChange({ ...item, icon: preset ? "lucide:folder" : item.icon, iconColor: color.id })}
                    >
                      <span />
                    </button>
                  ))}
                </div>
                <div className={`project-icon-grid project-icon-color-${selectedColor}`} role="group" aria-label="选择图标">
                  {matches.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      aria-label={label}
                      title={label}
                      aria-pressed={!preset && (item.icon || "lucide:folder") === `lucide:${id}`}
                      onClick={() => onChange({ ...item, icon: `lucide:${id}` })}
                    >
                      <Icon size={20} strokeWidth={1.7} aria-hidden="true" />
                    </button>
                  ))}
                </div>
                {matches.length === 0 && <p className="hint">没有找到匹配的图标。</p>}
              </>
            ) : (
              <Suspense fallback={<p className="hint"><Loading>正在加载表情…</Loading></p>}>
                <EmojiPicker
                  width="100%"
                  height={Math.min(330, Math.max(160, window.innerHeight - position.top - 150))}
                  theme={document.documentElement.dataset.theme === "dark" ? "dark" : "light"}
                  emojiStyle="native"
                  searchPlaceholder="搜索表情（英文）"
                  previewConfig={{ showPreview: false }}
                  onEmojiClick={(emoji) => { onChange({ ...item, icon: emoji.emoji }); setPosition(null); }}
                />
              </Suspense>
            )}
          </div>
        </Dialog>,
        document.body,
      )}
    </>
  );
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
  const { confirm, dialog: confirmDialog } = useConfirm();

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

  const navigate = useNavigate();
  const [promptOpen, setPromptOpen] = useState(false);
  const [mcpSupported, setMcpSupported] = useState<boolean | null>(null);
  const [mcpRunning, setMcpRunning] = useState(false);
  const [projectRecommendation, setProjectRecommendation] = useState<{
    id: string;
    sourceClient?: string;
    pendingLocalCount: number;
    pendingDiscoveryCount: number;
    pendingCustomCount: number;
    pendingCount: number;
  } | null>(null);
  const selectedProjectRoot = selected.scope === "project" ? workspaceProjectRoot(selected.path) : "";

  const loadProjectRecommendation = useCallback(async (projectRoot: string, signal?: AbortSignal) => {
    if (!projectRoot) {
      setProjectRecommendation(null);
      return;
    }
    try {
      const [mcpRes, res] = await Promise.all([
        getSkillhubMcp<{ supported?: boolean; running?: boolean }>({}, { signal }).catch(() => ({ supported: false, running: false })),
        listProjectRecommendations<{
          recommendations?: Array<{
            id: string;
            projectPath: string;
            sourceClient?: string;
            pendingLocalCount?: number;
            pendingDiscoveryCount?: number;
            pendingCustomCount?: number;
          }>;
        }>({}, { signal }),
      ]);
      if (signal?.aborted) return;
      setMcpSupported(Boolean(mcpRes.supported));
      setMcpRunning(Boolean(mcpRes.running));
      const matched = (res.recommendations ?? []).find(
        (item) => normalizeProjectPath(item.projectPath) === projectRoot,
      );
      if (!matched) {
        setProjectRecommendation(null);
        return;
      }
      const pendingLocalCount = matched.pendingLocalCount ?? 0;
      const pendingDiscoveryCount = matched.pendingDiscoveryCount ?? 0;
      const pendingCustomCount = matched.pendingCustomCount ?? 0;
      const pendingCount = pendingLocalCount + pendingDiscoveryCount + pendingCustomCount;
      setProjectRecommendation({
        id: matched.id,
        sourceClient: matched.sourceClient,
        pendingLocalCount,
        pendingDiscoveryCount,
        pendingCustomCount,
        pendingCount,
      });
    } catch {
      if (!signal?.aborted) setProjectRecommendation(null);
    }
  }, []);

  useEffect(() => {
    if (!selectedProjectRoot) {
      setProjectRecommendation(null);
      return;
    }
    const controller = new AbortController();
    void loadProjectRecommendation(selectedProjectRoot, controller.signal);
    return () => controller.abort();
  }, [selectedProjectRoot, projectRevision, loadProjectRecommendation]);

  useEffect(() => {
    if (!selectedProjectRoot) return;
    const refresh = () => {
      if (document.visibilityState === "visible") {
        void loadProjectRecommendation(selectedProjectRoot);
      }
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [selectedProjectRoot, loadProjectRecommendation]);

  const runner = useRecommendationRunner((completedTask) => {
    if (normalizeProjectPath(completedTask.projectPath) === selectedProjectRoot) {
      void loadProjectRecommendation(selectedProjectRoot);
      setNoticePersistent(false);
      setNotice(`已完成「${selected.name}」的 AI 技能推荐分析。`);
    }
  });
  const activeTask = runner.taskFor(selectedProjectRoot);
  const taskRunning = activeTask?.status === "running";

  async function runAutoRecommend() {
    if (!selectedProjectRoot) return;
    setFeedback("");
    try {
      await runner.start(selectedProjectRoot);
      setNoticePersistent(false);
      setNotice(`已启动 ${formatAgentLabel(runner.selectedAgent, runner.availableAgents)} 分析项目，完成后将自动更新。`);
    } catch (err) {
      setFeedback(message(err));
    }
  }

  async function chooseDirectory() {
    if (!editing) return;
    setFeedback("");
    try {
      const picked = await pickDirectory();
      if (picked) {
        setEditing((current) => {
          if (current?.id !== editing.id) return current;
          const path = picked.replace(/\/+$/, "") || "/";
          const projectRoot = workspaceProjectRoot(path);
          const name = current.scope === "project" && !current.name.trim() ? projectRoot.split("/").filter(Boolean).pop() || "" : current.name;
          return { ...current, name, path: current.scope === "project" ? projectTarget(path) : path };
        });
      }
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
    setState((previous) => ({
      ...previous,
      items: previous.items.some((other) => other.id === item.id) ? previous.items.map((other) => other.id === item.id ? item : other) : [...previous.items, item],
      selected: item.id,
    }));
    if (item.id !== selected.id || item.path !== selected.path) setResult(null);
    setFeedback("");
    setEditing(null);
    setUndo(null);
    setNoticePersistent(false);
    setNotice("工作区已保存。");
  }

  async function remove() {
    if (builtIn) return;
    const ok = await confirm({
      title: `移除「${selected.name}」的工作区记录？`,
      message: "仅移除工作区列表记录，本机目录和技能文件不会被删除。",
      confirmLabel: "移除",
      danger: true,
    });
    if (!ok) return;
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
    setUndoBusy(true);
    setFeedback("");
    try {
      const reply = await manageWorkspaceSkill<{ warning?: string }>({ action: "restore", directory: selectedPath, path: undo.path });
      scan();
      setNoticePersistent(!!reply.warning);
      setNotice(reply.warning || `已恢复 ${undo.name}。`);
      setUndo(null);
    } catch (error) {
      setFeedback(message(error));
    } finally {
      setUndoBusy(false);
    }
  }

  const noticeOverlay = notice && !editing ? (
    <OperationFeedback
      notice={notice}
      floating
      action={undo && (
        <button className="text-button" type="button" disabled={undoBusy} onClick={() => void undoRemoval()}>
          {undoBusy ? <Loading>恢复中…</Loading> : "撤销"}
        </button>
      )}
      dismiss={() => { setNotice(""); setNoticePersistent(false); setUndo(null); }}
    />
  ) : null;

  const showDefaultList = Boolean(defaultWorkspace && defaultResult && !defaultResult.missing && !defaultResult.error);
  const showProjectList = Boolean(!defaultWorkspace && result?.path === selected.path);

  return (
    <main className="page-shell">
      <div className="page-toolbar">
        <h1 className="page-heading">工作区 / {selected.scope === "user" ? "用户级" : "项目"} / {selected.name}</h1>
      </div>
      {storageError && <p className="inline-alert" role="alert">无法保存工作区记录，请检查浏览器存储权限。</p>}
      <div className="workspace-mobile-switch">
        <label>
          工作区
          <select value={state.selected} onChange={(event) => setState((previous) => ({ ...previous, selected: event.target.value }))}>
            <optgroup label="用户级">{state.items.filter((item) => item.scope === "user").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>
            <optgroup label="项目">{state.items.filter((item) => item.scope === "project").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>
          </select>
        </label>
        <button type="button" className="secondary" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: "", scope: "user", path: "" }); }}>添加用户级</button>
        <button type="button" className="secondary" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: "", scope: "project", path: "" }); }}>添加项目</button>
      </div>

      <div className="workspace-layout">
        <section aria-label="工作区详情">
          <div className="workspace-detail-heading">
            <p className="workspace-target">
              目标目录：
              {selectedPath ? <code>{selectedPath}</code> : defaultWorkspace ? (userError ? "无法获取目录" : <Loading>正在获取目录…</Loading>) : "尚未设置，请点击设置目录"}
            </p>
            <div className="action-row">
              <button type="button" disabled={!selectedPath} onClick={() => { setInitialSkillId(""); setAdding(true); }}>添加 Skill</button>
              {selected.scope === "project" && selectedProjectRoot && (
                <button
                  type="button"
                  className="secondary"
                  disabled={taskRunning}
                  onClick={() => {
                    if (projectRecommendation) {
                      navigate(`/discover/recommendations?id=${encodeURIComponent(projectRecommendation.id)}`);
                    } else if (runner.canAutoRun) {
                      void runAutoRecommend();
                    } else {
                      setPromptOpen(true);
                    }
                  }}
                >
                  <Sparkles size={15} strokeWidth={1.7} aria-hidden="true" />
                  {taskRunning
                    ? <Loading>AI 分析中…</Loading>
                    : projectRecommendation
                      ? projectRecommendation.pendingCount > 0
                        ? `AI 推荐 (${projectRecommendation.pendingCount})`
                        : "查看 AI 推荐"
                      : "AI 推荐"}
                </button>
              )}
              <button type="button" className="secondary" disabled={!selectedPath} onClick={() => setTrashOpen(true)}>回收站</button>
              {!builtIn && (
                <button className="secondary" type="button" onClick={() => { setFeedback(""); setEditing({ ...selected, path: selectedPath }); }}>
                  {selected.path ? "编辑" : "设置目录"}
                </button>
              )}
              {!builtIn && <button className="secondary danger-text" type="button" onClick={() => void remove()}>移除</button>}
              <button
                className="secondary workspace-scan-button"
                type="button"
                disabled={busy || (defaultWorkspace ? userLoading : !selected.path)}
                onClick={() => void scan()}
              >
                {busy || (defaultWorkspace && userLoading) ? <Loading>扫描中…</Loading> : defaultWorkspace || result ? "重新扫描" : "扫描"}
              </button>
            </div>
          </div>

          {feedback && !editing && <p className="inline-alert" role="alert">{feedback}</p>}
          {selected.scope === "project" && selectedProjectRoot && taskRunning && (
            <div className="recommendation-banner" role="status">
              <div className="recommendation-banner-info">
                <Loading>
                  正在使用 {formatAgentLabel(activeTask.agent, runner.availableAgents)} 分析项目并生成推荐，切到其他页面也不会中断…
                </Loading>
              </div>
              <div className="action-row">
                <button type="button" className="text-button" onClick={() => void runner.cancel(selectedProjectRoot)}>取消</button>
              </div>
            </div>
          )}
          {selected.scope === "project" && selectedProjectRoot && activeTask?.status === "failed" && (
            <div className="recommendation-banner" role="alert">
              <div className="recommendation-banner-info">
                <span>AI 分析失败：{activeTask.error || "请稍后重试"}</span>
              </div>
              <div className="action-row">
                {runner.canAutoRun && (
                  <button type="button" className="secondary" onClick={() => void runAutoRecommend()}>重试</button>
                )}
                <button type="button" className="text-button" onClick={() => setPromptOpen(true)}>手动复制指令</button>
              </div>
            </div>
          )}
          {selected.scope === "project" && !taskRunning && projectRecommendation && projectRecommendation.pendingCount > 0 && (
            <div className="recommendation-banner" role="status">
              <div className="recommendation-banner-info">
                <span>
                  收到{projectRecommendation.sourceClient ? `来自 ${projectRecommendation.sourceClient} 的 ` : " "}
                  {projectRecommendation.pendingCount} 条 AI 技能推荐
                  {(() => {
                    const parts: string[] = [];
                    if (projectRecommendation.pendingLocalCount > 0) parts.push(`本地 ${projectRecommendation.pendingLocalCount}`);
                    if (projectRecommendation.pendingDiscoveryCount > 0) parts.push(`发现 ${projectRecommendation.pendingDiscoveryCount}`);
                    if (projectRecommendation.pendingCustomCount > 0) parts.push(`定制 ${projectRecommendation.pendingCustomCount}`);
                    return parts.length > 0 ? `（${parts.join(" · ")}）` : "";
                  })()}
                </span>
              </div>
              <div className="action-row">
                {runner.canAutoRun ? (
                  <button type="button" className="secondary" onClick={() => void runAutoRecommend()}>重新分析</button>
                ) : (
                  <CopyButton value={buildRecommendationPrompt(selectedProjectRoot)} label="复制指令重跑" />
                )}
                <Link className="recommendation-banner-link" to={`/discover/recommendations?id=${encodeURIComponent(projectRecommendation.id)}`}>查看推荐方案</Link>
              </div>
            </div>
          )}
          {selected.scope === "project" && selectedProjectRoot && !taskRunning && !projectRecommendation && showProjectList && result && result.skills.length === 0 && (
            <div className="recommendation-banner">
              <span>
                {runner.canAutoRun
                  ? `当前项目尚无技能，可直接点击使用 ${formatAgentLabel(runner.selectedAgent, runner.availableAgents)} 自动分析并推荐技能。`
                  : mcpSupported && !mcpRunning
                    ? "当前项目尚无技能。启用本机 SkillHub MCP 后，可让 AI Agent 分析项目并推荐技能。"
                    : "当前项目尚无技能，可复制指令让已接入 SkillHub MCP 的 AI 为本项目推荐技能。"}
              </span>
              <div className="action-row">
                {runner.canAutoRun ? (
                  <>
                    <button type="button" onClick={() => void runAutoRecommend()}>
                      <Sparkles size={15} strokeWidth={1.7} aria-hidden="true" />
                      一键 AI 推荐
                    </button>
                    <button type="button" className="text-button" onClick={() => setPromptOpen(true)}>手动指令</button>
                  </>
                ) : (
                  <>
                    {mcpSupported && !mcpRunning && <Link to="/mcp">前往 MCP 服务启用</Link>}
                    <CopyButton value={buildRecommendationPrompt(selectedProjectRoot)} label="复制 AI 推荐指令" />
                  </>
                )}
              </div>
            </div>
          )}
          {defaultWorkspace && userError && <p className="inline-alert" role="alert">{userError}</p>}
          {defaultWorkspace && defaultResult?.missing && (
            <div className="empty-state"><strong>目录不存在</strong><p>添加 Skill 时会创建该目录。</p></div>
          )}
          {defaultWorkspace && defaultResult?.error && <p className="inline-alert" role="alert">{defaultResult.error}</p>}

          {showDefaultList && defaultResult && (
            <div className="workspace-results">
              <SkillList key={selected.id} skills={defaultResult.skills ?? []} root={defaultResult.path} workspace={selected} revision={userRevision} noticeOverlay={noticeOverlay} onChanged={scan} onRemoved={removed} />
            </div>
          )}
          {showProjectList && result ? (
            <div className="workspace-results">
              <SkillList key={selected.id} skills={result.skills} root={result.path} workspace={selected} scannedAt={result.time} revision={projectRevision} noticeOverlay={noticeOverlay} onChanged={scan} onRemoved={removed} />
            </div>
          ) : !defaultWorkspace && !feedback && (
            <div className="empty-state">
              <strong>{busy ? <Loading>正在扫描…</Loading> : selected.path ? "准备扫描工作区" : "设置目标目录"}</strong>
              {!busy && !selected.path && <p>设置技能目录后即可扫描。</p>}
            </div>
          )}
        </section>
      </div>

      {!showDefaultList && !showProjectList && noticeOverlay && <OverlayStack>{noticeOverlay}</OverlayStack>}
      {adding && <WorkspaceAdd root={selectedPath} initialSkillId={initialSkillId} onClose={() => setAdding(false)} onChanged={scan} />}
      {trashOpen && <WorkspaceTrash root={selectedPath} onClose={() => setTrashOpen(false)} onChanged={() => { setUndo(null); scan(); }} />}
      {promptOpen && selectedProjectRoot && (
        <Dialog title={`为「${selected.name}」生成 AI 推荐指令`} onClose={() => setPromptOpen(false)}>
          <div className="form-stack">
            {mcpSupported && !mcpRunning && (
              <div className="recommendation-banner" role="status">
                <span>本机 SkillHub MCP 尚未启动，外部 Agent 无法提交推荐。</span>
                <Link to="/mcp" onClick={() => setPromptOpen(false)}>前往启用</Link>
              </div>
            )}
            <p className="rec-muted">复制下方指令到已接入 SkillHub MCP 的 AI Agent（Codex / Claude Code / Gemini CLI / Antigravity），分析完成后切回此页将自动检测并提示，也可前往「发现 → 项目推荐」统一审阅。</p>
            <pre className="code-block">{buildRecommendationPrompt(selectedProjectRoot)}</pre>
            <div className="dialog-actions">
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setPromptOpen(false);
                  navigate(`/discover/recommendations?project=${encodeURIComponent(selectedProjectRoot)}`);
                }}
              >
                前往项目推荐页
              </button>
              <button type="button" className="secondary" onClick={() => setPromptOpen(false)}>关闭</button>
              <CopyButton value={buildRecommendationPrompt(selectedProjectRoot)} label="复制推荐指令" variant="primary" />
            </div>
          </div>
        </Dialog>
      )}

      {editing && (
        <Dialog
          title={state.items.some((item) => item.id === editing.id) ? "编辑工作区" : editing.scope === "user" ? "添加用户级工作区" : "添加项目"}
          compact
          onClose={() => { setEditing(null); setFeedback(""); }}
        >
          <form onSubmit={save} className="form-stack">
            {editing.scope === "user" && !state.items.some((item) => item.id === editing.id) && (
              <UserPresetPicker key={editing.id} item={editing} home={home} onChange={setEditing} />
            )}
            <div className="field-stack">
              <label className="field-label" htmlFor="project-name">名称</label>
              <div className="project-name-row">
                <ProjectIconPicker key={editing.id} item={editing} onChange={setEditing} />
                <input
                  id="project-name"
                  autoFocus
                  placeholder={editing.scope === "project" ? "项目名称" : "工作区名称"}
                  value={editing.name}
                  onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                  required
                />
              </div>
            </div>
            <div className="field-stack">
              <label className="field-label" htmlFor="workspace-directory">{editing.scope === "project" ? "源文件夹" : "技能目录"}</label>
              <div className="field-card">
                <div className="field-card-heading">
                  <FolderPlus size={19} strokeWidth={1.7} aria-hidden="true" />
                  <span>{canPickDirectory ? "本机文件夹" : "后端所在机器的文件夹"}</span>
                  {canPickDirectory && (
                    <button type="button" className="secondary" onClick={() => void chooseDirectory()}>
                      {editing.path ? "更换" : "添加文件夹"}
                    </button>
                  )}
                </div>
                <input
                  id="workspace-directory"
                  value={editing.path}
                  onChange={(event) => setEditing({ ...editing, path: event.target.value })}
                  placeholder={editing.scope === "project" ? "输入项目文件夹的绝对路径" : "输入技能目录的绝对路径"}
                  required
                />
                {editing.scope === "project" && <p className="hint">使用项目中的 .agents/skills 目录；也可直接输入该目录。</p>}
              </div>
            </div>
            <Failure error={feedback} />
            <div className="dialog-actions">
              <button type="button" className="secondary" onClick={() => { setEditing(null); setFeedback(""); }}>取消</button>
              <button type="submit">
                {state.items.some((item) => item.id === editing.id) ? "保存更改" : editing.scope === "project" ? "添加项目" : "添加工作区"}
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {confirmDialog}
    </main>
  );
}

function SkillList({
  skills,
  root,
  workspace,
  scannedAt,
  revision,
  noticeOverlay,
  onChanged,
  onRemoved,
}: {
  skills: Candidate[];
  root: string;
  workspace: Workspace;
  scannedAt?: Date;
  revision: number;
  noticeOverlay?: ReactNode;
  onChanged: () => void;
  onRemoved: (recovery: string, name: string) => void;
}) {
  const workspaceId = workspace.id;
  const project = workspace.scope === "project" ? { name: workspace.name, path: workspace.path } : undefined;
  const [selected, setSelected] = useState<string[]>([]);
  const [collecting, setCollecting] = useState<string[] | null>(null);
  const [updating, setUpdating] = useState<string[] | null>(null);
  const [queryText, setQueryText] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "changed" | "unlinked">("all");
  const [statuses, setStatuses] = useState<Record<string, WorkspaceLinkStatus | null>>({});

  const reportStatus = useCallback((path: string, status: WorkspaceLinkStatus | null) => {
    setStatuses((previous) => (previous[path] === status ? previous : { ...previous, [path]: status }));
  }, []);

  const changedCount = skills.filter((skill) => {
    const status = statuses[skill.path || "."];
    return !skill.problem && status?.linked && status.state && status.state !== "equal";
  }).length;
  const unlinkedCount = skills.filter((skill) => {
    const status = statuses[skill.path || "."];
    return !skill.problem && status && !status.linked;
  }).length;

  const matches = skills.filter((skill) => {
    const path = skill.path || ".";
    if (queryText.trim() && !`${skill.name} ${skill.description || ""}`.toLowerCase().includes(queryText.trim().toLowerCase())) return false;
    if (statusFilter === "changed") {
      const status = statuses[path];
      return !skill.problem && Boolean(status?.linked && status.state && status.state !== "equal");
    }
    if (statusFilter === "unlinked") {
      const status = statuses[path];
      return !skill.problem && Boolean(status && !status.linked);
    }
    return true;
  });

  const updatableSelected = selected.filter((path) => {
    const status = statuses[path];
    return Boolean(status?.linked && status.skillId && status.targetVersionId && status.workspaceDigest && status.state && status.state !== "equal");
  });
  const eligible = matches.filter((skill) => !skill.problem).map((skill) => skill.path || ".");
  const hiddenCount = selected.filter((path) => !matches.some((skill) => (skill.path || ".") === path)).length;
  const allVisibleSelected = eligible.length > 0 && eligible.every((path) => selected.includes(path));
  const visibleSelected = eligible.filter((path) => selected.includes(path)).length;
  const hasFilters = Boolean(queryText.trim() || statusFilter !== "all");

  const selectVisible = (checked: boolean) => setSelected((previous) =>
    checked ? [...previous, ...eligible.filter((path) => !previous.includes(path)).slice(0, 100 - previous.length)]
      : previous.filter((path) => !eligible.includes(path)));

  const selectAll = (
    <input
      type="checkbox"
      aria-label="选择当前结果中的 Skill"
      title="选择当前结果中的 Skill（最多 100 项）"
      ref={(input) => { if (input) input.indeterminate = visibleSelected > 0 && !allVisibleSelected; }}
      checked={allVisibleSelected}
      disabled={!eligible.length || (!visibleSelected && selected.length >= 100)}
      onChange={(event) => selectVisible(selected.length >= 100 && visibleSelected > 0 ? false : event.target.checked)}
    />
  );

  useEffect(() => {
    const available = new Set(skills.filter((skill) => !skill.problem).map((skill) => skill.path || "."));
    setSelected((previous) => {
      const current = previous.filter((path) => available.has(path));
      return current.length === previous.length ? previous : current;
    });
  }, [skills]);

  return (
    <>
      <div className="filter-bar workspace-filter-bar">
        {skills.length > 0 && (
          <>
            <SearchInput label="搜索工作区 Skill" placeholder="搜索名称或用途…" value={queryText} onChange={setQueryText} shortcut />
            <label className="filter-facet workspace-status-filter" data-active={statusFilter !== "all" || undefined}>
              <span className="filter-facet-text" aria-hidden="true">
                {statusFilter === "changed" ? `有差异（${changedCount}）` : statusFilter === "unlinked" ? `未收录（${unlinkedCount}）` : "全部状态"}
              </span>
              <select aria-label="按同步状态筛选" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as "all" | "changed" | "unlinked")}>
                <option value="all">全部状态</option>
                <option value="changed">有差异（{changedCount}）</option>
                <option value="unlinked">未收录（{unlinkedCount}）</option>
              </select>
            </label>
          </>
        )}
        <span className="result-count" role="status">{hasFilters ? "匹配" : "共"} {matches.length} 项</span>
        {hasFilters && <button type="button" className="text-button" onClick={() => { setQueryText(""); setStatusFilter("all"); }}>清除筛选</button>}
        {matches.length > 0 && <label className="workspace-mobile-select-all">{selectAll} 选择当前结果</label>}
        {scannedAt && <span className="workspace-scan-time">扫描于 {scannedAt.toLocaleString("zh-CN")}</span>}
      </div>

      {(noticeOverlay || selected.length > 0) && (
        <OverlayStack>
          {noticeOverlay}
          {selected.length > 0 && (
            <div className="action-row selection-bar" role="group" aria-label="批量操作">
              <span role="status">
                已选 {selected.length} 项{selected.length === 100 && "（已达上限）"}{hiddenCount > 0 && `，其中 ${hiddenCount} 项不在当前结果`}
              </span>
              {updatableSelected.length > 0 && (
                <button type="button" onClick={() => setUpdating(updatableSelected)}>
                  更新到默认版本（{updatableSelected.length}）
                </button>
              )}
              <button type="button" className="secondary" onClick={() => setCollecting(selected.map((path) => localCandidate(root, path)))}>
                保存所选到技能库
              </button>
              <button type="button" className="text-button" onClick={() => setSelected([])}>清除选择</button>
            </div>
          )}
        </OverlayStack>
      )}

      {!skills.length ? (
        <div className="empty-state"><strong>暂无 Skill</strong><p>添加或新建 Skill 时会按需创建目标目录。</p></div>
      ) : !matches.length ? (
        <div className="empty-state"><strong>没有匹配的 Skill</strong><p>请调整搜索条件或清除筛选。</p></div>
      ) : (
        <table className="data-table workspace-skill-table" aria-label="技能列表">
          <thead>
            <tr>
              <th scope="col">{selectAll}</th>
              <th scope="col">Skill / 用途</th>
              <th scope="col">目录</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            {matches.map((skill) => {
              const path = skill.path || ".";
              const query = new URLSearchParams({ workspace: workspaceId, path });
              if (skill.problem) {
                return (
                  <tr className="data-entry" key={path}>
                    <td><input type="checkbox" aria-label={`选择 ${skill.name}`} disabled /></td>
                    <td><strong>{skill.name}</strong><span className="entry-summary">{skill.problem}</span></td>
                    <td><code>{path}</code></td>
                    <td>需要处理</td>
                  </tr>
                );
              }
              return (
                <WorkspaceSkillActions key={path} root={root} path={path} name={skill.name} workspaceId={workspaceId} revision={revision} onRemoved={onRemoved} onStatus={reportStatus} onCollect={() => setCollecting([localCandidate(root, path)])}>
                  {(update, actions) => (
                    <tr className="data-entry" data-selected={selected.includes(path) || undefined}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`选择 ${skill.name}`}
                          title={selected.length >= 100 && !selected.includes(path) ? "每次最多选择 100 项" : undefined}
                          checked={selected.includes(path)}
                          disabled={selected.length >= 100 && !selected.includes(path)}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setSelected((previous) => checked ? [...previous, path] : previous.filter((item) => item !== path));
                          }}
                        />
                      </td>
                      <td>
                        <Link
                          className="entry-title"
                          to={`/workspace/skill?${query}`}
                          onClick={() => { workspaceNavigation.workspaceId = workspaceId; workspaceNavigation.scroll = window.scrollY; }}
                        >
                          {skill.name}
                        </Link>
                        {update?.state === "available" && !update.checkError && !update.saveError && (
                          <span className="badge is-accent entry-update-badge">有更新</span>
                        )}
                        {skill.description && <span className="entry-summary" title={skill.description}>{skill.description}</span>}
                      </td>
                      <td><code>{path}</code></td>
                      <td className="row-actions-cell">{actions}</td>
                    </tr>
                  )}
                </WorkspaceSkillActions>
              );
            })}
          </tbody>
        </table>
      )}

      {updating && (
        <WorkspaceBatchUpdate
          items={updating.flatMap((path) => {
            const skill = skills.find((item) => (item.path || ".") === path);
            const status = statuses[path];
            if (!skill || !status?.linked || !status.skillId || !status.targetVersionId || !status.workspaceDigest) return [];
            return [{
              path,
              name: skill.name,
              directory: localCandidate(root, path),
              skillId: status.skillId,
              versionId: status.targetVersionId,
              expectedDigest: status.workspaceDigest,
              state: status.state,
            }];
          })}
          onClose={() => setUpdating(null)}
          onComplete={(updatedPaths) => {
            setSelected((previous) => previous.filter((path) => !updatedPaths.includes(path)));
            onChanged();
          }}
        />
      )}

      {collecting && (
        <WorkspaceImport
          project={project}
          directories={collecting}
          onClose={() => setCollecting(null)}
          onComplete={(completed) => {
            setSelected((previous) => previous.filter((path) => !completed.includes(localCandidate(root, path))));
            if (completed.length) onChanged();
          }}
        />
      )}
    </>
  );
}
