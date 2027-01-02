import { t } from "@/i18n";
import { ArrowDown, ArrowUp, ArrowUpDown, BarChart3, ChevronDown, FileText, FolderPlus, History, RefreshCw, SlidersHorizontal, Sparkles, Trash2 } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { getWorkspaceSkill, getSkillhubMcp, listProjectRecommendations, listUserWorkspaces, listWorkspaceStatuses, manageWorkspaceSkill, scanProject } from "@/generated/api-client";
import { useI18n } from "@/i18n/context";
import { cachedFetch } from "./request-cache";
import { canPickDirectory, fetchAllSkills, localCandidate, message, pickDirectory, type Candidate, type Skill } from "./library-api";
import { hasTaskGuide, localizedGuideTitle, matchesTask, showGuideOriginalName, skillGuide } from "./skill-guide";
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
import { WorkspaceAdd, WorkspaceBatchUpdate, WorkspaceSkillActions, WorkspaceTrash, statusLabel, type WorkspaceLinkStatus } from "./workspace-manage";
import { findUserPreset, userPresets } from "./workspace-presets";
import { GlobalInstructionsDialog } from "./global-instructions-dialog";
import { findWorkspaceConflict } from "./workspace-conflicts";
import {
  defaults,
  persistCreateWorkspace,
  persistDeleteWorkspace,
  persistUpdateWorkspace,
  workspaceDirectories,
  workspaceNavigation,
  type Workspace,
  type WorkspaceContext,
} from "./workspace-state";

type UserResult = { id: string; name: string; path: string; skills?: Candidate[]; missing?: boolean; error?: string };
const EmojiPicker = lazy(() => import("emoji-picker-react"));

function UserPresetPicker({ item, home, onChange }: { item: Workspace; home: string; onChange: (item: Workspace) => void }) {
  const { t } = useI18n();
  const [selected, setSelected] = useState("");

  return (
    <div className="field-stack">
      <span className="field-label">{t("workspace.quickSelect")}</span>
      <div className="preset-grid" role="group" aria-label={t("workspace.quickSelectAria")}>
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
          <span>{t("workspace.custom")}</span>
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
        aria-label={t("ws.chooseIcon")}
        aria-haspopup="dialog"
        onClick={() => { setMode("icons"); setQuery(""); reposition(); }}
      >
        {preset
          ? <img className={"monochrome" in preset ? "workspace-brand-monochrome" : undefined} src={preset.icon} alt="" />
          : <ProjectIcon icon={item.icon} color={item.iconColor} size={20} />}
      </button>
      {position && createPortal(
        <Dialog
          title={t("ws.chooseIcon")}
          className="project-icon-dialog"
          focusDialog
          dismissOnBackdrop
          style={{ top: position.top, left: position.left, maxHeight: `calc(100dvh - ${position.top + 16}px)` }}
          onClose={() => setPosition(null)}
        >
          <div className="project-icon-panel">
            <div className="project-icon-tabs" role="group" aria-label={t("ws.iconType")}>
              <button type="button" aria-pressed={mode === "icons"} onClick={() => setMode("icons")}>{t("ws.icon")}</button>
              <button type="button" aria-pressed={mode === "emoji"} onClick={() => setMode("emoji")}>{t("ws.emoji")}</button>
              {item.icon && (
                <button type="button" className="project-icon-reset" onClick={() => onChange({ ...item, icon: undefined, iconColor: undefined })}>{t("ws.reset")}</button>
              )}
            </div>
            {mode === "icons" ? (
              <>
                <SearchInput label={t("ws.searchIcon")} placeholder={t("ws.searchIcon")} value={query} onChange={setQuery} />
                <div className="project-icon-colors" role="group" aria-label={t("ws.iconColor")}>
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
                <div className={`project-icon-grid project-icon-color-${selectedColor}`} role="group" aria-label={t("ws.chooseIcon")}>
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
                {matches.length === 0 && <p className="hint">{t("ws.noIcon")}</p>}
              </>
            ) : (
              <Suspense fallback={<p className="hint"><Loading>{t("ws.loadingEmoji")}</Loading></p>}>
                <EmojiPicker
                  width="100%"
                  height={Math.min(330, Math.max(160, window.innerHeight - position.top - 150))}
                  theme={document.documentElement.dataset.theme === "dark" ? "dark" : "light"}
                  emojiStyle="native"
                  searchPlaceholder={t("ws.searchEmoji")}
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
  const { t } = useI18n();
  const { state, setState, storageError } = useOutletContext<WorkspaceContext>();
  const [searchParams, setSearchParams] = useSearchParams();
  const [editing, setEditing] = useState<Workspace | null>(null);
  const [activeDirectory, setActiveDirectory] = useState("");
  const [choosingDirectory, setChoosingDirectory] = useState(false);
  const choosingDirectoryRef = useRef(false);
  const [savingWorkspace, setSavingWorkspace] = useState(false);
  const savingWorkspaceRef = useRef(false);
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

  async function chooseDirectory() {
    if (!editing || choosingDirectoryRef.current || savingWorkspaceRef.current) return;
    choosingDirectoryRef.current = true;
    setChoosingDirectory(true);
    setFeedback("");
    try {
      const picked = await pickDirectory();
      if (!picked) return;
      const normalized = picked.replace(/\/+$/, "") || "/";
      setEditing((current) => {
        if (current?.id !== editing.id) return current;
        const name = current.scope === "project" && !current.name.trim()
          ? workspaceProjectRoot(normalized).split("/").filter(Boolean).pop() || ""
          : current.name;
        return {
          ...current,
          name,
          path: normalized,
          projectRoot: current.scope === "project" ? workspaceProjectRoot(normalized) : current.projectRoot,
        };
      });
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
    savingWorkspaceRef.current = true;
    setSavingWorkspace(true);
    try {
      const isProject = editing.scope === "project";
      const rawPath = editing.path.trim().replace(/\/+$/, "") || (editing.path.trim().startsWith("/") ? "/" : "");
      if (!editing.name.trim() || !rawPath.startsWith("/")) {
        setFeedback(t("ws.namePath"));
        return;
      }
      let path = rawPath;
      const projectRoot = isProject ? workspaceProjectRoot(rawPath) : undefined;
      if (isProject && projectRoot === rawPath) {
        try {
          const response = await scanProject<{ detectedDirectory?: string }>({ projectPath: rawPath, detectSkillDirectory: true });
          path = response.detectedDirectory || rawPath;
        } catch (error) {
          setFeedback(t("ws.detectError", { error: message(error) }));
          return;
        }
      }
      const item = {
        ...editing,
        name: editing.name.trim(),
        path,
        projectRoot,
      };
      const ownPaths = workspaceDirectories(item);
      if (ownPaths.some((dir) => !dir.startsWith("/"))) {
        setFeedback(t("ws.skillsPath"));
        return;
      }
      const others = state.items.map((other) => ({ ...other, path: other.path || userResults.find((entry) => entry.id === other.id)?.path || "" }));
      try {
        const conflict = await findWorkspaceConflict(item, others);
        if (conflict?.kind === "internal") {
          setFeedback(t("ws.overlap"));
          return;
        }
        if (conflict?.kind === "workspace") {
          setFeedback(t("ws.conflict", { name: conflict.workspace.name, path: conflict.workspace.path }));
          return;
        }
      } catch (error) {
        setFeedback(t("ws.conflictError", { error: message(error) }));
        return;
      }
      const exists = state.items.some((other) => other.id === item.id);
      let saved: Workspace = item;
      try {
        saved = exists
          ? await persistUpdateWorkspace(item, Math.max(0, state.items.findIndex((other) => other.id === item.id)))
          : await persistCreateWorkspace(item, state.items.length);
      } catch (error) {
        setFeedback(message(error));
        return;
      }
      setState((previous) => ({
        ...previous,
        items: previous.items.some((other) => other.id === saved.id) ? previous.items.map((other) => other.id === saved.id ? saved : other) : [...previous.items, saved],
        selected: saved.id,
      }));
      if (saved.id !== selected.id || saved.path !== selected.path) setResult(null);
      setFeedback("");
      setEditing(null);
      setUndo(null);
      setNoticePersistent(false);
      setNotice(t("ws.saved"));
    } finally {
      savingWorkspaceRef.current = false;
      setSavingWorkspace(false);
    }
  }

  async function remove() {
    if (builtIn) return;
    const ok = await confirm({
      title: t("ws.removeTitle", { name: selected.name }),
      message: t("ws.removeMessage"),
      confirmLabel: t("ui.remove"),
      danger: true,
    });
    if (!ok) return;
    try {
      await persistDeleteWorkspace(selected.id);
    } catch (error) {
      setFeedback(message(error));
      return;
    }
    setState((previous) => ({ ...previous, items: previous.items.filter((item) => item.id !== selected.id), selected: defaults[0].id }));
    setResult(null);
    setFeedback("");
    setBusy(false);
    setNoticePersistent(false);
    setNotice(t("ws.removed"));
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
    setNotice(t("ws.trashed", { name }));
  }

  async function undoRemoval() {
    if (!undo) return;
    setUndoBusy(true);
    setFeedback("");
    try {
      const reply = await manageWorkspaceSkill<{ warning?: string }>({ action: "restore", directory: selectedPath, path: undo.path });
      scan();
      setNoticePersistent(!!reply.warning);
      setNotice(reply.warning || t("ws.restored", { name: undo.name }));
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
          {undoBusy ? <Loading>{t("ws.restoring")}</Loading> : t("review.undo")}
        </button>
      )}
      dismiss={() => { setNotice(""); setNoticePersistent(false); setUndo(null); }}
    />
  ) : null;

  const prompt = useRecommendationPrompt();
  const promptText = formatRecommendationPrompt(prompt.template, selectedProjectRoot);

  const emptyHint = selected.scope === "project" && selectedProjectRoot && !projectRecommendation ? (
    <div className="action-row">
      {mcpSupported && !mcpRunning && <Link to="/mcp">{t("review.connect.ai.assistants")}</Link>}
      {promptText && <CopyButton value={promptText} label={t("ws.copyPrompt")} variant="primary" withIcon />}
    </div>
  ) : null;

  const showDefaultList = Boolean(defaultWorkspace && defaultResult && !defaultResult.missing && !defaultResult.error);
  const showProjectList = Boolean(!defaultWorkspace && result?.path === selectedPath);

  return (
    <main className="page-shell">
      <div className="page-toolbar">
        <h1 className="page-heading">{selected.id === "user-agents" && selected.name === "共享技能" ? t("workspace.shared") : selected.name}</h1>
      </div>
      {storageError && <p className="inline-alert" role="alert">{t("ws.storageError")}</p>}
      <div className="workspace-mobile-switch">
        <label>
          <span className="sr-only">{t("remaining.workspace")}</span>
          <select value={state.selected} onChange={(event) => setState((previous) => ({ ...previous, selected: event.target.value }))}>
            <optgroup label={t("nav.userWorkspaces")}>{state.items.filter((item) => item.scope === "user").map((item) => <option key={item.id} value={item.id}>{item.id === "user-agents" && item.name === "共享技能" ? t("workspace.shared") : item.name}</option>)}</optgroup>
            <optgroup label={t("ui.project")}>{state.items.filter((item) => item.scope === "project").map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>
          </select>
        </label>
        <Menu label={t("workspace.addMenu")}>
          <button type="button" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: "", scope: "user", path: "" }); }}>{t("workspace.addAssistant")}</button>
          <button type="button" onClick={() => { setFeedback(""); setEditing({ id: crypto.randomUUID(), name: "", scope: "project", path: "" }); }}>{t("workspace.dialog.addProject")}</button>
        </Menu>
      </div>

      <div className="workspace-layout">
        <section aria-label={t("workspace.detailsAria")}>
          <div className="workspace-detail-heading">
            <div className="workspace-target" title={selectedPath || undefined}>
              {selectedPath ? (
                <>{selected.scope === "project" ? t("workspace.skillDirLabel") : t("workspace.installLocation")}: <code>{selectedPath}</code></>
              ) : defaultWorkspace ? (userError ? t("workspace.dirUnavailable") : <Loading>{t("workspace.dirLoading")}</Loading>) : t("workspace.dirUnset")}
            </div>
            {selected.scope === "project" && workspaceDirectories(selected).length > 1 && <label>{t("ws.switchDir")} <select value={selectedPath} onChange={(event) => { setActiveDirectory(event.target.value); setUndo(null); }}>{workspaceDirectories(selected).map((dir) => <option key={dir} value={dir}>{dir}</option>)}</select></label>}
            <div className="action-row">
              <button type="button" disabled={!selectedPath} onClick={() => { setInitialSkillId(""); setAdding(true); }}>{t("workspace.addSkill")}</button>
              {(() => {
                const scanning = busy || (defaultWorkspace && userLoading);
                const scanLabel = scanning ? t("workspace.state.scanning") : defaultWorkspace || result ? t("workspace.rescan") : t("workspace.scan");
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
                const label = pendingCount > 0 ? t("ws.recommendationsCount", { count: pendingCount }) : t("ws.recommendations");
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
                    aria-label={t("workspace.usage")}
                    title={t("workspace.usage")}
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
                  aria-label={t("workspace.globalInstructions")}
                  title={t("workspace.globalInstructions")}
                  onClick={() => setGlobalInstructionsOpen(true)}
                >
                  <FileText size={15} strokeWidth={1.7} aria-hidden="true" />
                </button>
              )}
              <button type="button" className="secondary workspace-recovery" title={t("workspace.history")} aria-label={t("workspace.history")} disabled={!selectedPath || !!defaultResult?.missing} onClick={() => setHistoryOpen(true)}>
                <History size={16} strokeWidth={1.7} aria-hidden="true" /><span>{t("workspace.history")}</span>
              </button>
              <button type="button" className="secondary workspace-recovery" title={t("workspace.trash")} aria-label={t("workspace.trash")} disabled={!selectedPath || !!defaultResult?.missing} onClick={() => setTrashOpen(true)}>
                <Trash2 size={16} strokeWidth={1.7} aria-hidden="true" /><span>{t("workspace.trash")}</span>
              </button>
              {!builtIn && <Menu label={t("workspace.more")}>
                    <button type="button" onClick={() => { setFeedback(""); setEditing({ ...selected }); }}>
                      {selected.path ? t("workspace.edit") : t("workspace.setDir")}
                    </button>
                    <hr />
                    <button className="danger-text" type="button" onClick={() => void remove()}>{t("workspace.remove")}</button>
              </Menu>}
            </div>
          </div>

          {feedback && !editing && <p className="inline-alert" role="alert">{feedback}</p>}
          {!defaultWorkspace && scanError && <LoadError title={/too many requests|429/i.test(scanError) ? t("workspace.error.tooManyRequests") : t("workspace.error.loadFailed")} error={/too many requests|429/i.test(scanError) ? t("workspace.error.tooManyRequests") : scanError} retry={scan} stale={showProjectList} />}
          {defaultWorkspace && userError && <LoadError title={t("workspace.error.loadLocationFailed")} error={userError} retry={scan} stale={showDefaultList} />}
          {defaultWorkspace && !userError && defaultResult?.missing && (
            <PageState title={t("workspace.empty.title")} description={t("workspace.empty.locationDesc")}>
              <Link to="/">{t("workspace.empty.browseLibrary")}</Link>
            </PageState>
          )}
          {defaultWorkspace && !userError && defaultResult?.error && <LoadError title={t("workspace.error.loadLocationFailed")} error={defaultResult.error} retry={scan} />}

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
              <strong>{busy ? <Loading>{t("workspace.state.scanning")}</Loading> : selected.path ? t("workspace.state.ready") : t("workspace.state.setupDir")}</strong>
              {!busy && !selected.path && <p>{t("workspace.state.setupDirHint")}</p>}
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
        <Dialog title={t("workspace.dialog.recommendTitle", { name: selected.name })} compact onClose={() => setPromptOpen(false)}>
          <RecommendationGuide
            prompt={prompt}
            text={promptText}
            needsConnection={!!mcpSupported && !mcpRunning}
            onClose={() => setPromptOpen(false)}
          >
            <Link to={`/discover/recommendations?project=${encodeURIComponent(selectedProjectRoot)}`} onClick={() => setPromptOpen(false)}>{t("workspace.dialog.viewRecommendations")}</Link>
          </RecommendationGuide>
        </Dialog>
      )}

      {editing && (() => {
        const isExisting = state.items.some((item) => item.id === editing.id);
        const isProject = editing.scope === "project";
        const closeDialog = () => { setEditing(null); setFeedback(""); };
        return (
          <Dialog
            title={isExisting ? t("workspace.edit") : isProject ? t("workspace.dialog.addProject") : t("workspace.dialog.addUser")}
            compact
            disableClose={choosingDirectory || savingWorkspace}
            onClose={closeDialog}
          >
            <form onSubmit={save} className="form-stack">
              {!isProject && !isExisting && (
                <UserPresetPicker key={editing.id} item={editing} home={home} onChange={setEditing} />
              )}
              <div className="field-stack">
                <label className="field-label" htmlFor="project-name">{t("workspace.dialog.nameLabel")}</label>
                <div className="project-name-row">
                  <ProjectIconPicker key={editing.id} item={editing} onChange={setEditing} />
                  <input
                    id="project-name"
                    autoFocus
                    disabled={savingWorkspace}
                    placeholder={isProject ? t("workspace.dialog.projectPlaceholder") : t("workspace.dialog.workspacePlaceholder")}
                    value={editing.name}
                    onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                    required
                  />
                </div>
              </div>
              <div className="field-stack">
                <label className="field-label" htmlFor="workspace-directory">{isProject ? t("workspace.dialog.projectFolder") : t("workspace.dialog.skillDir")}</label>
                <div className="field-card">
                  <div className="field-card-heading">
                    <FolderPlus size={19} strokeWidth={1.7} aria-hidden="true" />
                    <span>{canPickDirectory ? t("workspace.dialog.localFolder") : t("workspace.dialog.backendFolder")}</span>
                    {canPickDirectory && (
                      <button type="button" className="secondary" disabled={choosingDirectory || savingWorkspace} onClick={() => void chooseDirectory()}>
                        {choosingDirectory ? <Loading>{t("workspace.opening")}</Loading> : editing.path ? t("workspace.changeDir") : t("workspace.addFolder")}
                      </button>
                    )}
                  </div>
                  <input
                    id="workspace-directory"
                    disabled={savingWorkspace}
                    value={editing.path}
                    onChange={(event) => { setFeedback(""); setEditing({ ...editing, path: event.target.value }); }}
                    placeholder={isProject ? t("ws.projectPath") : t("ws.directoryPath")}
                    required
                  />
                  {isProject && <p className="hint">{t("ws.projectHelp")}</p>}
                </div>
              </div>
              <Failure error={feedback} />
              <div className="dialog-actions">
                <button type="button" className="secondary" disabled={choosingDirectory || savingWorkspace} onClick={closeDialog}>{t("common.cancel")}</button>
                <button type="submit" disabled={choosingDirectory || savingWorkspace}>
                  {isExisting ? t("workspace.saveChanges") : isProject ? t("workspace.dialog.addProject") : t("workspace.addWorkspace")}
                </button>
              </div>
            </form>
          </Dialog>
        );
      })()}
      {confirmDialog}
    </main>
  );
}

function ProjectUsage({ path, calls }: { path: string; calls: number }) {
  const { t } = useI18n();
  const name = path.split(/[\\/]/).filter(Boolean).pop() || path || t("workspace.usage.unknownProject");
  return (
    <div className="workspace-project-line" title={t(calls === 1 ? "workspace.usage.projectDetailOne" : "workspace.usage.projectDetail", { name: path || t("workspace.usage.unknownProject"), count: calls })}>
      <span>{name}</span>
      <span>{t(calls === 1 ? "stats.callsCountOne" : "stats.callsCount", { count: calls })}</span>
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
  const { locale, t } = useI18n();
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
  const usageDisabled = usage?.reason === "disabled";
  const enableUsage = <button className="text-button workspace-usage-action" type="button" onClick={() => window.dispatchEvent(new Event("skillhub-open-usage-settings"))}>{t("ws.enableUsage")}</button>;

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
      for (const path of directoryToPath.values()) next[path] ??= { error: t("ws.noLinkInfo") };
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
      title={count === null ? t("ws.estimateUnavailable") : tokenSort === "ascending" ? t("ws.sortDefault") : tokenSort === "descending" ? t("ws.sortAsc") : t("ws.sortDesc")}
      onClick={() => setTokenSort(tokenSort === "none" ? "descending" : tokenSort === "descending" ? "ascending" : "none")}
    >
      {t("workspace.tokens.header")} <SortIcon size={13} aria-hidden="true" />
    </button>
  );
  const usageOptions = [
    ["all", t("workspace.filter.usageLabel")],
    ["stale", t("workspace.filter.usageStale", { count: staleCount })],
    ["used", t("workspace.filter.usageUsed")],
  ];
  if (!project) usageOptions.push(["single", t("workspace.filter.usageSingle")], ["multiple", t("workspace.filter.usageMultiple")]);
  const hasFilters = Boolean(queryText.trim() || statusFilter !== "all" || usageFilter !== "all");

  const selectVisible = (checked: boolean) => setSelected((previous) =>
    checked ? [...previous, ...eligible.filter((path) => !previous.includes(path)).slice(0, 100 - previous.length)]
      : previous.filter((path) => !eligible.includes(path)));

  const selectAll = (
    <input
      type="checkbox"
      aria-label={t("workspace.selectResults")}
      title={t("workspace.selectResultsLimit")}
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
          <SearchInput label={t("workspace.filter.searchLabel")} placeholder={t("workspace.filter.searchPlaceholder")} value={queryText} onChange={setQueryText} shortcut />
          <label className="filter-facet workspace-status-filter" data-active={statusFilter !== "all" || undefined}>
            <span className="filter-facet-text" aria-hidden="true">
              {statusFilter === "changed" ? t("workspace.filter.statusChanged", { count: changedCount }) : statusFilter === "unlinked" ? t("workspace.filter.statusUnlinked", { count: unlinkedCount }) : statusFilter === "updatable" ? t("workspace.filter.statusUpdatable", { count: githubUpdateCount }) : t("workspace.filter.statusAll")}
            </span>
            <select aria-label={t("workspace.filter.statusLabel")} value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as "all" | "changed" | "unlinked" | "updatable")}>
              <option value="all">{t("workspace.filter.statusAll")}</option>
              <option value="changed">{t("workspace.filter.statusChanged", { count: changedCount })}</option>
              <option value="unlinked">{t("workspace.filter.statusUnlinked", { count: unlinkedCount })}</option>
              <option value="updatable">{t("workspace.filter.statusUpdatable", { count: githubUpdateCount })}</option>
            </select>
          </label>
          {usageEnabled && (
            <label className="filter-facet workspace-usage-filter" data-active={usageFilter !== "all" || undefined}>
              <span className="filter-facet-text" aria-hidden="true">{usageOptions.find(([value]) => value === usageFilter)?.[1]}</span>
              <select aria-label={t("workspace.filter.usageLabel")} value={usageFilter} onChange={(event) => setUsageFilter(event.target.value)}>
                {usageOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          )}
          <span className="workspace-usage-mobile-action">{sortButton}</span>
          <span className="result-count" role="status">{hasFilters ? t("workspace.filter.matched", { count: matches.length }) : t("workspace.filter.total", { count: matches.length })}</span>
          {hasFilters && <button type="button" className="text-button" onClick={() => { setQueryText(""); setStatusFilter("all"); setUsageFilter("all"); }}>{t("workspace.filter.clear")}</button>}
          {matches.length > 0 && <label className="workspace-mobile-select-all">{selectAll} {t("workspace.filter.selectCurrent")}</label>}
          {usageDisabled && <span className="workspace-usage-mobile-action"><span className="workspace-usage-heading">{t("workspace.table.colRecentUsage")} {enableUsage}</span></span>}
          {usage?.hint && !usageDisabled && <button className="text-button" type="button" onClick={() => window.dispatchEvent(new Event("skillhub-open-usage-settings"))}>{t("workspace.filter.viewUsageScope")}</button>}
          {scannedAt && <span className="workspace-scan-time" title={scannedAt.toLocaleString(locale)}>{t("workspace.filter.updatedAt", { time: scannedAt.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) })}</span>}
        </div>
      )}

      {(noticeOverlay || selected.length > 0) && (
        <OverlayStack>
          {noticeOverlay}
          {selected.length > 0 && (
            <div className="action-row selection-bar" role="group" aria-label={t("workspace.batch.aria")}>
              <span role="status">
                {t("workspace.batch.selected", { count: selected.length })}{selected.length === 100 && t("workspace.batch.limitReached")}{hiddenCount > 0 && t("workspace.batch.hiddenCount", { count: hiddenCount })}
              </span>
              {updatableSelected.length > 0 && (
                <button type="button" onClick={() => setUpdating(updatableSelected)}>
                  {t("workspace.batch.updateToDefault", { count: updatableSelected.length })}
                </button>
              )}
              <button type="button" className="secondary" onClick={() => setCollecting(selected.map((path) => localCandidate(root, path)))}>
                {t("workspace.batch.saveToLibrary")}
              </button>
              {removableSelected.length > 0 && (
                <button type="button" className="danger" onClick={() => { setRemoveError(""); setRemovingBatch(removableSelected); }}>
                  {t("workspace.batch.remove", { count: removableSelected.length })}
                </button>
              )}
              <button type="button" className="text-button" onClick={() => setSelected([])}>{t("workspace.batch.clear")}</button>
            </div>
          )}
        </OverlayStack>
      )}

      {!skills.length ? (
        <PageState title={t("workspace.empty.title")} description={workspace.scope === "project" ? t("workspace.empty.projectDesc") : t("workspace.empty.userDesc")}>
          <Link to="/">{t("workspace.empty.browseLibrary")}</Link>
          {emptyHint}
        </PageState>
      ) : !matches.length ? (
        <PageState kind="search" title={t("workspace.empty.noMatchTitle")} description={t("workspace.empty.noMatchDesc")} />
      ) : (
        <table className="data-table workspace-skill-table" aria-label={t("workspace.table.aria")}>
          <thead>
            <tr>
              <th scope="col">{selectAll}</th>
              <th scope="col">{t("workspace.table.colSkill")}</th>
              <th scope="col" className="workspace-tokens" aria-sort={tokenSort}>{sortButton}</th>
              <th scope="col"><span className="workspace-usage-heading">{t("workspace.table.colRecentUsage")} {usageDisabled && enableUsage}</span></th>
              <th scope="col">{t("workspace.table.colActions")}</th>
            </tr>
          </thead>
          <tbody>
            {matches.map((skill) => {
              const path = skill.path || ".";
              const query = new URLSearchParams({ workspace: workspaceId, path, root });
              if (skill.problem) {
                return (
                  <tr className="data-entry" key={path}>
                    <td><input type="checkbox" aria-label={t("workspace.selectSkill", { name: skill.name })} disabled /></td>
                    <td><strong>{skill.name}</strong><span className="entry-summary">{skill.problem}</span></td>
                    <td className="workspace-tokens">—</td>
                    <td className="workspace-usage">{usageDisabled ? t("workspace.usage.disabled") : t("ui.unknown")}</td>
                    <td><button type="button" className="text-button" onClick={() => setChecking({ name: skill.name, path })}>{t("install.check")}</button></td>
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
              const difference = linkStatus?.state && linkStatus.state !== "equal" ? statusLabel(linkStatus.state) : "";
              const matchPrefix = t(linkStatus?.libraryMatch === "exact" ? "workspace.matchExact" : "workspace.matchName");
              const matchLabel = linkStatus?.librarySkillName && linkStatus.librarySkillName !== skill.name ? `${matchPrefix} · ${linkStatus.librarySkillName}` : matchPrefix;
              return (
                <tr className="data-entry" key={path} data-selected={selected.includes(path) || undefined}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={t("workspace.selectSkill", { name: skill.name })}
                      title={selected.length >= 100 && !selected.includes(path) ? t("workspace.selectLimit") : undefined}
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
                        {localizedGuideTitle(guide, skill.name, locale)}
                      </Link>
                      {showGuideOriginalName(guide, locale) && <span className="skill-original-name">{skill.name}</span>}
                      {skill.disabled && (
                        <span
                          className="badge entry-update-badge is-accent"
                          title={skill.disabledReason || t("ws.disabledConfig")}
                        >
                          {skill.disabledReason || t("ws.disabled")}
                        </span>
                      )}
                      {skill.readOnly && (
                        <span
                          className="badge entry-update-badge"
                          title={skill.source ? t("ws.pluginSource", { name: skill.source }) : t("ws.readOnlySource")}
                        >
                          {skill.source ? t("ws.plugin", { name: skill.source }) : t("ws.readOnly")}
                        </span>
                      )}
                      {linkStatus?.linked && linkStatus.skillId && (
                        linkStatus.skillName ? (
                          <Link
                            className={`badge entry-update-badge ${difference ? "is-accent" : "is-ok"}`}
                            to={`/skills/${linkStatus.skillId}`}
                            title={linkStatus.problem || t("ws.viewLinked", { name: linkStatus.skillName })}
                          >
                            {difference || t("remaining.linked")}
                          </Link>
                        ) : (
                          <span
                            className="badge entry-update-badge is-accent"
                            title={linkStatus.problem || t("ws.invalidLink")}
                          >
                            {t("ws.linkExpired")}
                          </span>
                        )
                      )}
                      {linkStatus && !linkStatus.error && !linkStatus.linked && linkStatus.libraryMatch && linkStatus.librarySkillId && (
                        <Link
                          className="badge entry-update-badge"
                          to={`/skills/${linkStatus.librarySkillId}`}
                          title={t(linkStatus.libraryMatch === "exact" ? "workspace.matchExactTitle" : "workspace.matchNameTitle", { name: linkStatus.librarySkillName || skill.name })}
                        >
                          {matchLabel}
                        </Link>
                      )}
                      {update?.state === "available" && !update.checkError && !update.saveError && linkStatus?.skillId && linkStatus?.skillName && (
                        <Link className="badge is-accent entry-update-badge" to={`/skills/${linkStatus.skillId}?githubUpdate=1`}>
                          {t("ws.updateAvailable")}
                        </Link>
                      )}
                    </div>
                    {purpose && <span className="entry-summary" title={skill.description}>{purpose}</span>}
                    {path !== "." && path !== skill.name && <span className="hint" title={path}>{path}</span>}
                  </td>
                  <td className="workspace-tokens" title={estimate ? tokenEstimateHint(estimate) : count === null || estimate === null ? t("ws.contentUnavailable") : t("ws.loadingContent")}>
                    {estimate ? tokenEstimateTotal(estimate).toLocaleString(locale) : count === null || estimate === null ? "—" : "…"}
                  </td>
                  <td className="workspace-usage">
                    {usageDisabled ? t("workspace.usage.disabled")
                      : last ? <time dateTime={new Date(last * 1000).toISOString()} title={new Date(last * 1000).toLocaleString(locale)}>{new Date(last * 1000).toLocaleString(locale, { hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</time>
                      : !usage || !linkStatus ? t("workspace.usage.checking") : linkStatus.error ? t("workspace.usage.unknown") : usage.hint || t("workspace.usage.empty")}
                    {!project && usageEnabled && record?.projects.length === 1 && <ProjectUsage {...record.projects[0]} />}
                    {!project && usageEnabled && record && record.projects.length > 1 && (
                      <Popover
                        className="workspace-usage-projects"
                        summary={<>{projectCount ? t("workspace.usage.projects", { count: projectCount }) : t("workspace.usage.unknownProject")} · {t(record.calls === 1 ? "stats.callsCountOne" : "stats.callsCount", { count: record.calls })} <ChevronDown size={13} aria-hidden="true" /></>}
                      >
                        <div className="popover-panel">
                          <strong>{t("workspace.usage.distribution")}</strong>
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
        <Dialog title={t("ws.removeBatchTitle", { count: removingBatch.length })} compact disableClose={removingBusy} onClose={() => setRemovingBatch(null)}>
          <div className="confirm-body">
            <p className="confirm-message">{t("ws.removeBatchHelp")}</p>
            <Failure error={removeError ? t("ws.removeError", { error: removeError }) : ""} />
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={removingBusy} onClick={() => setRemovingBatch(null)}>{t("common.cancel")}</button>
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
                    onRemoved(lastRecovery, t("install.skills", { count: removedPaths.length }));
                  }
                  if (lastError) {
                    setRemoveError(lastError);
                    setRemovingBatch((prev) => prev ? prev.filter((path) => !removedPaths.includes(path)) : null);
                  } else {
                    setRemovingBatch(null);
                  }
                })()}
              >
                {removingBusy ? <Loading>{t("ws.removing")}</Loading> : t("ws.confirmRemove")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
