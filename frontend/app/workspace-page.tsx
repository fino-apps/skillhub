import { ArrowDown, ArrowUp, ArrowUpDown, BarChart3, ChevronDown, FileText, FolderPlus, History, Plus, RefreshCw, SlidersHorizontal, Sparkles, Trash2 } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { getWorkspaceSkill, getSkillhubMcp, listProjectRecommendations, listUserWorkspaces, listWorkspaceStatuses, manageWorkspaceSkill, scanProject } from "@/generated/api-client";
import { cachedFetch } from "./request-cache";
import { canPickDirectory, fetchAllSkills, localCandidate, message, pickDirectory, type Candidate, type Skill } from "./library-api";
import { hasTaskGuide, matchesTask, skillGuide } from "./skill-guide";
import { Loading } from "./loading";
import { formatRecommendationPrompt, normalizeProjectPath, projectRootOf, workspaceProjectRoot } from "./recommendation-prompt";
import { RecommendationGuide } from "./recommendation-guide";
import { useRecommendationPrompt } from "./use-recommendation-runner";
import { PageState, LoadError, CopyButton, Dialog, Failure, Menu, Popover, OperationFeedback, OverlayStack, SearchInput, useConfirm } from "./skill-ui";
import { ProjectIcon, projectIconColors, projectIcons } from "./workspace-icons";
import WorkspaceImport from "./workspace-import";
import { SkillCheck, type Installed } from "./skill-check";
import { estimateSkillTokens, tokenEstimateHint, tokenEstimateTotal, useTokenCount, type TokenEstimate } from "./use-token-count";
import { useWorkspaceUsage } from "./use-workspace-usage";
import { WorkspaceUpdates } from "./workspace-updates";
import { WorkspaceAdd, WorkspaceBatchUpdate, WorkspaceSkillActions, WorkspaceTrash, statusLabels, type WorkspaceLinkStatus } from "./workspace-manage";
import { findUserPreset, userPresets } from "./workspace-presets";
import { GlobalInstructionsDialog } from "./global-instructions-dialog";
import { findWorkspaceConflict } from "./workspace-conflicts";
import { applyDetectedDirectory, defaults, workspaceDirectories, workspaceNavigation, type Workspace, type WorkspaceContext } from "./workspace-state";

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

export default function WorkspacePage() {
  const { state, setState, storageError } = useOutletContext<WorkspaceContext>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [editing, setEditing] = useState<Workspace | null>(null);
  const [manualDirectory, setManualDirectory] = useState(false);
  const addDirectoryButton = useRef<HTMLButtonElement>(null);
  const [activeDirectory, setActiveDirectory] = useState("");
  const [choosingDirectory, setChoosingDirectory] = useState(false);
  const choosingDirectoryRef = useRef(false);
  const [savingWorkspace, setSavingWorkspace] = useState(false);
  const savingWorkspaceRef = useRef(false);
  const checkedDirectory = useRef("");
  const directoryCheck = useRef<{ id: string; path: string; promise: Promise<string | null> } | null>(null);
  const [adding, setAdding] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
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
  const [scanError, setScanError] = useState("");
  const [userError, setUserError] = useState("");
  const [userRevision, setUserRevision] = useState(0);
  const [projectRevision, setProjectRevision] = useState(0);
  const { confirm, dialog: confirmDialog } = useConfirm();

  const selected = state.items.find((item) => item.id === state.selected) || state.items[0];
  const defaultResult = userResults.find((item) => item.id === selected.id);
  const builtIn = defaults.some((item) => item.id === selected.id);
  const defaultWorkspace = selected.id === "user-agents";
  const selectedPath = defaultWorkspace ? defaultResult?.path || "" : workspaceDirectories(selected).includes(activeDirectory) ? activeDirectory : selected.path;
  const home = userResults.find((item) => item.id === "user-agents")?.path.replace(/\/\.agents\/skills\/?$/, "") || "";

  useEffect(() => { setManualDirectory(false); }, [editing?.id]);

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
      if (!controller.signal.aborted) setUserError(message(error));
    }).finally(() => { if (!controller.signal.aborted) setUserLoading(false); });
    return () => controller.abort();
  }, [userRevision]);

  useEffect(() => {
    setActiveDirectory(workspaceNavigation.workspaceId === state.selected ? workspaceNavigation.directory : "");
    setBusy(false);
    setResult(null);
    setFeedback("");
    setNotice("");
    setNoticePersistent(false);
    setUndo(null);
    setTrashOpen(false);
    setHistoryOpen(false);
    setEditing(null);
  }, [state.selected]);

  useEffect(() => {
    setScanError("");
    if (defaultWorkspace || !selectedPath) { setBusy(false); return; }
    const controller = new AbortController();
    setBusy(true);
    setFeedback("");
    async function scanWithRetry() {
      for (let attempt = 0; ; attempt++) {
        try {
          return await scanProject<{ skills?: Candidate[] }>({ projectPath: selectedPath }, { signal: controller.signal });
        } catch (error) {
          if (controller.signal.aborted || attempt >= 2 || !/too many requests|429/i.test(message(error))) throw error;
          await new Promise<void>((resolve) => setTimeout(resolve, (attempt + 1) * 1000));
        }
      }
    }
    void scanWithRetry().then((response) => {
      if (!controller.signal.aborted) setResult({ path: selectedPath, skills: response.skills ?? [], time: new Date() });
    }).catch((error) => {
      if (!controller.signal.aborted) setScanError(message(error));
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [selected.id, selectedPath, defaultWorkspace, projectRevision]);

  useEffect(() => {
    const recover = searchParams.get("recover");
    const workspaceId = searchParams.get("workspace");
    const root = searchParams.get("root");
    if (recover !== "trash" && recover !== "history") return;
    if (workspaceId && workspaceId !== selected.id) {
      if (state.items.some((item) => item.id === workspaceId)) setState((previous) => ({ ...previous, selected: workspaceId }));
      return;
    }
    if (root && root !== selectedPath && workspaceDirectories(selected).includes(root)) {
      setActiveDirectory(root);
      return;
    }
    if (!selectedPath || (recover !== "trash" && recover !== "history")) return;
    if (recover === "trash") setTrashOpen(true);
    else setHistoryOpen(true);
    const next = new URLSearchParams(searchParams);
    next.delete("recover");
    next.delete("workspace");
    next.delete("root");
    setSearchParams(next, { replace: true });
  }, [selected, selectedPath, searchParams, setSearchParams, setState, state.items]);

  useEffect(() => {
    const skillId = searchParams.get("addSkill");
    if (!skillId || searchParams.has("add") || editing) return;
    setInitialSkillId(skillId);
    setAdding(true);
    setSearchParams((previous) => { const next = new URLSearchParams(previous); next.delete("addSkill"); return next; }, { replace: true });
  }, [searchParams, setSearchParams, editing]);

  useEffect(() => {
    const id = searchParams.get("edit");
    if (!id) return;
    const item = state.items.find((entry) => entry.id === id && entry.scope === "project");
    if (item) { setFeedback(""); setEditing(item); }
    setSearchParams((previous) => { const next = new URLSearchParams(previous); next.delete("edit"); return next; }, { replace: true });
  }, [searchParams, setSearchParams, state.items]);

  useEffect(() => {
    const scope = searchParams.get("add");
    if (scope !== "project" && scope !== "user") return;
    setEditing({ id: crypto.randomUUID(), name: "", scope, path: "" });
    setSearchParams((previous) => { const next = new URLSearchParams(previous); next.delete("add"); return next; }, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (workspaceNavigation.workspaceId !== selected.id) return;
    if (defaultWorkspace ? !defaultResult : result?.path !== selectedPath) return;
    window.scrollTo(0, workspaceNavigation.scroll);
    workspaceNavigation.workspaceId = "";
  }, [selected.id, selectedPath, defaultWorkspace, defaultResult, result]);

  const navigate = useNavigate();
  const [promptOpen, setPromptOpen] = useState(false);
  const [globalInstructionsOpen, setGlobalInstructionsOpen] = useState(false);
  const [scanCount, setScanCount] = useState(0);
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
  const selectedProjectRoot = selected.scope === "project" ? projectRootOf(selected) : "";

  const loadProjectRecommendation = useCallback(async (projectRoot: string, signal?: AbortSignal) => {
    if (!projectRoot) {
      setProjectRecommendation(null);
      return;
    }
    try {
      const [mcpRes, res] = await Promise.all([
        cachedFetch("mcp:skillhub", () => getSkillhubMcp<{ supported?: boolean; running?: boolean }>({}), { ttlMs: 30_000 }).catch(() => ({ supported: false, running: false })),
        listProjectRecommendations<{
          recommendations?: Array<{
            id: string;
            projectPath: string;
            sourceClient?: string;
            pendingLocalCount?: number;
            pendingDiscoveryCount?: number;
            pendingCustomCount?: number;
            pendingCleanupCount?: number;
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
      const pendingCleanupCount = matched.pendingCleanupCount ?? 0;
      const pendingCount = pendingLocalCount + pendingDiscoveryCount + pendingCustomCount + pendingCleanupCount;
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

  function detectDirectory(id: string, path: string) {
    checkedDirectory.current = id;
    setEditing((current) => current?.id === id && current.projectRoot === undefined ? { ...current, projectRoot: workspaceProjectRoot(path) } : current);
    const check: { id: string; path: string; promise: Promise<string | null> } = { id, path, promise: Promise.resolve(path) };
    directoryCheck.current = check;
    check.promise = scanProject<{ detectedDirectory?: string }>({ projectPath: path, detectSkillDirectory: true })
      .then((response) => response.detectedDirectory || path)
      .catch((error) => {
        if (directoryCheck.current === check) setFeedback(`无法检测技能目录：${message(error)}`);
        return null;
      })
      .then((detected) => {
        if (detected && directoryCheck.current === check) {
          setEditing((current) => applyDetectedDirectory(current, id, path, detected));
        }
        return detected;
      });
    return check.promise;
  }

  async function chooseDirectory() {
    if (!editing || choosingDirectoryRef.current || savingWorkspaceRef.current) return;
    choosingDirectoryRef.current = true;
    setChoosingDirectory(true);
    setFeedback("");
    try {
      const picked = await pickDirectory();
      if (picked) {
        setManualDirectory(true);
        setEditing((current) => {
          if (current?.id !== editing.id) return current;
          const path = picked.replace(/\/+$/, "") || "/";
          const projectRoot = workspaceProjectRoot(path);
          const name = current.scope === "project" && !current.name.trim() ? projectRoot.split("/").filter(Boolean).pop() || "" : current.name;
          return { ...current, name, path, projectRoot: current.scope === "project" ? projectRoot : current.projectRoot };
        });
        if (editing.scope === "project") void detectDirectory(editing.id, picked.replace(/\/+$/, "") || "/");
      }
    } catch (error) {
      setFeedback(message(error));
    } finally {
      choosingDirectoryRef.current = false;
      setChoosingDirectory(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editing || choosingDirectoryRef.current || savingWorkspaceRef.current) return;
    if (editing.scope === "project" && editing.path.trim()) setManualDirectory(true);
    savingWorkspaceRef.current = true;
    setSavingWorkspace(true);
    try {
      let path = editing.path.trim().replace(/\/+$/, "") || "/";
      if (editing.scope === "project" && editing.path.trim().startsWith("/") && checkedDirectory.current !== editing.id && !state.items.some((item) => item.id === editing.id)) {
        void detectDirectory(editing.id, path);
      }
      const check = directoryCheck.current;
      if (check?.id === editing.id && check.path === path) {
        const detected = await check.promise;
        if (directoryCheck.current !== check) return;
        if (!detected) return;
        path = detected;
      }
      const item = { ...editing, name: editing.name.trim(), path, extraDirectories: editing.scope === "project" ? (editing.extraDirectories ?? []).map(normalizeProjectPath).filter(Boolean) : undefined, projectRoot: editing.scope === "project" ? normalizeProjectPath(editing.projectRoot || workspaceProjectRoot(editing.path)) : undefined };
      if (!item.name || !editing.path.trim().startsWith("/")) {
        setFeedback("请填写名称和绝对路径。");
        return;
      }
      if (item.scope === "project" && !item.projectRoot?.startsWith("/")) {
        setFeedback("请填写项目根目录的绝对路径。");
        return;
      }
      const ownPaths = workspaceDirectories(item);
      if (ownPaths.some((dir) => !dir.startsWith("/"))) {
        setFeedback("请填写技能目录的绝对路径。");
        return;
      }
      const others = state.items.map((other) => ({ ...other, path: other.path || userResults.find((entry) => entry.id === other.id)?.path || "" }));
      try {
        const conflict = await findWorkspaceConflict(item, others);
        if (conflict?.kind === "internal") {
          setFeedback("项目内的技能目录重复或相互包含，请调整后重试。");
          return;
        }
        if (conflict?.kind === "workspace") {
          setFeedback(`项目或技能目录与工作区「${conflict.workspace.name}」重复或重叠（${conflict.workspace.path}），请编辑或使用已有工作区。`);
          return;
        }
      } catch (error) {
        setFeedback(`无法检查目录是否重复：${message(error)}`);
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
    } finally {
      savingWorkspaceRef.current = false;
      setSavingWorkspace(false);
    }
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

  const prompt = useRecommendationPrompt();
  const promptText = formatRecommendationPrompt(prompt.template, selectedProjectRoot);

  const emptyHint = selected.scope === "project" && selectedProjectRoot && !projectRecommendation ? (
    <div className="action-row">
      {mcpSupported && !mcpRunning && <Link to="/mcp">连接 AI 助手</Link>}
      {promptText && <CopyButton value={promptText} label="复制 AI 推荐指令" variant="primary" withIcon />}
    </div>
  ) : null;

  const showDefaultList = Boolean(defaultWorkspace && defaultResult && !defaultResult.missing && !defaultResult.error);
  const showProjectList = Boolean(!defaultWorkspace && result?.path === selectedPath);

  return (
    <main className="page-shell">
      <div className="page-toolbar">
        <h1 className="page-heading">{selected.name}</h1>
      </div>
      {storageError && <p className="inline-alert" role="alert">无法保存工作区记录，请检查浏览器存储权限。</p>}
      <div className="workspace-mobile-switch">
        <label>
          <span className="sr-only">工作区</span>
          <select value={state.selected} onChange={(event) => setState((previous) => ({ ...previous, selected: event.target.value }))}>
            <optgroup label="我的助手">{state.items.filter((item) => item.scope === "user").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>
            <optgroup label="项目">{state.items.filter((item) => item.scope === "project").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>
          </select>
        </label>
        <Menu label="添加助手或项目">
          <button type="button" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: "", scope: "user", path: "" }); }}>添加助手</button>
          <button type="button" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: "", scope: "project", path: "" }); }}>添加项目</button>
        </Menu>
      </div>

      <div className="workspace-layout">
        <section aria-label="工作区详情">
          <div className="workspace-detail-heading">
            <div className="workspace-target" title={selectedPath || undefined}>
              {selectedPath ? (
                <>{selected.scope === "project" ? "技能目录" : "安装位置"}：<code>{selectedPath}</code></>
              ) : defaultWorkspace ? (userError ? "无法获取目录" : <Loading>正在获取目录…</Loading>) : "请先设置安装位置"}
            </div>
            {selected.scope === "project" && workspaceDirectories(selected).length > 1 && <label>切换技能目录 <select value={selectedPath} onChange={(event) => { setActiveDirectory(event.target.value); setUndo(null); }}>{workspaceDirectories(selected).map((dir) => <option key={dir} value={dir}>{dir}</option>)}</select></label>}
            <div className="action-row">
              <button type="button" disabled={!selectedPath} onClick={() => { setInitialSkillId(""); setAdding(true); }}>添加技能</button>
              {(() => {
                const scanning = busy || (defaultWorkspace && userLoading);
                const scanLabel = scanning ? "扫描中…" : defaultWorkspace || result ? "重新扫描" : "扫描";
                return (
                  <button
                    className="secondary toolbar-icon-button"
                    type="button"
                    disabled={busy || (defaultWorkspace ? userLoading : !selected.path)}
                    aria-busy={scanning}
                    aria-label={scanLabel}
                    title={scanLabel}
                    onClick={() => {
                      setScanCount((count) => count + 1);
                      void scan();
                    }}
                  >
                    <RefreshCw
                      key={scanCount}
                      size={15}
                      strokeWidth={1.7}
                      className={`${scanCount ? "is-rotating" : ""}${scanning ? " is-loading" : ""}`}
                      aria-hidden="true"
                    />
                  </button>
                );
              })()}
              {selected.scope === "project" && selectedProjectRoot && (() => {
                const pendingCount = projectRecommendation?.pendingCount ?? 0;
                const label = pendingCount > 0 ? `AI 推荐 (${pendingCount})` : "AI 推荐";
                return (
                  <button
                    type="button"
                    className="secondary toolbar-icon-button"
                    aria-label={label}
                    title={label}
                    onClick={() => {
                      if (projectRecommendation) {
                        navigate(`/discover/recommendations?id=${encodeURIComponent(projectRecommendation.id)}`);
                      } else {
                        setPromptOpen(true);
                      }
                    }}
                  >
                    <Sparkles size={15} strokeWidth={1.7} aria-hidden="true" />
                    {pendingCount > 0 && <span className="toolbar-icon-count" aria-hidden="true">{pendingCount}</span>}
                  </button>
                );
              })()}
              {(() => {
                const statsPath = selected.scope === "project" ? selectedProjectRoot : selectedPath;
                if (!statsPath) return null;
                const params = new URLSearchParams({
                  workspacePath: statsPath,
                  workspaceScope: selected.scope,
                  workspaceLabel: selected.name,
                  from: "workspace",
                });
                return (
                  <button
                    type="button"
                    className="secondary toolbar-icon-button"
                    aria-label="使用情况"
                    title="使用情况"
                    onClick={() => navigate(`/stats?${params.toString()}`)}
                  >
                    <BarChart3 size={15} strokeWidth={1.7} aria-hidden="true" />
                  </button>
                );
              })()}
              {selected.scope === "user" && (
                <button
                  type="button"
                  className="secondary toolbar-icon-button"
                  aria-label="全局指令"
                  title="全局指令"
                  onClick={() => setGlobalInstructionsOpen(true)}
                >
                  <FileText size={15} strokeWidth={1.7} aria-hidden="true" />
                </button>
              )}
              <button type="button" className="secondary workspace-recovery" title="更新记录" aria-label="更新记录" disabled={!selectedPath || !!defaultResult?.missing} onClick={() => setHistoryOpen(true)}>
                <History size={16} strokeWidth={1.7} aria-hidden="true" /><span>更新记录</span>
              </button>
              <button type="button" className="secondary workspace-recovery" title="回收站" aria-label="回收站" disabled={!selectedPath || !!defaultResult?.missing} onClick={() => setTrashOpen(true)}>
                <Trash2 size={16} strokeWidth={1.7} aria-hidden="true" /><span>回收站</span>
              </button>
              {!builtIn && <Menu label="更多">
                    <button type="button" onClick={() => { setFeedback(""); setEditing({ ...selected }); }}>
                      {selected.path ? "编辑工作区" : "设置目录"}
                    </button>
                    <hr />
                    <button className="danger-text" type="button" onClick={() => void remove()}>移除工作区</button>
              </Menu>}
            </div>
          </div>

          {feedback && !editing && <p className="inline-alert" role="alert">{feedback}</p>}
          {!defaultWorkspace && scanError && <LoadError title={/too many requests|429/i.test(scanError) ? "请求过于频繁，请稍后重试" : "无法读取工作区"} error={/too many requests|429/i.test(scanError) ? "请求过于频繁，请稍后重试。" : scanError} retry={scan} stale={showProjectList} />}
          {defaultWorkspace && userError && <LoadError title="无法读取安装位置" error={userError} retry={scan} stale={showDefaultList} />}
          {defaultWorkspace && !userError && defaultResult?.missing && (
            <PageState title="这里还没有安装技能" description="首次添加时会自动创建安装位置。">
              <Link to="/">浏览技能库</Link>
            </PageState>
          )}
          {defaultWorkspace && !userError && defaultResult?.error && <LoadError title="无法读取安装位置" error={defaultResult.error} retry={scan} />}

          {showDefaultList && defaultResult && (
            <div className="workspace-results">
              <SkillList key={selected.id} skills={defaultResult.skills ?? []} root={defaultResult.path} workspace={selected} revision={userRevision} noticeOverlay={noticeOverlay} emptyHint={emptyHint} onChanged={scan} onRemoved={removed} />
            </div>
          )}
          {showProjectList && result ? (
            <div className="workspace-results">
              <SkillList key={`${selected.id}:${result.path}`} skills={result.skills} root={result.path} workspace={selected} scannedAt={result.time} revision={projectRevision} noticeOverlay={noticeOverlay} emptyHint={emptyHint} onChanged={scan} onRemoved={removed} />
            </div>
          ) : !defaultWorkspace && !feedback && !scanError && (
            <div className="empty-state">
              <strong>{busy ? <Loading>正在扫描…</Loading> : selected.path ? "准备扫描工作区" : "设置目标目录"}</strong>
              {!busy && !selected.path && <p>设置技能目录后即可扫描。</p>}
            </div>
          )}
        </section>
      </div>

      {!showDefaultList && !showProjectList && noticeOverlay && <OverlayStack>{noticeOverlay}</OverlayStack>}
      {adding && <WorkspaceAdd workspace={selected} root={selectedPath} initialSkillId={initialSkillId} onClose={() => setAdding(false)} onChanged={scan} />}
      {historyOpen && <WorkspaceUpdates root={selectedPath} onClose={() => setHistoryOpen(false)} onChanged={scan} />}
      {trashOpen && <WorkspaceTrash root={selectedPath} onClose={() => setTrashOpen(false)} onChanged={() => { setUndo(null); scan(); }} />}
      {globalInstructionsOpen && <GlobalInstructionsDialog onClose={() => setGlobalInstructionsOpen(false)} />}
      {promptOpen && selectedProjectRoot && (
        <Dialog title={`为「${selected.name}」生成 AI 推荐指令`} compact onClose={() => setPromptOpen(false)}>
          <RecommendationGuide
            prompt={prompt}
            text={promptText}
            needsConnection={!!mcpSupported && !mcpRunning}
            onClose={() => setPromptOpen(false)}
          >
            <Link to={`/discover/recommendations?project=${encodeURIComponent(selectedProjectRoot)}`} onClick={() => setPromptOpen(false)}>查看项目推荐</Link>
          </RecommendationGuide>
        </Dialog>
      )}

      {editing && (
        <Dialog
          title={state.items.some((item) => item.id === editing.id) ? "编辑工作区" : editing.scope === "user" ? "添加助手工作区" : "添加项目"}
          compact
          disableClose={choosingDirectory || savingWorkspace}
          onClose={() => { directoryCheck.current = null; setEditing(null); setFeedback(""); }}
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
                  disabled={savingWorkspace}
                  placeholder={editing.scope === "project" ? "项目名称" : "工作区名称"}
                  value={editing.name}
                  onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                  required
                />
              </div>
            </div>
            <div className="field-stack">
              <label className="field-label" htmlFor="workspace-directory">{editing.scope === "project" && checkedDirectory.current !== editing.id && !state.items.some((item) => item.id === editing.id) ? "项目文件夹" : "技能目录"}</label>
              <div className="field-card">
                <div className="field-card-heading">
                  <FolderPlus size={19} strokeWidth={1.7} aria-hidden="true" />
                  <span>{canPickDirectory ? "本机文件夹" : "后端所在机器的文件夹"}</span>
                  {canPickDirectory && (
                    <button type="button" className="secondary" disabled={choosingDirectory || savingWorkspace} onClick={() => void chooseDirectory()}>
                      {editing.path ? "更换" : "添加文件夹"}
                    </button>
                  )}
                </div>
                <input
                  id="workspace-directory"
                  disabled={savingWorkspace}
                  value={editing.path}
                  onChange={(event) => { directoryCheck.current = null; setFeedback(""); setEditing({ ...editing, path: event.target.value }); }}
                  onBlur={() => {
                    const path = editing.path.trim().replace(/\/+$/, "") || "/";
                    if (editing.scope === "project" && editing.path.trim()) setManualDirectory(true);
                    if (editing.scope === "project" && editing.path.trim().startsWith("/") && checkedDirectory.current !== editing.id && !state.items.some((item) => item.id === editing.id)) {
                      void detectDirectory(editing.id, path);
                    }
                  }}
                  placeholder={editing.scope === "project" ? "输入项目或技能目录的绝对路径" : "输入技能目录的绝对路径"}
                  required
                />
                {editing.scope === "project" && <p className="hint">{checkedDirectory.current === editing.id || state.items.some((item) => item.id === editing.id) ? "当前技能目录，可手动修改。" : "选择项目文件夹后自动查找技能目录。"}</p>}
              </div>
              {editing.scope === "project" && feedback.startsWith("无法检测技能目录：") && <div className="action-row">
                <button type="button" className="secondary" onClick={() => { setFeedback(""); void detectDirectory(editing.id, editing.path.trim().replace(/\/+$/, "") || "/"); }}>重试检测</button>
                <button type="button" className="secondary" onClick={() => { directoryCheck.current = null; setFeedback(""); }}>使用当前路径</button>
              </div>}
            </div>
            {editing.scope === "project" && (manualDirectory || state.items.some((item) => item.id === editing.id)) && <>
              <label>项目根目录<input disabled={savingWorkspace} value={editing.projectRoot ?? workspaceProjectRoot(editing.path)} onChange={(event) => setEditing({ ...editing, projectRoot: event.target.value })} placeholder="输入项目根目录的绝对路径" required /></label>
              <p className="hint">项目推荐和使用统计以此目录为准，请确认路径。</p>
              <div className="field-stack">
                {(editing.extraDirectories ?? []).map((dir, index) => <div className="workspace-directory-row" key={index}>
                  <input id={`workspace-extra-directory-${index}`} disabled={savingWorkspace} aria-label={`技能目录 ${index + 2}`} value={dir} onChange={(event) => setEditing({ ...editing, extraDirectories: (editing.extraDirectories ?? []).map((value, i) => i === index ? event.target.value : value) })} placeholder="输入其他技能目录的绝对路径" />
                  <button type="button" className="secondary" disabled={savingWorkspace} onClick={() => {
                    setEditing({ ...editing, extraDirectories: (editing.extraDirectories ?? []).filter((_, i) => i !== index) });
                    requestAnimationFrame(() => (document.getElementById(`workspace-extra-directory-${index}`) ?? addDirectoryButton.current)?.focus());
                  }}>移除</button>
                </div>)}
                <div><button ref={addDirectoryButton} type="button" className="text-button workspace-add-directory" disabled={savingWorkspace} onClick={() => {
                  const index = editing.extraDirectories?.length ?? 0;
                  setEditing({ ...editing, extraDirectories: [...(editing.extraDirectories ?? []), ""] });
                  requestAnimationFrame(() => document.getElementById(`workspace-extra-directory-${index}`)?.focus());
                }}><Plus size={15} strokeWidth={1.7} aria-hidden="true" />添加其他技能目录</button></div>
              </div>
            </>}
            <Failure error={feedback} />
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={choosingDirectory || savingWorkspace} onClick={() => { directoryCheck.current = null; setEditing(null); setFeedback(""); }}>取消</button>
              <button type="submit" disabled={choosingDirectory || savingWorkspace}>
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

function ProjectUsage({ path, calls }: { path: string; calls: number }) {
  const name = path.split(/[\\/]/).filter(Boolean).pop() || path || "项目未知";
  return (
    <div className="workspace-project-line" title={`近 30 天 · ${path || "项目未知"} · ${calls} 次`}>
      <span>{name}</span>
      <span>{calls} 次</span>
    </div>
  );
}

function SkillList({
  skills,
  root,
  workspace,
  scannedAt,
  revision,
  noticeOverlay,
  emptyHint,
  onChanged,
  onRemoved,
}: {
  skills: Candidate[];
  root: string;
  workspace: Workspace;
  scannedAt?: Date;
  revision: number;
  noticeOverlay?: ReactNode;
  emptyHint?: ReactNode;
  onChanged: () => void;
  onRemoved: (recovery: string, name: string) => void;
}) {
  const workspaceId = workspace.id;
  const project = workspace.scope === "project" ? { name: workspace.name, path: projectRootOf(workspace) } : undefined;
  const [selected, setSelected] = useState<string[]>([]);
  const [collecting, setCollecting] = useState<string[] | null>(null);
  const [checking, setChecking] = useState<Installed | null>(null);
  const [updating, setUpdating] = useState<string[] | null>(null);
  const [removingBatch, setRemovingBatch] = useState<string[] | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const [queryText, setQueryText] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "changed" | "unlinked" | "updatable">("all");
  const [usageFilter, setUsageFilter] = useState("all");
  const [tokenSort, setTokenSort] = useState<"none" | "ascending" | "descending">("none");
  const count = useTokenCount(skills.length > 0);
  const [tokens, setTokens] = useState<Record<string, TokenEstimate | null>>({});

  useEffect(() => {
    if (!count) return;
    const counter = count;
    const controller = new AbortController();
    const pending = skills.filter((skill) => !skill.problem);
    let next = 0;
    setTokens({});
    async function load() {
      while (next < pending.length && !controller.signal.aborted) {
        const skill = pending[next++];
        const path = skill.path || ".";
        const directory = localCandidate(root, path);
        let result: TokenEstimate | null = null;
        try {
          const options = { signal: controller.signal };
          const file = await getWorkspaceSkill<{ description?: string; text?: string; binary?: boolean; tooLarge?: boolean }>({ directory, filePath: "SKILL.md" }, options);
          if (!file.binary && !file.tooLarge) {
            result = estimateSkillTokens(counter, file.description ?? skill.description ?? "", file.text ?? "");
          }
        } catch {
          // Unavailable content has no token estimate.
        }
        if (!controller.signal.aborted) setTokens((current) => ({ ...current, [path]: result }));
        if (!controller.signal.aborted) await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    void load();
    return () => controller.abort();
  }, [count, root, skills, revision]);
  const [library, setLibrary] = useState<Map<string, Skill>>(new Map());
  const [statuses, setStatuses] = useState<Record<string, WorkspaceLinkStatus | null>>({});
  const { usage } = useWorkspaceUsage({ ...workspace, path: root }, revision);
  const usageEnabled = !!usage && !usage.hint;
  const usageDisabled = usage?.hint === "统计已关闭";
  const enableUsage = <button className="text-button workspace-usage-action" type="button" onClick={() => window.dispatchEvent(new Event("skillhub-open-usage-settings"))}>开启统计</button>;

  useEffect(() => {
    setStatuses({});
  }, [root]);

  useEffect(() => {
    if (!usageEnabled) setUsageFilter("all");
  }, [usageEnabled]);

  useEffect(() => {
    const valid = skills.filter((skill) => !skill.problem);
    if (!root || valid.length === 0) {
      setStatuses({});
      return;
    }

    const controller = new AbortController();

    const directoryToPath = new Map<string, string>();
    const directories: string[] = [];
    for (const skill of valid) {
      const path = skill.path || ".";
      const dir = localCandidate(root, path);
      if (!directoryToPath.has(dir)) {
        directoryToPath.set(dir, path);
        directories.push(dir);
      }
    }

    async function load() {
      const next: Record<string, WorkspaceLinkStatus | null> = {};
      for (let i = 0; i < directories.length; i += 200) {
        if (controller.signal.aborted) return;
        const batch = directories.slice(i, i + 200);
        const res = await listWorkspaceStatuses<{ statuses?: WorkspaceLinkStatus[] }>({ directories: batch }, { signal: controller.signal });
        for (const item of res.statuses ?? []) {
          const path = item.directory ? directoryToPath.get(item.directory) : undefined;
          if (path) next[path] = item;
        }
      }
      for (const path of directoryToPath.values()) next[path] ??= { error: "未获取到关联信息，请重新扫描。" };
      if (controller.signal.aborted) return;
      setStatuses(next);

      if (!valid.some((skill) => hasTaskGuide(skill.name) && next[skill.path || "."]?.state === "equal")) return;
      const items = await fetchAllSkills(controller.signal).catch(() => []);
      if (!controller.signal.aborted) setLibrary(new Map(items.filter(skillGuide).map((item) => [item.id, item])));
    }

    void load().catch((err) => {
      if (controller.signal.aborted) return;
      const msg = message(err);
      const failed: Record<string, WorkspaceLinkStatus | null> = {};
      for (const path of directoryToPath.values()) failed[path] = { error: msg };
      setStatuses(failed);
    });

    return () => controller.abort();
  }, [root, skills, revision]);

  function linkedSkill(skill: Candidate) {
    const status = statuses[skill.path || "."];
    if (!status?.linked || !status.skillId || status.state !== "equal") return;
    const entry = library.get(status.skillId);
    return entry?.name === skill.name ? entry : undefined;
  }

  function usageRecord(skill: Candidate) {
    const id = statuses[skill.path || "."]?.skillId;
    return (id && usage?.records.get(id)) || usage?.records.get(skill.name.trim().toLowerCase());
  }

  function isStaleSkill(skill: Candidate) {
    const status = statuses[skill.path || "."];
    return usageEnabled && !skill.problem && !!status && !status.error && !usageRecord(skill);
  }

  const hasGitHubUpdate = (skill: Candidate) => {
    const status = statuses[skill.path || "."];
    const update = status?.githubUpdate;
    return !skill.problem && Boolean(update?.state === "available" && !update.checkError && !update.saveError && status?.skillId);
  };

  const changedCount = skills.filter((skill) => {
    const status = statuses[skill.path || "."];
    return !skill.problem && !status?.error && status?.linked && status.state && status.state !== "equal";
  }).length;
  const unlinkedCount = skills.filter((skill) => {
    const status = statuses[skill.path || "."];
    return !skill.problem && status && !status.error && !status.linked;
  }).length;
  const githubUpdateCount = skills.filter(hasGitHubUpdate).length;
  const staleCount = usageEnabled ? skills.filter(isStaleSkill).length : 0;

  const matches = skills.filter((skill) => {
    const path = skill.path || ".";
    if (queryText && !matchesTask({ ...skill, purpose: linkedSkill(skill)?.purpose }, queryText)) return false;
    if (usageEnabled && usageFilter !== "all") {
      const record = usageRecord(skill);
      if (usageFilter === "stale" && !isStaleSkill(skill)) return false;
      if (usageFilter === "used" && !record) return false;
      if (usageFilter === "single" && (record?.projectCount !== 1 || record.projects.length !== 1)) return false;
      if (usageFilter === "multiple" && (record?.projectCount ?? 0) < 2) return false;
    }
    if (statusFilter === "changed") {
      const status = statuses[path];
      return !skill.problem && !status?.error && Boolean(status?.linked && status.state && status.state !== "equal");
    }
    if (statusFilter === "unlinked") {
      const status = statuses[path];
      return !skill.problem && Boolean(status && !status.error && !status.linked);
    }
    if (statusFilter === "updatable") {
      return hasGitHubUpdate(skill);
    }
    return true;
  });

  if (count && tokenSort !== "none") {
    const direction = tokenSort === "ascending" ? 1 : -1;
    matches.sort((a, b) => {
      const aTokens = tokens[a.path || "."];
      const bTokens = tokens[b.path || "."];
      if (!aTokens || !bTokens) return Number(!aTokens) - Number(!bTokens);
      return direction * (tokenEstimateTotal(aTokens) - tokenEstimateTotal(bTokens));
    });
  }

  const updatableSelected = selected.filter((path) => {
    const status = statuses[path];
    return Boolean(status?.linked && status.skillId && status.targetVersionId && status.workspaceDigest && status.state && status.state !== "equal" && status.state !== "unavailable" && !status.error);
  });
  const removableSelected = selected.filter((path) => path !== "." && Boolean(statuses[path]?.workspaceDigest));
  const eligible = matches.filter((skill) => !skill.problem).map((skill) => skill.path || ".");
  const hiddenCount = selected.filter((path) => !matches.some((skill) => (skill.path || ".") === path)).length;
  const allVisibleSelected = eligible.length > 0 && eligible.every((path) => selected.includes(path));
  const visibleSelected = eligible.filter((path) => selected.includes(path)).length;
  const SortIcon = tokenSort === "none" ? ArrowUpDown : tokenSort === "descending" ? ArrowDown : ArrowUp;
  const sortButton = (
    <button
      type="button"
      className="text-button workspace-token-sort"
      disabled={!count}
      title={count === null ? "估算不可用" : tokenSort === "ascending" ? "恢复默认顺序" : tokenSort === "descending" ? "按 Token 数升序排列" : "按 Token 数降序排列"}
      onClick={() => setTokenSort(tokenSort === "none" ? "descending" : tokenSort === "descending" ? "ascending" : "none")}
    >
      tokens <SortIcon size={13} aria-hidden="true" />
    </button>
  );
  const usageOptions = [
    ["all", "近 30 天使用情况"],
    ["stale", `近 30 天无记录（${staleCount}）`],
    ["used", "近 30 天有记录"],
  ];
  if (!project) usageOptions.push(["single", "仅一个项目使用"], ["multiple", "多个项目使用"]);
  const hasFilters = Boolean(queryText.trim() || statusFilter !== "all" || usageFilter !== "all");

  const selectVisible = (checked: boolean) => setSelected((previous) =>
    checked ? [...previous, ...eligible.filter((path) => !previous.includes(path)).slice(0, 100 - previous.length)]
      : previous.filter((path) => !eligible.includes(path)));

  const selectAll = (
    <input
      type="checkbox"
      aria-label="选择当前结果中的技能"
      title="选择当前结果中的技能（最多 100 项）"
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
      {skills.length > 0 && (
        <div className="filter-bar workspace-filter-bar">
          <SearchInput label="搜索已安装技能" placeholder="搜索名称或用途…" value={queryText} onChange={setQueryText} shortcut />
          <label className="filter-facet workspace-status-filter" data-active={statusFilter !== "all" || undefined}>
            <span className="filter-facet-text" aria-hidden="true">
              {statusFilter === "changed" ? `有差异（${changedCount}）` : statusFilter === "unlinked" ? `未关联（${unlinkedCount}）` : statusFilter === "updatable" ? `来源有更新（${githubUpdateCount}）` : "全部同步状态"}
            </span>
            <select aria-label="按同步状态筛选" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as "all" | "changed" | "unlinked" | "updatable")}>
              <option value="all">全部同步状态</option>
              <option value="changed">有差异（{changedCount}）</option>
              <option value="unlinked">未关联（{unlinkedCount}）</option>
              <option value="updatable">来源有更新（{githubUpdateCount}）</option>
            </select>
          </label>
          {usageEnabled && (
            <label className="filter-facet workspace-usage-filter" data-active={usageFilter !== "all" || undefined}>
              <span className="filter-facet-text" aria-hidden="true">{usageOptions.find(([value]) => value === usageFilter)?.[1]}</span>
              <select aria-label="近 30 天使用情况" value={usageFilter} onChange={(event) => setUsageFilter(event.target.value)}>
                {usageOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          )}
          <span className="workspace-usage-mobile-action">{sortButton}</span>
          <span className="result-count" role="status">{hasFilters ? "匹配" : "共"} {matches.length} 项</span>
          {hasFilters && <button type="button" className="text-button" onClick={() => { setQueryText(""); setStatusFilter("all"); setUsageFilter("all"); }}>清除筛选</button>}
          {matches.length > 0 && <label className="workspace-mobile-select-all">{selectAll} 选择当前结果</label>}
          {usageDisabled && <span className="workspace-usage-mobile-action"><span className="workspace-usage-heading">最近使用 {enableUsage}</span></span>}
          {usage?.hint && !usageDisabled && <button className="text-button" type="button" onClick={() => window.dispatchEvent(new Event("skillhub-open-usage-settings"))}>查看统计范围</button>}
          {scannedAt && <span className="workspace-scan-time" title={scannedAt.toLocaleString("zh-CN")}>{scannedAt.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} 更新</span>}
        </div>
      )}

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
              {removableSelected.length > 0 && (
                <button type="button" className="danger" onClick={() => { setRemoveError(""); setRemovingBatch(removableSelected); }}>
                  移出工作区（{removableSelected.length}）
                </button>
              )}
              <button type="button" className="text-button" onClick={() => setSelected([])}>清除选择</button>
            </div>
          )}
        </OverlayStack>
      )}

      {!skills.length ? (
        <PageState title="这里还没有安装技能" description={workspace.scope === "project" ? "从技能库添加，或让 AI 根据项目内容推荐。" : "添加技能后，在对应助手中打开新对话试用。"}>
          <Link to="/">浏览技能库</Link>
          {emptyHint}
        </PageState>
      ) : !matches.length ? (
        <PageState kind="search" title="没有匹配的技能" description="试试其他名称或用途，或在上方清除筛选。" />
      ) : (
        <table className="data-table workspace-skill-table" aria-label="技能列表">
          <thead>
            <tr>
              <th scope="col">{selectAll}</th>
              <th scope="col">技能 / 用途</th>
              <th scope="col" className="workspace-tokens" aria-sort={tokenSort}>{sortButton}</th>
              <th scope="col"><span className="workspace-usage-heading">最近使用 {usageDisabled && enableUsage}</span></th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            {matches.map((skill) => {
              const path = skill.path || ".";
              const query = new URLSearchParams({ workspace: workspaceId, path, root });
              if (skill.problem) {
                return (
                  <tr className="data-entry" key={path}>
                    <td><input type="checkbox" aria-label={`选择 ${skill.name}`} disabled /></td>
                    <td><strong>{skill.name}</strong><span className="entry-summary">{skill.problem}</span></td>
                    <td className="workspace-tokens">—</td>
                    <td className="workspace-usage">{usageDisabled ? "统计已关闭" : "未知"}</td>
                    <td><button type="button" className="text-button" onClick={() => setChecking({ name: skill.name, path })}>检查技能</button></td>
                  </tr>
                );
              }
              const estimate = tokens[path];
              const linkStatus = statuses[path] ?? null;
              const linked = linkedSkill(skill);
              const guide = linked && skillGuide(linked);
              const purpose = linked?.purpose || skill.description;
              const record = usageRecord(skill);
              const last = record?.lastUsedAt;
              const projectCount = record?.projectCount;
              const update = linkStatus?.githubUpdate;
              const difference = linkStatus?.state && linkStatus.state !== "equal" ? statusLabels[linkStatus.state] : "";
              const matchPrefix = linkStatus?.libraryMatch === "exact" ? "库中已有" : "库中同名";
              const matchLabel = linkStatus?.librarySkillName && linkStatus.librarySkillName !== skill.name ? `${matchPrefix} · ${linkStatus.librarySkillName}` : matchPrefix;
              return (
                <tr className="data-entry" key={path} data-selected={selected.includes(path) || undefined}>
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
                    <div className="entry-headline">
                      <Link
                        className="entry-title"
                        to={`/workspace/skill?${query}`}
                        onClick={() => { workspaceNavigation.workspaceId = workspaceId; workspaceNavigation.directory = root; workspaceNavigation.scroll = window.scrollY; }}
                      >
                        {guide?.title ?? skill.name}
                      </Link>
                      {guide && <span className="skill-original-name">{skill.name}</span>}
                      {skill.disabled && (
                        <span
                          className="badge entry-update-badge is-accent"
                          title={skill.disabledReason || "已在 Codex config.toml 中禁用"}
                        >
                          {skill.disabledReason || "已在 Codex 中禁用"}
                        </span>
                      )}
                      {skill.readOnly && (
                        <span
                          className="badge entry-update-badge"
                          title={skill.source ? `来自插件「${skill.source}」（只读）` : "只读来源"}
                        >
                          {skill.source ? `插件 · ${skill.source}` : "只读"}
                        </span>
                      )}
                      {linkStatus?.linked && linkStatus.skillId && (
                        linkStatus.skillName ? (
                          <Link
                            className={`badge entry-update-badge ${difference ? "is-accent" : "is-ok"}`}
                            to={`/skills/${linkStatus.skillId}`}
                            title={linkStatus.problem || `查看已关联的技能库条目：${linkStatus.skillName}`}
                          >
                            {difference || "已关联"}
                          </Link>
                        ) : (
                          <span
                            className="badge entry-update-badge is-accent"
                            title={linkStatus.problem || "关联的技能已不存在，请解除关联后重新选择。"}
                          >
                            关联已失效
                          </span>
                        )
                      )}
                      {linkStatus && !linkStatus.error && !linkStatus.linked && linkStatus.libraryMatch && linkStatus.librarySkillId && (
                        <Link
                          className="badge entry-update-badge"
                          to={`/skills/${linkStatus.librarySkillId}`}
                          title={`技能库中已有${linkStatus.libraryMatch === "exact" ? "相同内容" : "同名"}条目：${linkStatus.librarySkillName || skill.name}`}
                        >
                          {matchLabel}
                        </Link>
                      )}
                      {update?.state === "available" && !update.checkError && !update.saveError && linkStatus?.skillId && linkStatus?.skillName && (
                        <Link className="badge is-accent entry-update-badge" to={`/skills/${linkStatus.skillId}?githubUpdate=1`}>
                          来源有更新
                        </Link>
                      )}
                    </div>
                    {purpose && <span className="entry-summary" title={skill.description}>{purpose}</span>}
                    {path !== "." && path !== skill.name && <span className="hint" title={path}>{path}</span>}
                  </td>
                  <td className="workspace-tokens" title={estimate ? tokenEstimateHint(estimate) : count === null || estimate === null ? "技能内容不可用" : "正在读取技能内容"}>
                    {estimate ? tokenEstimateTotal(estimate).toLocaleString("zh-CN") : count === null || estimate === null ? "—" : "…"}
                  </td>
                  <td className="workspace-usage">
                    {usageDisabled ? "统计已关闭"
                      : last ? <time dateTime={new Date(last * 1000).toISOString()} title={new Date(last * 1000).toLocaleString("zh-CN")}>{new Date(last * 1000).toLocaleString("zh-CN", { hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</time>
                      : !usage || !linkStatus ? "检查中…" : linkStatus.error ? "无法判断" : usage.hint || "近 30 天无记录"}
                    {!project && usageEnabled && record?.projects.length === 1 && <ProjectUsage {...record.projects[0]} />}
                    {!project && usageEnabled && record && record.projects.length > 1 && (
                      <Popover
                        className="workspace-usage-projects"
                        summary={<>{projectCount ? `${projectCount} 个项目` : "项目未知"} · {record.calls} 次 <ChevronDown size={13} aria-hidden="true" /></>}
                      >
                        <div className="popover-panel">
                          <strong>近 30 天调用分布</strong>
                          {record.projects.map(({ path, calls }, index) => (
                            <ProjectUsage key={index} path={path} calls={calls} />
                          ))}
                        </div>
                      </Popover>
                    )}
                  </td>
                  <td className="row-actions-cell">
                    <WorkspaceSkillActions
                      root={root}
                      path={path}
                      name={skill.name}
                      workspaceId={workspaceId}
                      onCheck={() => setChecking({ name: skill.name, path })}
                      status={linkStatus}
                      onRemoved={onRemoved}
                      onCollect={() => setCollecting([localCandidate(root, path)])}
                      readOnly={skill.readOnly}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {checking && <SkillCheck workspace={{ ...workspace, path: root }} item={checking} onClose={() => setChecking(null)} />}
      {updating && (
        <WorkspaceBatchUpdate
          items={updating.flatMap((path) => {
            const skill = skills.find((item) => (item.path || ".") === path);
            const status = statuses[path];
            if (!skill || skill.readOnly || !status?.linked || !status.skillId || !status.targetVersionId || !status.workspaceDigest) return [];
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

      {removingBatch && (
        <Dialog title={`移出所选 ${removingBatch.length} 个技能？`} compact disableClose={removingBusy} onClose={() => setRemovingBatch(null)}>
          <div className="confirm-body">
            <p className="confirm-message">将从当前工作区移除，可在回收站恢复；技能库中的版本不受影响。</p>
            <Failure error={removeError ? `移出失败：${removeError}` : ""} />
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={removingBusy} onClick={() => setRemovingBatch(null)}>取消</button>
              <button
                type="button"
                className="danger"
                disabled={removingBusy}
                onClick={() => void (async () => {
                  setRemovingBusy(true);
                  setRemoveError("");
                  const removedPaths: string[] = [];
                  let lastRecovery = "";
                  let lastError = "";
                  for (const path of removingBatch) {
                    const digest = statuses[path]?.workspaceDigest;
                    if (!digest) continue;
                    try {
                      const res = await manageWorkspaceSkill<{ directory: string }>({ action: "delete", directory: root, path, expectedDigest: digest });
                      removedPaths.push(path);
                      lastRecovery = res.directory;
                    } catch (err) {
                      lastError = message(err);
                    }
                  }
                  setRemovingBusy(false);
                  if (removedPaths.length > 0) {
                    setSelected((previous) => previous.filter((path) => !removedPaths.includes(path)));
                    onRemoved(lastRecovery, `${removedPaths.length} 个技能`);
                  }
                  if (lastError) {
                    setRemoveError(lastError);
                    setRemovingBatch((prev) => prev ? prev.filter((path) => !removedPaths.includes(path)) : null);
                  } else {
                    setRemovingBatch(null);
                  }
                })()}
              >
                {removingBusy ? <Loading>移出中…</Loading> : "确认移出"}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
