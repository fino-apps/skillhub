import { FolderPlus, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import {
  deleteProjectRecommendation,
  dismissProjectRecommendationItem,
  getProjectRecommendation,
  getSkillhubMcp,
  listFacets,
  listProjectRecommendations,
  manageWorkspaceSkill,
  scanProject,
} from "@/generated/api-client";
import { isGitHubSource } from "./discovery-batch";
import { buildInstalledDiscoveryIndex, discoveryInstalledMatch, type InstalledDiscoveryIndex } from "./discovery-batch-state";
import GitHubIntake from "./github-intake";
import { canPickDirectory, fetchAllSkills, message, pickDirectory, type Candidate, type Facets, type Skill } from "./library-api";
import { Loading } from "./loading";
import {
  buildCustomSkillPrompt,
  buildRecommendationPrompt,
  compactProjectPath,
  normalizeProjectPath,
  projectSkillDirectories,
  projectSkillsSubdir,
  workspaceProjectRoot,
  type CustomSkillProposal,
} from "./recommendation-prompt";
import { CopyButton, Dialog, Failure, Menu, OperationFeedback, OverlayStack, Popover, SearchInput, Tabs, useConfirm } from "./skill-ui";
import { formatAgentLabel, useRecommendationRunner } from "./use-recommendation-runner";
import type { WorkspaceContext } from "./workspace-state";

type RecommendationSummary = {
  id: string;
  projectPath: string;
  projectName: string;
  sourceClient?: string;
  projectTags?: string[];
  summary?: string;
  pendingLocalCount?: number;
  pendingDiscoveryCount?: number;
  pendingCustomCount?: number;
  createTime?: string;
  updateTime?: string;
};

type LocalRecommendationItem = {
  skillId: string;
  priority?: string;
  reason?: string;
  dismissed?: boolean;
  missing?: boolean;
  skill?: Skill;
};

type DiscoveryRecommendationItem = {
  provider?: string;
  externalId: string;
  name: string;
  source: string;
  reason?: string;
  dismissed?: boolean;
};

type RecommendationDetail = {
  id: string;
  projectPath: string;
  projectName: string;
  sourceClient?: string;
  projectTags?: string[];
  summary?: string;
  localSkills?: LocalRecommendationItem[];
  discoverySkills?: DiscoveryRecommendationItem[];
  customProposals?: CustomSkillProposal[];
  createTime?: string;
  updateTime?: string;
};

type InstallTargetItem = {
  skillId: string;
  versionId: string;
  name: string;
};

type SectionTab = "all" | "local" | "discovery" | "custom";

const EMPTY_INSTALLED: InstalledDiscoveryIndex = { repos: new Set(), skills: new Map() };
const PRIORITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };
const FAILURE_STORAGE_KEY = "skillhub-recommendation-dismissed-failure";
const INSTALL_DIR_PRESETS = [".agents/skills", ".claude/skills", ".codex/skills"] as const;

function parseSectionTab(raw: string | null): SectionTab {
  if (raw === "local" || raw === "discovery" || raw === "custom") return raw;
  return "all";
}

function priorityLabel(priority?: string): string {
  if (priority === "high") return "推荐优先";
  if (priority === "low") return "按需了解";
  return "可选增强";
}

function pendingTotal(item: RecommendationSummary): number {
  return (item.pendingLocalCount ?? 0) + (item.pendingDiscoveryCount ?? 0) + (item.pendingCustomCount ?? 0);
}

function formatRelativeTime(raw: string): string {
  const time = new Date(raw).getTime();
  if (Number.isNaN(time)) return "";
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(raw).toLocaleDateString("zh-CN");
}

function formatTime(raw?: string): string {
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString("zh-CN", { hour12: false });
}

export default function RecommendationsPage() {
  const { state: workspaceState, setState: setWorkspaceState, libraryRevision } = useOutletContext<WorkspaceContext>();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const requestedId = params.get("id")?.trim() || "";
  const requestedProject = normalizeProjectPath(params.get("project") || "");
  const sectionTab = parseSectionTab(params.get("tab"));

  const projectWorkspaces = useMemo(
    () => workspaceState.items.filter((item) => item.scope === "project" && item.path.trim()),
    [workspaceState.items],
  );

  const [mcpSupported, setMcpSupported] = useState<boolean | null>(null);
  const [mcpRunning, setMcpRunning] = useState(false);
  const [summaries, setSummaries] = useState<RecommendationSummary[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<RecommendationDetail | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [lastInstalledTarget, setLastInstalledTarget] = useState<{ projectName: string; directory: string } | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);
  const [projectQuery, setProjectQuery] = useState("");
  const [dismissedFailure, setDismissedFailureState] = useState(() => {
    try {
      return localStorage.getItem(FAILURE_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const setDismissedFailure = useCallback((key: string) => {
    setDismissedFailureState(key);
    try {
      localStorage.setItem(FAILURE_STORAGE_KEY, key);
    } catch {
      // Ignore storage failures.
    }
  }, []);

  const [promptDialogOpen, setPromptDialogOpen] = useState(false);
  const [promptPath, setPromptPath] = useState(() => requestedProject || workspaceProjectRoot(projectWorkspaces[0]?.path || ""));
  const [selectedSkillIds, setSelectedSkillIds] = useState<Set<string>>(new Set());
  const [installedSkillNames, setInstalledSkillNames] = useState<Set<string>>(new Set());
  const [installedScanReadyFor, setInstalledScanReadyFor] = useState("");
  const [extraScanDirs, setExtraScanDirs] = useState<string[]>([]);
  const [installedIndex, setInstalledIndex] = useState<InstalledDiscoveryIndex>(EMPTY_INSTALLED);
  const [librarySkillsById, setLibrarySkillsById] = useState<Map<string, Skill>>(new Map());
  const [facets, setFacets] = useState<Facets>({});

  const [installItems, setInstallItems] = useState<InstallTargetItem[] | null>(null);
  const [installDirectory, setInstallDirectory] = useState("");
  const [installing, setInstalling] = useState(false);
  const [intakeSource, setIntakeSource] = useState<{ url: string; skillId?: string } | null>(null);
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [intakeKey, setIntakeKey] = useState(0);

  const initializedSelectionFor = useRef("");
  const { confirm, dialog: confirmDialog } = useConfirm();

  const loadListRef = useRef<(silent?: boolean) => Promise<void>>(async () => {});
  const loadDetailRef = useRef<(id: string, silent?: boolean) => Promise<void>>(async () => {});

  const runner = useRecommendationRunner((completedTask) => {
    void loadListRef.current(true);
    if (completedTask.recommendationId) {
      setSelectedId(completedTask.recommendationId);
      void loadDetailRef.current(completedTask.recommendationId, true);
      setParams((previous) => {
        const updated = new URLSearchParams(previous);
        updated.set("id", completedTask.recommendationId!);
        updated.delete("project");
        return updated;
      }, { replace: true });
    }
    setNotice(`已完成 ${compactProjectPath(completedTask.projectPath)} 的 AI 推荐分析。`);
  });

  useEffect(() => {
    if (!notice || error || lastInstalledTarget) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice, error, lastInstalledTarget]);

  const setSectionTab = useCallback((next: SectionTab) => {
    setParams((previous) => {
      const updated = new URLSearchParams(previous);
      if (next === "all") updated.delete("tab");
      else updated.set("tab", next);
      return updated;
    }, { replace: true });
  }, [setParams]);

  const loadList = useCallback(async (silent = false) => {
    if (!silent) setLoadingList(true);
    try {
      const [mcpRes, listRes] = await Promise.all([
        getSkillhubMcp<{ supported?: boolean; running?: boolean }>({}).catch(() => ({ supported: false, running: false })),
        listProjectRecommendations<{ recommendations?: RecommendationSummary[] }>({}),
      ]);
      setMcpSupported(Boolean(mcpRes.supported));
      setMcpRunning(Boolean(mcpRes.running));
      const rows = listRes.recommendations ?? [];
      setSummaries(rows);
      setSelectedId((current) => {
        if (requestedId && rows.some((row) => row.id === requestedId)) return requestedId;
        if (requestedProject) {
          const matched = rows.find((row) => normalizeProjectPath(row.projectPath) === requestedProject);
          if (matched) return matched.id;
        }
        if (current && rows.some((row) => row.id === current)) return current;
        return rows[0]?.id ?? "";
      });
    } catch (err) {
      if (!silent) setError(message(err));
    } finally {
      if (!silent) setLoadingList(false);
    }
  }, [requestedId, requestedProject]);

  const loadDetail = useCallback(async (id: string, silent = false) => {
    if (!id) {
      setDetail(null);
      return;
    }
    if (!silent) setLoadingDetail(true);
    try {
      const response = await getProjectRecommendation<{ recommendation?: RecommendationDetail }>({ recommendationId: id });
      setDetail(response.recommendation ?? null);
    } catch (err) {
      if (!silent) {
        setError(message(err));
        setDetail(null);
      }
    } finally {
      if (!silent) setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    loadListRef.current = loadList;
    loadDetailRef.current = loadDetail;
  }, [loadList, loadDetail]);

  useEffect(() => {
    void loadList(false);
  }, [loadList]);

  useEffect(() => {
    void loadDetail(selectedId, false);
  }, [loadDetail, selectedId]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      fetchAllSkills(controller.signal),
      listFacets<Facets>({}, { signal: controller.signal }),
    ]).then(([skills, loadedFacets]) => {
      if (controller.signal.aborted) return;
      setInstalledIndex(buildInstalledDiscoveryIndex(skills));
      setLibrarySkillsById(new Map(skills.map((skill) => [skill.id, skill])));
      setFacets(loadedFacets);
    }).catch(() => {});
    return () => controller.abort();
  }, [libraryRevision, intakeKey]);

  const matchedWorkspace = useMemo(() => {
    if (!detail?.projectPath) return undefined;
    const normalizedProject = normalizeProjectPath(detail.projectPath);
    return projectWorkspaces.find((item) => workspaceProjectRoot(item.path) === normalizedProject);
  }, [detail?.projectPath, projectWorkspaces]);

  const scanTargetInstalled = useCallback(async (projectPath: string, extraDirs: string[] = []) => {
    const normalized = normalizeProjectPath(projectPath);
    if (!normalized) {
      setInstalledSkillNames(new Set());
      setInstalledScanReadyFor("");
      return;
    }
    const dirs = projectSkillDirectories(normalized, extraDirs);
    try {
      const results = await Promise.all(
        dirs.map((dir) =>
          scanProject<{ skills?: Candidate[] }>({ projectPath: dir }).catch(() => ({ skills: [] as Candidate[] })),
        ),
      );
      const names = new Set<string>();
      for (const scanned of results) {
        for (const item of scanned.skills ?? []) {
          const name = item.name?.trim().toLowerCase();
          if (name) names.add(name);
        }
      }
      setInstalledSkillNames(names);
      setInstalledScanReadyFor(normalized);
    } catch {
      setInstalledSkillNames(new Set());
      setInstalledScanReadyFor(normalized);
    }
  }, []);

  useEffect(() => {
    if (!detail?.projectPath) {
      setInstalledSkillNames(new Set());
      setInstalledScanReadyFor("");
      return;
    }
    const extra = matchedWorkspace?.path ? [matchedWorkspace.path, ...extraScanDirs] : extraScanDirs;
    void scanTargetInstalled(detail.projectPath, extra);
  }, [detail?.projectPath, matchedWorkspace?.path, extraScanDirs, scanTargetInstalled]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") {
        void loadList(true);
        if (selectedId) void loadDetail(selectedId, true);
        if (detail?.projectPath) {
          const extra = matchedWorkspace?.path ? [matchedWorkspace.path, ...extraScanDirs] : extraScanDirs;
          void scanTargetInstalled(detail.projectPath, extra);
        }
      }
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadList, loadDetail, selectedId, detail?.projectPath, matchedWorkspace?.path, extraScanDirs, scanTargetInstalled]);

  const sortedLocalSkills = useMemo(() => {
    const items = [...(detail?.localSkills ?? [])];
    items.sort((a, b) => {
      const aInstalled = Boolean(a.skill?.name && installedSkillNames.has(a.skill.name.trim().toLowerCase()));
      const bInstalled = Boolean(b.skill?.name && installedSkillNames.has(b.skill.name.trim().toLowerCase()));
      if (aInstalled !== bInstalled) return aInstalled ? 1 : -1;
      return (PRIORITY_ORDER[a.priority || "medium"] ?? 1) - (PRIORITY_ORDER[b.priority || "medium"] ?? 1);
    });
    return items;
  }, [detail?.localSkills, installedSkillNames]);

  const selectableUninstalledIds = useMemo(() => {
    const ids: string[] = [];
    for (const item of sortedLocalSkills) {
      const skillName = item.skill?.name?.trim().toLowerCase() ?? "";
      const installed = Boolean(skillName && installedSkillNames.has(skillName));
      if (!item.dismissed && !item.missing && !installed && item.skill?.defaultVersion?.id) {
        ids.push(item.skillId);
      }
    }
    return ids;
  }, [sortedLocalSkills, installedSkillNames]);

  const selectableSet = useMemo(() => new Set(selectableUninstalledIds), [selectableUninstalledIds]);

  useEffect(() => {
    const currentId = detail?.id || "";
    const currentPath = normalizeProjectPath(detail?.projectPath || "");
    if (!currentId) {
      initializedSelectionFor.current = "";
      setSelectedSkillIds(new Set());
      return;
    }
    if (installedScanReadyFor !== currentPath) return;

    if (initializedSelectionFor.current !== currentId) {
      initializedSelectionFor.current = currentId;
      const defaults = new Set<string>();
      for (const item of sortedLocalSkills) {
        const skillName = item.skill?.name?.trim().toLowerCase() ?? "";
        const installed = Boolean(skillName && installedSkillNames.has(skillName));
        if (!item.dismissed && !item.missing && !installed && item.priority === "high" && item.skill?.defaultVersion?.id) {
          defaults.add(item.skillId);
        }
      }
      setSelectedSkillIds(defaults);
      return;
    }

    setSelectedSkillIds((current) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of current) {
        if (selectableSet.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : current;
    });
  }, [detail?.id, detail?.projectPath, installedScanReadyFor, sortedLocalSkills, installedSkillNames, selectableSet]);

  const visibleLocalSkills = useMemo(
    () => sortedLocalSkills.filter((item) => showDismissed || !item.dismissed),
    [sortedLocalSkills, showDismissed],
  );
  const visibleDiscoverySkills = useMemo(
    () => (detail?.discoverySkills ?? []).filter((item) => showDismissed || !item.dismissed),
    [detail?.discoverySkills, showDismissed],
  );
  const visibleCustomProposals = useMemo(
    () => (detail?.customProposals ?? []).filter((item) => showDismissed || !item.dismissed),
    [detail?.customProposals, showDismissed],
  );

  const dismissedLocalCount = useMemo(
    () => (detail?.localSkills ?? []).filter((item) => item.dismissed).length,
    [detail?.localSkills],
  );
  const dismissedDiscoveryCount = useMemo(
    () => (detail?.discoverySkills ?? []).filter((item) => item.dismissed).length,
    [detail?.discoverySkills],
  );
  const dismissedCustomCount = useMemo(
    () => (detail?.customProposals ?? []).filter((item) => item.dismissed).length,
    [detail?.customProposals],
  );
  const dismissedCount = dismissedLocalCount + dismissedDiscoveryCount + dismissedCustomCount;

  const activeLocalStats = useMemo(() => {
    const active = (detail?.localSkills ?? []).filter((item) => !item.dismissed && !item.missing);
    const installed = active.filter((item) => Boolean(item.skill?.name && installedSkillNames.has(item.skill.name.trim().toLowerCase()))).length;
    return { total: active.length, installed, pending: active.length - installed };
  }, [detail?.localSkills, installedSkillNames]);

  const unmatchedRequestedProject = useMemo(() => {
    if (!requestedProject) return "";
    const exists = summaries.some((row) => normalizeProjectPath(row.projectPath) === requestedProject);
    return exists ? "" : requestedProject;
  }, [requestedProject, summaries]);

  const totalVisibleCount = visibleLocalSkills.length + visibleDiscoverySkills.length + visibleCustomProposals.length;
  const allUninstalledSelected = selectableUninstalledIds.length > 0
    && selectableUninstalledIds.every((id) => selectedSkillIds.has(id));

  function selectRecommendation(id: string) {
    setSelectedId(id);
    setShowDismissed(false);
    const updated = new URLSearchParams(params);
    updated.set("id", id);
    updated.delete("project");
    updated.delete("tab");
    setParams(updated, { replace: true });
  }

  function toggleSkill(skillId: string) {
    setSelectedSkillIds((current) => {
      const next = new Set(current);
      if (next.has(skillId)) next.delete(skillId);
      else next.add(skillId);
      return next;
    });
  }

  function toggleSelectAllUninstalled() {
    if (allUninstalledSelected) {
      setSelectedSkillIds(new Set());
    } else {
      setSelectedSkillIds(new Set(selectableUninstalledIds));
    }
  }

  async function toggleDismiss(kind: "local" | "discovery" | "custom", itemKey: string, dismissed: boolean) {
    if (!detail) return;
    setBusyAction(true);
    setError("");
    try {
      await dismissProjectRecommendationItem({
        recommendationId: detail.id,
        kind,
        itemKey,
        dismissed,
      });
      await Promise.all([loadDetail(detail.id, true), loadList(true)]);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusyAction(false);
    }
  }

  async function removeRecommendation() {
    if (!detail) return;
    const confirmed = await confirm({
      title: "删除项目推荐方案",
      message: `确认删除「${detail.projectName}」的推荐记录吗？不会影响已安装的技能。`,
      confirmLabel: "删除",
      danger: true,
    });
    if (!confirmed) return;

    setBusyAction(true);
    setError("");
    try {
      await deleteProjectRecommendation({ recommendationId: detail.id });
      setLastInstalledTarget(null);
      setNotice("已删除推荐方案。");
      const updated = new URLSearchParams(params);
      updated.delete("id");
      updated.delete("project");
      updated.delete("tab");
      setParams(updated, { replace: true });
      await loadList(false);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusyAction(false);
    }
  }

  function openInstallDialogFor(items: InstallTargetItem[]) {
    if (!detail || items.length === 0) return;
    const normalizedProject = normalizeProjectPath(detail.projectPath);
    setInstallDirectory(matchedWorkspace?.path || `${normalizedProject}/.agents/skills`);
    setInstallItems(items);
  }

  function openBatchInstallDialog() {
    if (!detail || selectedSkillIds.size === 0) return;
    const chosen: InstallTargetItem[] = [];
    for (const item of sortedLocalSkills) {
      if (selectedSkillIds.has(item.skillId) && !item.missing && item.skill?.defaultVersion?.id) {
        chosen.push({
          skillId: item.skillId,
          versionId: item.skill.defaultVersion.id,
          name: item.skill.name || item.skillId,
        });
      }
    }
    openInstallDialogFor(chosen);
  }

  async function pickInstallDir() {
    try {
      const picked = await pickDirectory();
      if (picked) setInstallDirectory(normalizeProjectPath(picked));
    } catch (err) {
      setError(message(err));
    }
  }

  async function pickPromptDir() {
    try {
      const picked = await pickDirectory();
      if (picked) setPromptPath(workspaceProjectRoot(picked));
    } catch (err) {
      setError(message(err));
    }
  }

  async function runInstall(event: FormEvent) {
    event.preventDefault();
    if (!detail || !installItems || installItems.length === 0) return;
    const targetDir = normalizeProjectPath(installDirectory);
    if (!targetDir) return;

    setInstalling(true);
    setError("");
    let okCount = 0;
    const failures: string[] = [];

    for (const item of installItems) {
      try {
        await manageWorkspaceSkill({
          action: "install",
          directory: targetDir,
          skillId: item.skillId,
          versionId: item.versionId,
        });
        okCount++;
      } catch (err) {
        failures.push(`${item.name}：${message(err)}`);
      }
    }

    setInstalling(false);
    setInstallItems(null);
    setSelectedSkillIds((current) => {
      const installedIds = new Set(installItems.map((item) => item.skillId));
      const next = new Set<string>();
      for (const id of current) {
        if (!installedIds.has(id)) next.add(id);
      }
      return next;
    });
    const nextExtraDirs = extraScanDirs.includes(targetDir) ? extraScanDirs : [...extraScanDirs, targetDir];
    setExtraScanDirs(nextExtraDirs);
    const extra = matchedWorkspace?.path ? [matchedWorkspace.path, ...nextExtraDirs] : nextExtraDirs;
    await scanTargetInstalled(detail.projectPath, extra);

    if (failures.length === 0) {
      setLastInstalledTarget({ projectName: detail.projectName, directory: targetDir });
      setNotice(`已安装 ${okCount} 个技能到 ${targetDir}`);
    } else if (okCount > 0) {
      setLastInstalledTarget({ projectName: detail.projectName, directory: targetDir });
      setError(`已安装 ${okCount} 个技能，${failures.length} 个失败：${failures[0]}`);
    } else {
      setLastInstalledTarget(null);
      setError(`安装失败：${failures[0]}`);
    }
  }

  function openProjectWorkspace(projectName: string, directory: string) {
    const normalizedDir = normalizeProjectPath(directory);
    const normalizedRoot = workspaceProjectRoot(normalizedDir);
    const existing = workspaceState.items.find(
      (item) => item.scope === "project" && (
        normalizeProjectPath(item.path) === normalizedDir
        || workspaceProjectRoot(item.path) === normalizedRoot
      ),
    );
    if (existing) {
      setWorkspaceState((previous) => ({ ...previous, selected: existing.id }));
    } else {
      const id = crypto.randomUUID();
      setWorkspaceState((previous) => ({
        ...previous,
        items: [
          ...previous.items,
          { id, name: projectName, scope: "project", path: normalizedDir },
        ],
        selected: id,
      }));
    }
    navigate("/workspace");
  }

  function openNewPromptDialog() {
    setPromptPath(unmatchedRequestedProject || detail?.projectPath || workspaceProjectRoot(projectWorkspaces[0]?.path || ""));
    setPromptDialogOpen(true);
  }

  async function startAnalysis(projectPath: string, closeDialog = false) {
    const normalized = normalizeProjectPath(projectPath);
    if (!normalized) return;
    setError("");
    try {
      await runner.start(normalized);
      if (closeDialog) setPromptDialogOpen(false);
      setLastInstalledTarget(null);
      setNotice(`已启动 ${formatAgentLabel(runner.selectedAgent, runner.availableAgents)} 分析项目，完成后将自动展示。`);
    } catch (err) {
      setError(message(err));
    }
  }

  const runningTasks = useMemo(
    () => runner.tasks.filter((task) => task.status === "running"),
    [runner.tasks],
  );
  const currentProjectTask = runner.taskFor(detail?.projectPath);
  const currentProjectRunning = currentProjectTask?.status === "running";
  const failureKey = currentProjectTask?.status === "failed"
    ? `${currentProjectTask.projectPath}:${currentProjectTask.finishedAt || currentProjectTask.startedAt || ""}`
    : "";
  const failureIsStale = Boolean(
    detail?.updateTime
    && currentProjectTask?.finishedAt
    && new Date(currentProjectTask.finishedAt).getTime() < new Date(detail.updateTime).getTime(),
  );
  const showFailure = Boolean(failureKey && failureKey !== dismissedFailure && !failureIsStale);

  const promptText = useMemo(() => buildRecommendationPrompt(promptPath), [promptPath]);
  const activeSkillsSubdir = useMemo(() => projectSkillsSubdir(matchedWorkspace?.path), [matchedWorkspace?.path]);

  function refreshAll() {
    void loadList(false);
    if (selectedId) void loadDetail(selectedId, false);
    if (detail?.projectPath) {
      const extra = matchedWorkspace?.path ? [matchedWorkspace.path, ...extraScanDirs] : extraScanDirs;
      void scanTargetInstalled(detail.projectPath, extra);
    }
  }

  const currentSummary = summaries.find((item) => item.id === selectedId);
  const switcherQuery = projectQuery.trim().toLowerCase();
  const sortedSummaries = [...summaries]
    .filter((item) => !switcherQuery || `${item.projectName} ${item.projectPath}`.toLowerCase().includes(switcherQuery))
    .sort((a, b) => {
      const aRunning = runner.taskFor(a.projectPath)?.status === "running";
      const bRunning = runner.taskFor(b.projectPath)?.status === "running";
      if (aRunning !== bRunning) return aRunning ? -1 : 1;
      return (b.updateTime || "").localeCompare(a.updateTime || "");
    });
  const analyzedRoots = new Set(summaries.map((item) => normalizeProjectPath(item.projectPath)));
  const allUnanalyzedWorkspaces = projectWorkspaces.filter((item) => !analyzedRoots.has(workspaceProjectRoot(item.path)));
  const unanalyzedCount = allUnanalyzedWorkspaces.length;
  const unanalyzedWorkspaces = allUnanalyzedWorkspaces.filter(
    (item) => !switcherQuery || `${item.name} ${item.path}`.toLowerCase().includes(switcherQuery),
  );

  const projectPicker = summaries.length > 0 ? (
    <Popover
      className="filter-popover project-switcher"
      label="切换项目"
      closeOnSelect
      onOpenChange={(open) => { if (!open) setProjectQuery(""); }}
      summary={(
        <>
          <span className="project-switcher-name">{currentSummary?.projectName || "选择项目"}</span>
          {currentProjectRunning ? (
            <span className="project-switcher-count"><Loading>分析中</Loading></span>
          ) : currentSummary && (
            <span className="project-switcher-count">
              {pendingTotal(currentSummary) > 0 ? `${pendingTotal(currentSummary)} 项待处理` : "已处理"}
            </span>
          )}
          {summaries.length > 1 && <span className="project-switcher-total">共 {summaries.length} 个项目</span>}
        </>
      )}
    >
      <div className="popover-panel project-switcher-panel">
        {summaries.length + unanalyzedCount > 5 && (
          <div className="project-switcher-search">
            <SearchInput label="搜索项目" placeholder="搜索项目名称或路径…" value={projectQuery} onChange={setProjectQuery} />
          </div>
        )}
        <div className="project-switcher-list">
          <div className="project-switcher-group" role="group" aria-label="已分析项目">
            {(summaries.length > 1 || unanalyzedWorkspaces.length > 0) && (
              <span className="project-switcher-heading">已分析项目（{summaries.length}）</span>
            )}
            {sortedSummaries.map((item) => {
              const running = runner.taskFor(item.projectPath)?.status === "running";
              const active = item.id === selectedId;
              const pending = pendingTotal(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  className="project-switcher-option"
                  aria-current={active || undefined}
                  onClick={() => selectRecommendation(item.id)}
                >
                  <span className="project-switcher-option-main">
                    <strong>{item.projectName}</strong>
                    <code title={item.projectPath}>{compactProjectPath(item.projectPath)}</code>
                  </span>
                  <span className="project-switcher-option-meta">
                    {running ? <Loading>分析中</Loading> : pending > 0 ? <span className="badge is-accent">{pending} 项</span> : <span className="badge is-ok">已处理</span>}
                    {item.updateTime && <span>{formatRelativeTime(item.updateTime)}</span>}
                  </span>
                </button>
              );
            })}
            {sortedSummaries.length === 0 && unanalyzedWorkspaces.length === 0 && <p className="hint project-switcher-empty">没有匹配的项目</p>}
          </div>
          {unanalyzedWorkspaces.length > 0 && (
            <div className="project-switcher-group" role="group" aria-label="尚未分析的项目工作区">
              <span className="project-switcher-heading">尚未分析的项目工作区</span>
              {unanalyzedWorkspaces.map((item) => {
                const wsRoot = workspaceProjectRoot(item.path);
                const running = runner.taskFor(wsRoot)?.status === "running";
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="project-switcher-option"
                    disabled={running}
                    onClick={() => {
                      if (running) return;
                      setPromptPath(wsRoot);
                      setPromptDialogOpen(true);
                    }}
                  >
                    <span className="project-switcher-option-main">
                      <strong>{item.name}</strong>
                      <code>{compactProjectPath(wsRoot)}</code>
                    </span>
                    <span className="project-switcher-option-meta">
                      {running ? <Loading>分析中</Loading> : <span className="project-switcher-action">分析</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="project-switcher-footer">
          <button type="button" className="project-switcher-footer-btn" onClick={openNewPromptDialog}>
            <FolderPlus size={14} strokeWidth={1.7} aria-hidden="true" />
            分析新项目…
          </button>
        </div>
      </div>
    </Popover>
  ) : null;

  const pageHeader = (
    <div className="page-toolbar recommendation-page-header">
      <h1 className="page-heading">项目推荐</h1>
      {projectPicker}
      <div className="action-row">
        {detail && (runner.canAutoRun ? (
          <button
            type="button"
            className="secondary"
            disabled={currentProjectRunning}
            onClick={() => void startAnalysis(detail.projectPath)}
          >
            <Sparkles size={15} strokeWidth={1.7} aria-hidden="true" />
            {currentProjectRunning ? <Loading>分析中…</Loading> : "重新分析"}
          </button>
        ) : (
          <CopyButton value={buildRecommendationPrompt(detail.projectPath)} label="复制指令重跑" />
        ))}
        <button type="button" className={detail ? "secondary" : undefined} onClick={openNewPromptDialog}>
          <FolderPlus size={15} strokeWidth={1.7} aria-hidden="true" />
          分析新项目
        </button>
        <Menu label="更多操作">
          {detail && (
            <button
              type="button"
              onClick={() => openProjectWorkspace(
                detail.projectName,
                matchedWorkspace?.path || `${normalizeProjectPath(detail.projectPath)}/.agents/skills`,
              )}
            >
              {matchedWorkspace ? "前往项目工作区" : "添加为项目工作区"}
            </button>
          )}
          {detail && runner.canAutoRun && (
            <button
              type="button"
              onClick={() => {
                setPromptPath(detail.projectPath);
                setPromptDialogOpen(true);
              }}
            >
              切换分析引擎 / 手动指令
            </button>
          )}
          <button type="button" disabled={loadingList || loadingDetail} onClick={refreshAll}>刷新</button>
          {detail && (
            <button type="button" className="danger-text" disabled={busyAction} onClick={() => void removeRecommendation()}>
              删除此项目方案
            </button>
          )}
        </Menu>
      </div>
    </div>
  );

  if (loadingList) {
    return (
      <main className="page-shell">
        {pageHeader}
        <p role="status" className="empty-state"><Loading>正在读取项目推荐…</Loading></p>
      </main>
    );
  }

  const showLocal = sectionTab === "all" || sectionTab === "local";
  const showDiscovery = sectionTab === "all" || sectionTab === "discovery";
  const showCustom = sectionTab === "all" || sectionTab === "custom";
  const tabVisibleCount = (showLocal ? visibleLocalSkills.length : 0)
    + (showDiscovery ? visibleDiscoverySkills.length : 0)
    + (showCustom ? visibleCustomProposals.length : 0);
  const tabDismissedCount = (showLocal ? dismissedLocalCount : 0)
    + (showDiscovery ? dismissedDiscoveryCount : 0)
    + (showCustom ? dismissedCustomCount : 0);
  const selectedCount = selectableUninstalledIds.filter((id) => selectedSkillIds.has(id)).length;

  const selectAllBox = (
    <input
      type="checkbox"
      aria-label="选择全部未安装的本地技能"
      title="选择全部未安装的本地技能"
      ref={(input) => { if (input) input.indeterminate = selectedCount > 0 && !allUninstalledSelected; }}
      checked={allUninstalledSelected}
      disabled={selectableUninstalledIds.length === 0}
      onChange={toggleSelectAllUninstalled}
    />
  );

  function dismissControl(kind: "local" | "discovery" | "custom", key: string, dismissed?: boolean) {
    if (dismissed) {
      return (
        <button type="button" className="text-button" disabled={busyAction} onClick={() => void toggleDismiss(kind, key, false)}>
          恢复
        </button>
      );
    }
    return (
      <Menu label="更多操作">
        <button type="button" disabled={busyAction} onClick={() => void toggleDismiss(kind, key, true)}>忽略此推荐</button>
      </Menu>
    );
  }

  const statusToasts = (
    <>
      {runningTasks.map((task) => (
        <div className="recommendation-toast" role="status" key={task.projectPath}>
          <Loading>
            正在使用 {formatAgentLabel(task.agent, runner.availableAgents)} 分析 <code>{compactProjectPath(task.projectPath)}</code>，可离开此页
          </Loading>
          <button type="button" className="text-button" onClick={() => void runner.cancel(task.projectPath)}>取消</button>
        </div>
      ))}
      {showFailure && detail && currentProjectTask && (
        <div className="recommendation-toast is-error" role="alert">
          <span>分析失败：{currentProjectTask.error || "请稍后重试"}</span>
          {runner.canAutoRun && (
            <button type="button" className="text-button" onClick={() => void startAnalysis(detail.projectPath)}>重试</button>
          )}
          <CopyButton value={buildRecommendationPrompt(detail.projectPath)} label="复制手动指令" />
          <button type="button" className="dialog-close" aria-label="关闭失败提示" onClick={() => setDismissedFailure(failureKey)}>
            <X size={16} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </div>
      )}
      {unmatchedRequestedProject && summaries.length > 0 && runner.taskFor(unmatchedRequestedProject)?.status !== "running" && (
        <div className="recommendation-toast" role="status">
          <span><code>{compactProjectPath(unmatchedRequestedProject)}</code> 尚未生成推荐</span>
          {runner.canAutoRun ? (
            <button type="button" className="secondary" onClick={() => void startAnalysis(unmatchedRequestedProject)}>
              <Sparkles size={15} strokeWidth={1.7} aria-hidden="true" />
              开始 AI 分析
            </button>
          ) : (
            <CopyButton value={buildRecommendationPrompt(unmatchedRequestedProject)} label="复制推荐指令" />
          )}
        </div>
      )}
    </>
  );

  const analysisForm = (idPrefix: string, inDialog: boolean) => {
    const running = runner.taskFor(promptPath)?.status === "running";
    return (
      <div className="form-stack">
        {projectWorkspaces.length > 0 && (
          <div className="field-stack">
            <span className="field-label">已有项目工作区</span>
            <div className="rec-chip-list">
              {projectWorkspaces.map((item) => {
                const root = workspaceProjectRoot(item.path);
                const active = normalizeProjectPath(promptPath) === root;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`secondary rec-project-chip${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => setPromptPath(root)}
                  >
                    {item.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <div className="field-stack">
          <label className="field-label" htmlFor={`${idPrefix}-path`}>目标项目路径</label>
          <div className="recommendation-prompt-controls">
            <input
              id={`${idPrefix}-path`}
              type="text"
              autoFocus={inDialog}
              list="recommendation-project-paths"
              placeholder="/path/to/your-project"
              value={promptPath}
              onChange={(event) => setPromptPath(event.target.value)}
            />
            {canPickDirectory && (
              <button type="button" className="secondary" onClick={() => void pickPromptDir()}>
                <FolderPlus size={15} strokeWidth={1.7} aria-hidden="true" />
                选择文件夹
              </button>
            )}
          </div>
        </div>
        {runner.canAutoRun && runner.availableAgents.length > 1 && (
          <div className="field-stack">
            <span className="field-label">分析引擎</span>
            <div className="rec-chip-list">
              {runner.availableAgents.map((agent) => (
                <button
                  key={agent.id}
                  type="button"
                  className={`secondary rec-project-chip${runner.selectedAgent === agent.id ? " is-active" : ""}`}
                  aria-pressed={runner.selectedAgent === agent.id}
                  onClick={() => runner.setPreferredAgent(agent.id)}
                >
                  {agent.label}
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="hint">
          {runner.canAutoRun
            ? "后端将自动注入本机 SkillHub MCP 并以只读方式分析该项目，完成后自动刷新。"
            : "复制指令到已接入 SkillHub MCP 的 AI Agent（Codex / Claude Code / Gemini CLI / Antigravity），分析完成后切回此页即可自动刷新。"}
          {!runner.canAutoRun && mcpSupported && !mcpRunning && (
            <> 本机 MCP 尚未启动，<Link to="/mcp" onClick={() => setPromptDialogOpen(false)}>前往启用</Link>。</>
          )}
        </p>
        {!runner.canAutoRun && <pre className="code-block">{promptText}</pre>}
        <div className="dialog-actions">
          {inDialog && <button type="button" className="secondary" onClick={() => setPromptDialogOpen(false)}>关闭</button>}
          {runner.canAutoRun ? (
            <button type="button" disabled={!promptPath.trim() || running} onClick={() => void startAnalysis(promptPath, inDialog)}>
              <Sparkles size={15} strokeWidth={1.7} aria-hidden="true" />
              {running ? <Loading>分析中…</Loading> : "开始 AI 分析"}
            </button>
          ) : (
            <CopyButton value={promptText} label="复制推荐指令" variant="primary" />
          )}
        </div>
      </div>
    );
  };

  return (
    <main className="page-shell">
      {pageHeader}

      <OverlayStack>
        {(error || notice) && (
          <OperationFeedback
            error={error}
            notice={notice}
            floating
            action={lastInstalledTarget ? (
              <button
                type="button"
                className="text-button"
                onClick={() => openProjectWorkspace(lastInstalledTarget.projectName, lastInstalledTarget.directory)}
              >
                前往项目工作区
              </button>
            ) : undefined}
            dismiss={() => {
              setError("");
              setNotice("");
              setLastInstalledTarget(null);
            }}
          />
        )}
        {statusToasts}
        {selectedSkillIds.size > 0 && detail && (
          <div className="action-row selection-bar" role="group" aria-label="批量安装推荐技能">
            <span role="status">已选 {selectedSkillIds.size} 项本地技能</span>
            <button type="button" disabled={installing} onClick={openBatchInstallDialog}>安装到项目</button>
            <button type="button" className="text-button" disabled={installing} onClick={() => setSelectedSkillIds(new Set())}>清除选择</button>
          </div>
        )}
      </OverlayStack>

      {summaries.length === 0 ? (
        <section className="section-panel recommendation-empty">
          <div className="recommendation-empty-head">
            <Sparkles size={18} strokeWidth={1.7} aria-hidden="true" />
            <div>
              <h2>还没有项目推荐方案</h2>
              <p>选择目标项目，AI 会分析技术栈并从本地库、发现页推荐合适的技能。</p>
            </div>
          </div>
          {analysisForm("rec-empty", false)}
        </section>
      ) : (
        <>
          {loadingDetail && (
            <p role="status" className="empty-state"><Loading>正在加载推荐方案…</Loading></p>
          )}

          {!loadingDetail && detail && (
            <section aria-label="推荐详情">
              <div className="recommendation-overview">
                <p className="recommendation-path">
                  <code>{detail.projectPath}</code>
                  {detail.sourceClient && <span>来自 {detail.sourceClient}</span>}
                  {detail.updateTime && <span>更新于 {formatTime(detail.updateTime)}</span>}
                  {activeLocalStats.total > 0 && <span>本地技能已安装 {activeLocalStats.installed}/{activeLocalStats.total}</span>}
                </p>
                {detail.summary && <p className="recommendation-summary">{detail.summary}</p>}
                {(detail.projectTags ?? []).length > 0 && (
                  <div className="rec-chip-list">
                    {(detail.projectTags ?? []).map((tag) => <span className="badge" key={tag}>{tag}</span>)}
                  </div>
                )}
              </div>

              <div className="filter-bar recommendation-filter-bar">
                <Tabs
                  label="推荐来源分组"
                  value={sectionTab}
                  onChange={setSectionTab}
                  items={[
                    { value: "all", label: `全部 (${totalVisibleCount})` },
                    { value: "local", label: `本地技能 (${visibleLocalSkills.length})` },
                    { value: "discovery", label: `发现推荐 (${visibleDiscoverySkills.length})` },
                    { value: "custom", label: `专属定制 (${visibleCustomProposals.length})` },
                  ]}
                />
                {dismissedCount > 0 && (
                  <button type="button" className="text-button recommendation-dismissed-toggle" onClick={() => setShowDismissed((v) => !v)}>
                    {showDismissed ? "隐藏已忽略" : `显示已忽略 (${dismissedCount})`}
                  </button>
                )}
              </div>

              {tabVisibleCount === 0 ? (() => {
                let emptyTitle = "暂无待处理的推荐";
                let emptyBody = "可重新分析项目获取新的推荐。";
                if (tabDismissedCount > 0) {
                  emptyTitle = "推荐项均已忽略";
                  emptyBody = "可恢复已忽略的推荐，或重新分析项目。";
                } else if (sectionTab === "custom") {
                  emptyTitle = "当前项目暂不需要专属定制技能";
                  emptyBody = "现有通用技能与项目配置已足够覆盖，或暂未发现需独立沉淀的专属流程。";
                } else if (sectionTab === "local") {
                  emptyTitle = "暂无匹配的本地技能推荐";
                  emptyBody = "本地技能库中暂无需要补充的匹配项，可查看发现推荐或重新分析项目。";
                } else if (sectionTab === "discovery") {
                  emptyTitle = "暂无外部发现推荐";
                  emptyBody = "本地技能已基本覆盖需求，或暂未检索到需要补充的外部技能。";
                }
                return (
                  <div className="empty-state">
                    <strong>{emptyTitle}</strong>
                    <p>{emptyBody}</p>
                    {!showDismissed && tabDismissedCount > 0 && (
                      <button type="button" className="text-button" onClick={() => setShowDismissed(true)}>
                        查看已忽略的 {tabDismissedCount} 项
                      </button>
                    )}
                  </div>
                );
              })() : (
                <>
                {selectableUninstalledIds.length > 0 && (
                  <label className="workspace-mobile-select-all recommendation-mobile-select-all">{selectAllBox} 全选未安装</label>
                )}
                <table className="data-table recommendation-table" aria-label="推荐列表">
                  <thead>
                    <tr>
                      <th scope="col">{selectAllBox}</th>
                      <th scope="col">技能 / 推荐理由</th>
                      <th scope="col">类型</th>
                      <th scope="col">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {showLocal && visibleLocalSkills.map((item) => {
                      const skillName = item.skill?.name || item.skillId;
                      const isInstalled = Boolean(item.skill?.name && installedSkillNames.has(item.skill.name.trim().toLowerCase()));
                      const versionId = item.skill?.defaultVersion?.id;
                      const canInstall = !item.dismissed && !item.missing && !isInstalled && Boolean(versionId);
                      const disabledReason = item.missing
                        ? "该技能已从本地库删除"
                        : item.dismissed
                          ? "已忽略"
                          : isInstalled
                            ? "该项目已安装此技能"
                            : !versionId
                              ? "该技能暂无可安装的默认版本"
                              : undefined;
                      return (
                        <tr
                          key={`local:${item.skillId}`}
                          className={`data-entry${item.dismissed ? " is-dismissed" : ""}`}
                          data-selected={selectedSkillIds.has(item.skillId) || undefined}
                        >
                          <td>
                            <input
                              type="checkbox"
                              aria-label={`选择 ${skillName}`}
                              title={disabledReason}
                              checked={selectedSkillIds.has(item.skillId)}
                              disabled={!canInstall}
                              onChange={() => toggleSkill(item.skillId)}
                            />
                          </td>
                          <td>
                            {item.missing ? (
                              <strong className="entry-title">{skillName}</strong>
                            ) : (
                              <Link className="entry-title" to={`/skills/${item.skillId}`}>{skillName}</Link>
                            )}
                            {item.missing && <span className="badge recommendation-state">已从技能库删除</span>}
                            {isInstalled && <span className="badge is-ok recommendation-state">项目已安装</span>}
                            {item.reason && <span className="entry-summary" title={item.reason}>{item.reason}</span>}
                          </td>
                          <td>
                            <span className={`badge${item.priority === "high" ? " is-accent" : ""}`}>{priorityLabel(item.priority)}</span>
                          </td>
                          <td className="row-actions-cell">
                            <div className="row-controls">
                              {canInstall && versionId ? (
                                <button
                                  type="button"
                                  className="text-button"
                                  disabled={installing}
                                  onClick={() => openInstallDialogFor([{ skillId: item.skillId, versionId, name: skillName }])}
                                >
                                  安装
                                </button>
                              ) : <span />}
                              {dismissControl("local", item.skillId, item.dismissed)}
                            </div>
                          </td>
                        </tr>
                      );
                    })}

                    {showDiscovery && visibleDiscoverySkills.map((item) => {
                      const matched = discoveryInstalledMatch(
                        { id: item.externalId, name: item.name, source: item.source, installs: 0 },
                        installedIndex,
                      );
                      const matchedSkill = matched?.kind === "skill" ? librarySkillsById.get(matched.skillId) : undefined;
                      const matchedName = matchedSkill?.name || item.name;
                      const isProjectInstalled = Boolean(matchedName && installedSkillNames.has(matchedName.trim().toLowerCase()));
                      const matchedVersionId = matchedSkill?.defaultVersion?.id;
                      const canInstallMatched = Boolean(!item.dismissed && !isProjectInstalled && matchedSkill?.id && matchedVersionId);
                      const canIntake = isGitHubSource(item.source);
                      return (
                        <tr key={`discovery:${item.externalId}`} className={`data-entry${item.dismissed ? " is-dismissed" : ""}`}>
                          <td><input type="checkbox" aria-label={`${item.name} 需先安装到本地库`} title="发现推荐需先收录到本地库，再安装到项目" disabled /></td>
                          <td>
                            {matched?.kind === "skill" ? (
                              <Link className="entry-title" to={`/skills/${matched.skillId}`}>{item.name}</Link>
                            ) : (
                              <strong className="entry-title">{item.name}</strong>
                            )}
                            {isProjectInstalled ? (
                              <span className="badge is-ok recommendation-state">项目已安装</span>
                            ) : matched ? (
                              <span className="badge is-ok recommendation-state">已在本地库</span>
                            ) : null}
                            {item.reason && <span className="entry-summary" title={item.reason}>{item.reason}</span>}
                          </td>
                          <td><span className="badge" title={`${item.provider || "skills.sh"} · ${item.source}`}>外部发现</span></td>
                          <td className="row-actions-cell">
                            <div className="row-controls">
                              {canInstallMatched && matchedSkill && matchedVersionId ? (
                                <button
                                  type="button"
                                  className="text-button"
                                  disabled={installing}
                                  onClick={() => openInstallDialogFor([{ skillId: matchedSkill.id, versionId: matchedVersionId, name: matchedSkill.name }])}
                                >
                                  安装
                                </button>
                              ) : !matched && canIntake && !item.dismissed ? (
                                <button
                                  type="button"
                                  className="text-button"
                                  onClick={() => setIntakeSource({ url: `https://github.com/${item.source}`, skillId: item.externalId })}
                                >
                                  预览并收录
                                </button>
                              ) : !matched && !canIntake && !item.dismissed ? (
                                <Link className="text-button" to={`/discover?q=${encodeURIComponent(item.name)}`}>去发现页搜索</Link>
                              ) : <span />}
                              {dismissControl("discovery", item.externalId, item.dismissed)}
                            </div>
                          </td>
                        </tr>
                      );
                    })}

                    {showCustom && visibleCustomProposals.map((proposal) => {
                      const key = proposal.suggestedName || "";
                      const isCreated = Boolean(key && installedSkillNames.has(key.trim().toLowerCase()));
                      const rules = proposal.keyRules ?? [];
                      return (
                        <tr key={`custom:${key}`} className={`data-entry${proposal.dismissed ? " is-dismissed" : ""}`}>
                          <td><input type="checkbox" aria-label={`${key} 需由 Agent 生成`} disabled /></td>
                          <td>
                            <strong className="entry-title">{proposal.suggestedName}</strong>
                            {isCreated && <span className="badge is-ok recommendation-state">项目已存在</span>}
                            {(proposal.purpose || proposal.reason) && (
                              <span className="entry-summary" title={proposal.purpose || proposal.reason}>
                                {[proposal.purpose, proposal.reason].filter(Boolean).map((text) => text!.replace(/[。.]?\s*$/, "。")).join("")}
                              </span>
                            )}
                            {rules.length > 0 && (
                              <details className="recommendation-rules">
                                <summary>关键规则（{rules.length}）</summary>
                                <ul>
                                  {rules.map((rule) => <li key={rule}>{rule}</li>)}
                                </ul>
                              </details>
                            )}
                          </td>
                          <td><span className="badge is-accent">专属定制</span></td>
                          <td className="row-actions-cell">
                            <div className="row-controls">
                              {!proposal.dismissed && !isCreated ? (
                                <CopyButton value={buildCustomSkillPrompt(detail.projectPath, proposal, activeSkillsSubdir)} label="复制生成指令" />
                              ) : <span />}
                              {dismissControl("custom", key, proposal.dismissed)}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </>
              )}
            </section>
          )}
        </>
      )}

      <datalist id="recommendation-project-paths">
        {projectWorkspaces.map((item) => (
          <option key={item.id} value={workspaceProjectRoot(item.path)}>{item.name}</option>
        ))}
      </datalist>

      {promptDialogOpen && (
        <Dialog title={runner.canAutoRun ? "新项目 AI 推荐分析" : "生成新项目推荐指令"} compact onClose={() => setPromptDialogOpen(false)}>
          {analysisForm("rec-dialog", true)}
        </Dialog>
      )}

      {installItems && detail && (
        <Dialog
          title={installItems.length === 1 ? `安装「${installItems[0].name}」到项目` : "安装推荐技能到项目"}
          compact
          disableClose={installing}
          onClose={() => setInstallItems(null)}
        >
          <form className="form-stack" onSubmit={(event) => void runInstall(event)}>
            <p>
              {installItems.length === 1
                ? <>将技能 <strong>{installItems[0].name}</strong> 的默认版本安装到目标技能目录。</>
                : <>将选中的 <strong>{installItems.length}</strong> 个技能默认版本安装到目标技能目录。</>}
            </p>
            <div className="field-stack">
              <label className="field-label" htmlFor="rec-install-dir">目标技能目录</label>
              <div className="recommendation-prompt-controls">
                <input
                  id="rec-install-dir"
                  type="text"
                  value={installDirectory}
                  disabled={installing}
                  onChange={(event) => setInstallDirectory(event.target.value)}
                  required
                />
                {canPickDirectory && (
                  <button type="button" className="secondary" disabled={installing} onClick={() => void pickInstallDir()}>
                    选择
                  </button>
                )}
              </div>
              <div className="rec-chip-list">
                {INSTALL_DIR_PRESETS.map((subdir) => {
                  const candidate = `${normalizeProjectPath(detail.projectPath)}/${subdir}`;
                  const active = normalizeProjectPath(installDirectory) === candidate;
                  return (
                    <button
                      key={subdir}
                      type="button"
                      className={`secondary rec-project-chip${active ? " is-active" : ""}`}
                      disabled={installing}
                      onClick={() => setInstallDirectory(candidate)}
                    >
                      {subdir}
                    </button>
                  );
                })}
              </div>
              <span className="hint">
                {matchedWorkspace
                  ? <>默认使用已关联工作区目录 <code>{matchedWorkspace.path}</code>。</>
                  : <>默认为项目下的 <code>.agents/skills</code>，也可切换为 <code>.claude/skills</code> 等目录。</>}
              </span>
            </div>
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={installing} onClick={() => setInstallItems(null)}>取消</button>
              <button type="submit" disabled={installing || !installDirectory.trim()}>
                {installing ? <Loading>安装中…</Loading> : "确认安装"}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {intakeSource && (
        <Dialog title="从 GitHub 预览并收录" compact disableClose={intakeBusy} onClose={() => setIntakeSource(null)}>
          <GitHubIntake
            categories={facets.categories ?? []}
            existingTags={facets.tags ?? []}
            initialLink={intakeSource.url}
            initialSkillId={intakeSource.skillId}
            onBusyChange={setIntakeBusy}
            onComplete={() => {
              setIntakeSource(null);
              setIntakeKey((k) => k + 1);
              setLastInstalledTarget(null);
              setNotice("已收录到本地技能库，现在可直接点击「安装到项目」。");
            }}
          />
        </Dialog>
      )}

      {error && !summaries.length && <Failure error={error} />}
      {confirmDialog}
    </main>
  );
}
