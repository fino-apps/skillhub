import { FolderOpen, FolderPlus, RefreshCw, Sparkles } from "lucide-react";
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
import { CopyButton, Dialog, Failure, Menu, OperationFeedback, OverlayStack, Tabs, useConfirm } from "./skill-ui";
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

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of summaries) {
      counts.set(item.projectName, (counts.get(item.projectName) ?? 0) + 1);
    }
    return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([name]) => name));
  }, [summaries]);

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

  const promptText = useMemo(() => buildRecommendationPrompt(promptPath), [promptPath]);
  const activeSkillsSubdir = useMemo(() => projectSkillsSubdir(matchedWorkspace?.path), [matchedWorkspace?.path]);

  const pageHeader = (
    <>
      <div className="page-toolbar">
        <h1 className="page-heading">项目推荐</h1>
        <div className="action-row">
          <button type="button" onClick={openNewPromptDialog}>
            <Sparkles size={15} strokeWidth={1.7} aria-hidden="true" />
            新项目推荐
          </button>
          <button
            type="button"
            className="secondary"
            disabled={loadingList || loadingDetail}
            onClick={() => {
              void loadList(false);
              if (selectedId) void loadDetail(selectedId, false);
              if (detail?.projectPath) {
                const extra = matchedWorkspace?.path ? [matchedWorkspace.path, ...extraScanDirs] : extraScanDirs;
                void scanTargetInstalled(detail.projectPath, extra);
              }
            }}
          >
            <RefreshCw size={15} strokeWidth={1.7} aria-hidden="true" />
            刷新
          </button>
        </div>
      </div>
      <p className="rec-page-lead">
        {runner.canAutoRun
          ? `自动调用本机 ${formatAgentLabel(runner.selectedAgent, runner.availableAgents)} 结合 SkillHub MCP 分析项目并生成推荐方案，审阅后一键装配。`
          : "由外部 AI Agent 通过 SkillHub MCP 分析项目并提交推荐草稿，在此审阅并一键装配到项目工作区。"}
      </p>
    </>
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
        {selectedSkillIds.size > 0 && detail && (
          <div className="action-row selection-bar" role="group" aria-label="批量安装推荐技能">
            <span role="status">已选 {selectedSkillIds.size} 项本地技能</span>
            <button type="button" disabled={installing} onClick={openBatchInstallDialog}>安装到项目</button>
            <button type="button" className="text-button" disabled={installing} onClick={() => setSelectedSkillIds(new Set())}>清除选择</button>
          </div>
        )}
      </OverlayStack>

      {!runner.canAutoRun && mcpSupported && !mcpRunning && (
        <div className="recommendation-banner" role="status">
          <span>本机 SkillHub MCP 尚未启动，外部 Agent 无法提交新推荐。</span>
          <Link to="/mcp">前往 MCP 服务启用</Link>
        </div>
      )}

      {runningTasks.map((task) => (
        <div className="recommendation-banner" role="status" key={task.projectPath}>
          <div className="recommendation-banner-info">
            <Loading>
              正在使用 {formatAgentLabel(task.agent, runner.availableAgents)} 分析 <code>{compactProjectPath(task.projectPath)}</code>…
            </Loading>
          </div>
          <button type="button" className="text-button" onClick={() => void runner.cancel(task.projectPath)}>
            取消
          </button>
        </div>
      ))}

      {currentProjectTask?.status === "failed" && (
        <div className="recommendation-banner" role="alert">
          <div className="recommendation-banner-info">
            <span>上次分析失败：{currentProjectTask.error || "请稍后重试"}</span>
          </div>
          <div className="action-row">
            {runner.canAutoRun && detail && (
              <button type="button" className="secondary" onClick={() => void startAnalysis(detail.projectPath)}>
                重试
              </button>
            )}
            {detail && <CopyButton value={buildRecommendationPrompt(detail.projectPath)} label="改用手动指令" />}
          </div>
        </div>
      )}

      {unmatchedRequestedProject && summaries.length > 0 && runner.taskFor(unmatchedRequestedProject)?.status !== "running" && (
        <div className="recommendation-banner" role="status">
          <div className="recommendation-banner-info">
            <span>
              项目 <code>{compactProjectPath(unmatchedRequestedProject)}</code> 尚未生成推荐方案。
            </span>
          </div>
          <div className="action-row">
            {runner.canAutoRun ? (
              <button type="button" onClick={() => void startAnalysis(unmatchedRequestedProject)}>
                <Sparkles size={15} strokeWidth={1.7} aria-hidden="true" />
                开始 AI 分析
              </button>
            ) : (
              <CopyButton value={buildRecommendationPrompt(unmatchedRequestedProject)} label="复制该项目推荐指令" />
            )}
          </div>
        </div>
      )}

      {summaries.length === 0 ? (
        <section className="section-panel recommendation-empty">
          <div className="recommendation-empty-head">
            <Sparkles size={18} strokeWidth={1.7} aria-hidden="true" />
            <div>
              <h2>还没有项目推荐方案</h2>
              <p>
                {runner.canAutoRun
                  ? "选择目标项目，点击「开始 AI 分析」即可在后台自动分析技术栈并生成技能推荐。"
                  : "选择目标项目并复制指令发送给已接入 SkillHub MCP 的 Agent（Codex / Claude Code / Gemini CLI / Antigravity）。"}
              </p>
            </div>
          </div>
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
                        onClick={() => setPromptPath(root)}
                      >
                        {item.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {runner.availableAgents.length > 1 && (
              <div className="field-stack">
                <span className="field-label">本机分析引擎</span>
                <div className="rec-chip-list">
                  {runner.availableAgents.map((agent) => (
                    <button
                      key={agent.id}
                      type="button"
                      className={`secondary rec-project-chip${runner.selectedAgent === agent.id ? " is-active" : ""}`}
                      onClick={() => runner.setPreferredAgent(agent.id)}
                    >
                      {agent.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="field-stack">
              <label className="field-label" htmlFor="rec-empty-path">目标项目路径</label>
              <div className="recommendation-prompt-controls">
                <input
                  id="rec-empty-path"
                  type="text"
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
                {runner.canAutoRun ? (
                  <button
                    type="button"
                    disabled={!promptPath.trim() || runner.taskFor(promptPath)?.status === "running"}
                    onClick={() => void startAnalysis(promptPath)}
                  >
                    <Sparkles size={15} strokeWidth={1.7} aria-hidden="true" />
                    {runner.taskFor(promptPath)?.status === "running" ? <Loading>分析中…</Loading> : "开始 AI 分析"}
                  </button>
                ) : (
                  <CopyButton value={promptText} label="复制推荐指令" variant="primary" />
                )}
              </div>
            </div>
            {runner.canAutoRun ? (
              <details className="rec-manual-details">
                <summary>改用外部 Agent 手动复制指令</summary>
                <div className="form-stack">
                  <pre className="code-block">{promptText}</pre>
                  <div className="action-row">
                    <CopyButton value={promptText} label="复制推荐指令" />
                  </div>
                </div>
              </details>
            ) : (
              <pre className="code-block">{promptText}</pre>
            )}
          </div>
        </section>
      ) : (
        <>
          <div className="page-toolbar recommendation-toolbar">
            <label className="recommendation-picker">
              <span className="sr-only">选择项目</span>
              <select value={selectedId} onChange={(event) => selectRecommendation(event.target.value)}>
                {summaries.map((item) => {
                  const total = (item.pendingLocalCount ?? 0) + (item.pendingDiscoveryCount ?? 0) + (item.pendingCustomCount ?? 0);
                  const disambiguate = duplicateNames.has(item.projectName) ? ` · ${compactProjectPath(item.projectPath)}` : "";
                  return (
                    <option key={item.id} value={item.id}>
                      {item.projectName}{disambiguate}（{total} 项推荐）
                    </option>
                  );
                })}
              </select>
            </label>

            {detail && (
              <div className="action-row">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => openProjectWorkspace(
                    detail.projectName,
                    matchedWorkspace?.path || `${normalizeProjectPath(detail.projectPath)}/.agents/skills`,
                  )}
                >
                  <FolderOpen size={15} strokeWidth={1.7} aria-hidden="true" />
                  {matchedWorkspace ? "前往项目工作区" : "添加为项目工作区"}
                </button>
                {runner.canAutoRun ? (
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
                )}
                <Menu label="更多操作">
                  {runner.canAutoRun && (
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
                  {dismissedCount > 0 && (
                    <button type="button" onClick={() => setShowDismissed((v) => !v)}>
                      {showDismissed ? "隐藏已忽略项" : `显示已忽略项 (${dismissedCount})`}
                    </button>
                  )}
                  <button
                    type="button"
                    className="danger-text"
                    disabled={busyAction}
                    onClick={() => void removeRecommendation()}
                  >
                    删除此项目方案
                  </button>
                </Menu>
              </div>
            )}
          </div>

          {loadingDetail && (
            <p role="status" className="empty-state"><Loading>正在加载推荐方案…</Loading></p>
          )}

          {!loadingDetail && detail && (
            <div className="recommendation-sections">
              <section className="section-panel recommendation-header-card">
                <div className="recommendation-meta-row">
                  <div className="recommendation-title-group">
                    <h2>{detail.projectName}</h2>
                    {detail.sourceClient && <span className="rec-chip is-client">{detail.sourceClient}</span>}
                    {matchedWorkspace && <span className="rec-chip is-ok">已关联工作区</span>}
                  </div>
                  {detail.updateTime && <span className="rec-muted">更新于 {formatTime(detail.updateTime)}</span>}
                </div>
                <p className="recommendation-path"><code>{detail.projectPath}</code></p>
                {detail.summary && <p className="recommendation-summary">{detail.summary}</p>}
                <div className="recommendation-stats-row">
                  <div className="rec-chip-list">
                    {activeLocalStats.total > 0 && (
                      <span className={`rec-chip${activeLocalStats.pending === 0 ? " is-ok" : ""}`}>
                        本地技能已安装 {activeLocalStats.installed}/{activeLocalStats.total}
                      </span>
                    )}
                    {(detail.projectTags ?? []).map((tag) => (
                      <span className="rec-chip" key={tag}>{tag}</span>
                    ))}
                  </div>
                </div>
              </section>

              <div className="recommendation-tabs-row">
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
                  <button type="button" className="text-button" onClick={() => setShowDismissed((v) => !v)}>
                    {showDismissed ? "隐藏已忽略" : `显示已忽略 (${dismissedCount})`}
                  </button>
                )}
              </div>

              {showLocal && (
                <section className="section-panel" aria-labelledby="rec-local-heading">
                  <div className="recommendation-section-head">
                    <div>
                      <h2 id="rec-local-heading">本地技能库 · 可直接装配</h2>
                      <p className="rec-muted">未安装项优先显示，可单项安装或勾选后批量安装到项目目录。</p>
                    </div>
                    {selectableUninstalledIds.length > 0 && (
                      <button type="button" className="text-button" onClick={toggleSelectAllUninstalled}>
                        {allUninstalledSelected ? "取消全选" : `全选未安装 (${selectableUninstalledIds.length})`}
                      </button>
                    )}
                  </div>

                  {visibleLocalSkills.length === 0 ? (
                    <div className="empty-state">
                      <p>暂无待处理的本地技能推荐。</p>
                      {!showDismissed && dismissedLocalCount > 0 && (
                        <button type="button" className="text-button" onClick={() => setShowDismissed(true)}>
                          查看已忽略的 {dismissedLocalCount} 项
                        </button>
                      )}
                    </div>
                  ) : (
                    <ul className="recommendation-list">
                      {visibleLocalSkills.map((item) => {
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
                          <li key={item.skillId} className={`recommendation-item${item.dismissed ? " is-dismissed" : ""}${isInstalled ? " is-installed" : ""}`}>
                            <label className="recommendation-check" title={disabledReason}>
                              <input
                                type="checkbox"
                                checked={selectedSkillIds.has(item.skillId)}
                                disabled={!canInstall}
                                onChange={() => toggleSkill(item.skillId)}
                              />
                              <span className="sr-only">选择 {skillName}</span>
                            </label>
                            <div className="recommendation-item-body">
                              <div className="recommendation-item-title">
                                <strong>{skillName}</strong>
                                <span className={`rec-chip${item.priority === "high" ? " is-high" : ""}`}>{priorityLabel(item.priority)}</span>
                                {item.missing ? (
                                  <span className="rec-chip">技能已删除</span>
                                ) : isInstalled ? (
                                  <span className="rec-chip is-ok">项目已安装</span>
                                ) : (
                                  <span className="rec-chip">未安装</span>
                                )}
                                {item.skill?.category && <span className="rec-chip">{item.skill.category}</span>}
                              </div>
                              {item.reason && <p className="recommendation-reason">{item.reason}</p>}
                            </div>
                            <div className="recommendation-item-actions">
                              {canInstall && versionId && (
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={installing}
                                  onClick={() => openInstallDialogFor([{ skillId: item.skillId, versionId, name: skillName }])}
                                >
                                  安装
                                </button>
                              )}
                              {!item.missing && <Link className="text-button" to={`/skills/${item.skillId}`}>查看</Link>}
                              <button
                                type="button"
                                className="text-button"
                                disabled={busyAction}
                                onClick={() => void toggleDismiss("local", item.skillId, !item.dismissed)}
                              >
                                {item.dismissed ? "恢复" : "忽略"}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}

              {showDiscovery && (
                <section className="section-panel" aria-labelledby="rec-discovery-heading">
                  <div className="recommendation-section-head">
                    <div>
                      <h2 id="rec-discovery-heading">发现推荐 · 建议收录</h2>
                      <p className="rec-muted">来自 skills.sh 的真实公开技能，收录到本地库后可直接安装到当前项目。</p>
                    </div>
                  </div>

                  {visibleDiscoverySkills.length === 0 ? (
                    <div className="empty-state">
                      <p>暂无待处理的外部发现推荐。</p>
                      {!showDismissed && dismissedDiscoveryCount > 0 && (
                        <button type="button" className="text-button" onClick={() => setShowDismissed(true)}>
                          查看已忽略的 {dismissedDiscoveryCount} 项
                        </button>
                      )}
                    </div>
                  ) : (
                    <ul className="recommendation-list">
                      {visibleDiscoverySkills.map((item) => {
                        const matched = discoveryInstalledMatch(
                          {
                            id: item.externalId,
                            name: item.name,
                            source: item.source,
                            installs: 0,
                          },
                          installedIndex,
                        );
                        const matchedSkill = matched?.kind === "skill" ? librarySkillsById.get(matched.skillId) : undefined;
                        const matchedName = matchedSkill?.name || item.name;
                        const isProjectInstalled = Boolean(matchedName && installedSkillNames.has(matchedName.trim().toLowerCase()));
                        const canInstallMatched = Boolean(
                          !item.dismissed
                          && !isProjectInstalled
                          && matchedSkill?.id
                          && matchedSkill.defaultVersion?.id,
                        );
                        const canIntake = isGitHubSource(item.source);
                        return (
                          <li key={item.externalId} className={`recommendation-item${item.dismissed ? " is-dismissed" : ""}${isProjectInstalled ? " is-installed" : ""}`}>
                            <div className="recommendation-item-body">
                              <div className="recommendation-item-title">
                                <strong>{item.name}</strong>
                                <span className="rec-chip">{item.provider || "skills.sh"} · {item.source}</span>
                                {isProjectInstalled ? (
                                  <span className="rec-chip is-ok">项目已安装</span>
                                ) : matched ? (
                                  <span className="rec-chip is-ok">已在本地库</span>
                                ) : null}
                              </div>
                              {item.reason && <p className="recommendation-reason">{item.reason}</p>}
                            </div>
                            <div className="recommendation-item-actions">
                              {canInstallMatched && matchedSkill?.defaultVersion?.id && (
                                <button
                                  type="button"
                                  className="secondary"
                                  disabled={installing}
                                  onClick={() => openInstallDialogFor([{
                                    skillId: matchedSkill.id,
                                    versionId: matchedSkill.defaultVersion!.id,
                                    name: matchedSkill.name,
                                  }])}
                                >
                                  安装到项目
                                </button>
                              )}
                              {matched?.kind === "skill" ? (
                                <Link className="text-button" to={`/skills/${matched.skillId}`}>查看已收录</Link>
                              ) : canIntake ? (
                                <button
                                  type="button"
                                  className="secondary"
                                  onClick={() => setIntakeSource({ url: `https://github.com/${item.source}`, skillId: item.externalId })}
                                >
                                  预览并收录
                                </button>
                              ) : (
                                <Link className="text-button" to={`/discover?q=${encodeURIComponent(item.name)}`}>去发现页搜索</Link>
                              )}
                              <button
                                type="button"
                                className="text-button"
                                disabled={busyAction}
                                onClick={() => void toggleDismiss("discovery", item.externalId, !item.dismissed)}
                              >
                                {item.dismissed ? "恢复" : "忽略"}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}

              {showCustom && (
                <section className="section-panel" aria-labelledby="rec-custom-heading">
                  <div className="recommendation-section-head">
                    <div>
                      <h2 id="rec-custom-heading">专属定制 · 建议新建</h2>
                      <p className="rec-muted">针对本项目独有约定的定制技能蓝图，复制指令发给 Agent 即可生成 SKILL.md。</p>
                    </div>
                  </div>

                  {visibleCustomProposals.length === 0 ? (
                    <div className="empty-state">
                      <p>暂无待处理的定制技能建议。</p>
                      {!showDismissed && dismissedCustomCount > 0 && (
                        <button type="button" className="text-button" onClick={() => setShowDismissed(true)}>
                          查看已忽略的 {dismissedCustomCount} 项
                        </button>
                      )}
                    </div>
                  ) : (
                    <ul className="recommendation-list">
                      {visibleCustomProposals.map((proposal) => {
                        const key = proposal.suggestedName || "";
                        const isCreated = Boolean(key && installedSkillNames.has(key.trim().toLowerCase()));
                        return (
                          <li key={key} className={`recommendation-item${proposal.dismissed ? " is-dismissed" : ""}${isCreated ? " is-installed" : ""}`}>
                            <div className="recommendation-item-body">
                              <div className="recommendation-item-title">
                                <strong>{proposal.suggestedName}</strong>
                                <span className="rec-chip is-high">建议定制</span>
                                {isCreated && <span className="rec-chip is-ok">项目已存在</span>}
                              </div>
                              {proposal.purpose && <p className="recommendation-purpose">{proposal.purpose}</p>}
                              {proposal.reason && <p className="recommendation-reason">{proposal.reason}</p>}
                              {(proposal.keyRules ?? []).length > 0 && (
                                <ul className="recommendation-rules">
                                  {(proposal.keyRules ?? []).map((rule) => (
                                    <li key={rule}>{rule}</li>
                                  ))}
                                </ul>
                              )}
                            </div>
                            <div className="recommendation-item-actions">
                              <CopyButton value={buildCustomSkillPrompt(detail.projectPath, proposal, activeSkillsSubdir)} label="复制生成指令" />
                              <button
                                type="button"
                                className="text-button"
                                disabled={busyAction}
                                onClick={() => void toggleDismiss("custom", key, !proposal.dismissed)}
                              >
                                {proposal.dismissed ? "恢复" : "忽略"}
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              )}
            </div>
          )}
        </>
      )}

      <datalist id="recommendation-project-paths">
        {projectWorkspaces.map((item) => (
          <option key={item.id} value={workspaceProjectRoot(item.path)}>{item.name}</option>
        ))}
      </datalist>

      {promptDialogOpen && (
        <Dialog title={runner.canAutoRun ? "新项目 AI 推荐分析" : "生成新项目推荐指令"} onClose={() => setPromptDialogOpen(false)}>
          <div className="form-stack">
            {!runner.canAutoRun && mcpSupported && !mcpRunning && (
              <div className="recommendation-banner" role="status">
                <span>本机 SkillHub MCP 尚未启动，外部 Agent 无法提交推荐。</span>
                <Link to="/mcp" onClick={() => setPromptDialogOpen(false)}>前往启用</Link>
              </div>
            )}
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
                        onClick={() => setPromptPath(root)}
                      >
                        {item.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {runner.availableAgents.length > 0 && (
              <div className="field-stack">
                <span className="field-label">本机分析引擎</span>
                <div className="rec-chip-list">
                  {runner.availableAgents.map((agent) => (
                    <button
                      key={agent.id}
                      type="button"
                      className={`secondary rec-project-chip${runner.selectedAgent === agent.id ? " is-active" : ""}`}
                      onClick={() => runner.setPreferredAgent(agent.id)}
                    >
                      {agent.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="field-stack">
              <label className="field-label" htmlFor="rec-dialog-path">目标项目路径</label>
              <div className="recommendation-prompt-controls">
                <input
                  id="rec-dialog-path"
                  type="text"
                  autoFocus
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
              <span className="rec-muted">
                {runner.canAutoRun
                  ? "后端将自动注入本机 SkillHub MCP 并以只读方式分析该项目，完成后自动刷新推荐列表。"
                  : "复制到已接入 SkillHub MCP 的 AI Agent 会话中，分析完成后切回此页即可自动刷新。"}
              </span>
            </div>
            {runner.canAutoRun ? (
              <details className="rec-manual-details">
                <summary>改用外部 Agent 手动复制指令</summary>
                <div className="form-stack">
                  <pre className="code-block">{promptText}</pre>
                  <div className="action-row">
                    <CopyButton value={promptText} label="复制推荐指令" />
                  </div>
                </div>
              </details>
            ) : (
              <pre className="code-block">{promptText}</pre>
            )}
            <div className="dialog-actions">
              <button type="button" className="secondary" onClick={() => setPromptDialogOpen(false)}>关闭</button>
              {runner.canAutoRun ? (
                <button
                  type="button"
                  disabled={!promptPath.trim() || runner.taskFor(promptPath)?.status === "running"}
                  onClick={() => void startAnalysis(promptPath, true)}
                >
                  <Sparkles size={15} strokeWidth={1.7} aria-hidden="true" />
                  开始 AI 分析
                </button>
              ) : (
                <CopyButton value={promptText} label="复制推荐指令" variant="primary" />
              )}
            </div>
          </div>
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
              <span className="rec-muted">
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
        <Dialog title="从 GitHub 预览并收录" disableClose={intakeBusy} onClose={() => setIntakeSource(null)}>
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
