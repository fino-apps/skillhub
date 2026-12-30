import { getLocale, t } from "@/i18n";
import { useI18n } from "@/i18n/context";
import { FolderPlus, RefreshCw, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import {
  deleteProjectRecommendation,
  dismissProjectRecommendationItem,
  getProjectRecommendation,
  getSkill,
  getSkillhubMcp,
  getWorkspaceLink,
  listProjectRecommendations,
  manageWorkspaceSkill,
  scanProject,
} from "@/generated/api-client";
import { isGitHubSource } from "./discovery-batch";
import { buildInstalledDiscoveryIndex, discoveryInstalledMatch, type InstalledDiscoveryIndex } from "./discovery-batch-state";
import GitHubIntake from "./github-intake";
import { canPickDirectory, fetchAllSkills, invalidateLibraryCache, localCandidate, message, pickDirectory, type Candidate, type Skill } from "./library-api";
import { useLibraryFacets } from "./use-library-facets";
import { Loading } from "./loading";
import {
  buildCustomSkillPrompt,
  compactProjectPath,
  existingSkillKey,
  formatRecommendationPrompt,
  normalizeProjectPath,
  projectRootOf,
  projectSkillDirectories,
  projectSkillsSubdir,
  relativeSkillDirectory,
  workspaceProjectRoot,
  type CustomSkillProposal,
  type ExistingSkillAssessment,
} from "./recommendation-prompt";
import { RecommendationGuide } from "./recommendation-guide";
import { useRecommendationPrompt } from "./use-recommendation-runner";
import { LoadError, CopyButton, Dialog, Menu, OperationFeedback, OverlayStack, PageState, Popover, SearchInput, Tabs, useConfirm } from "./skill-ui";
import { workspaceDirectories, workspaceNavigation, type WorkspaceContext } from "./workspace-state";
import { findWorkspaceConflict } from "./workspace-conflicts";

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
  pendingCleanupCount?: number;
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
  existingSkills?: ExistingSkillAssessment[];
  localSkills?: LocalRecommendationItem[];
  discoverySkills?: DiscoveryRecommendationItem[];
  customProposals?: CustomSkillProposal[];
  createTime?: string;
  updateTime?: string;
};

type ScannedProjectSkill = {
  directory: string;
  relDir: string;
  path: string;
  name: string;
  contentDigest: string;
};

type RecommendationKind = "existing" | "local" | "discovery" | "custom";

type InstallTargetItem = {
  skillId: string;
  versionId: string;
  name: string;
};

type SectionTab = "all" | "existing" | "local" | "discovery" | "custom";

const EMPTY_INSTALLED: InstalledDiscoveryIndex = { repos: new Set(), skills: new Map() };
const PRIORITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };
const VERDICT_ORDER: Record<string, number> = { remove: 0, replace: 1, keep: 2 };
const INSTALL_DIR_PRESETS = [".agents/skills", ".claude/skills", ".codex/skills"] as const;

function parseSectionTab(raw: string | null): SectionTab {
  if (raw === "existing" || raw === "local" || raw === "discovery" || raw === "custom") return raw;
  return "all";
}

function verdictLabel(verdict?: string): string {
  if (verdict === "remove") return t("review.remove.recommended");
  if (verdict === "replace") return t("review.replace.recommended");
  return t("review.keep.recommended");
}

function priorityLabel(priority?: string): string {
  if (priority === "high") return t("review.recommended");
  if (priority === "low") return t("review.as.needed");
  return t("review.optional");
}

function pendingTotal(item: RecommendationSummary): number {
  return (item.pendingCleanupCount ?? 0)
    + (item.pendingLocalCount ?? 0)
    + (item.pendingDiscoveryCount ?? 0)
    + (item.pendingCustomCount ?? 0);
}

function formatRelativeTime(raw: string): string {
  const time = new Date(raw).getTime();
  if (Number.isNaN(time)) return "";
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 1) return t("review.just.now");
  if (minutes < 60) return t("stats.time.minutesAgo", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("stats.time.hoursAgo", { count: hours });
  const days = Math.round(hours / 24);
  if (days < 30) return t("stats.time.daysAgo", { count: days });
  return new Date(raw).toLocaleDateString(getLocale());
}

function formatTime(raw?: string): string {
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString(getLocale(), { hour12: false });
}

const emptyScan = {
  project: "",
  key: "",
  revision: -1,
  names: new Set<string>(),
  byKey: new Map<string, ScannedProjectSkill>(),
  directories: new Set<string>(),
};

export default function RecommendationsPage() {
  useI18n();
  const { state: workspaceState, setState: setWorkspaceState, libraryRevision } = useOutletContext<WorkspaceContext>();
  const openingWorkspace = useRef(false);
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
  const [loadedDetail, setDetail] = useState<RecommendationDetail | null>(null);
  const detail = loadedDetail?.id === selectedId ? loadedDetail : null;
  const listRequest = useRef<AbortController | null>(null);
  const [listError, setListError] = useState("");
  const [detailError, setDetailError] = useState("");
  const detailRequest = useRef(0);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [refreshCount, setRefreshCount] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [lastInstalledTarget, setLastInstalledTarget] = useState<{ projectName: string; directory: string } | null>(null);
  const [lastDismissed, setLastDismissed] = useState<{
    recommendationId: string;
    kind: RecommendationKind;
    itemKey: string;
    label: string;
    wasSelected?: boolean;
  } | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);
  const [showKeepExisting, setShowKeepExisting] = useState(false);
  const [projectQuery, setProjectQuery] = useState("");

  const [promptDialogOpen, setPromptDialogOpen] = useState(false);
  const [promptPath, setPromptPath] = useState(requestedProject);
  const [selectedSkillIds, setSelectedSkillIds] = useState<Set<string>>(new Set());
  const [scan, setScan] = useState(emptyScan);
  const [extraScanDirs, setExtraScanDirs] = useState<Record<string, string[]>>({});
  const [scanRevision, setScanRevision] = useState(0);
  const [installedIndex, setInstalledIndex] = useState<InstalledDiscoveryIndex>(EMPTY_INSTALLED);
  const [librarySkillsById, setLibrarySkillsById] = useState<Map<string, Skill>>(new Map());

  const [installItems, setInstallItems] = useState<InstallTargetItem[] | null>(null);
  const [installDirectory, setInstallDirectory] = useState("");
  const [installing, setInstalling] = useState(false);
  const [intakeSource, setIntakeSource] = useState<{ url: string; skillId?: string } | null>(null);
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [intakeKey, setIntakeKey] = useState(0);
  const facets = useLibraryFacets(libraryRevision, intakeKey);

  const initializedSelectionFor = useRef("");
  const { confirm, dialog: confirmDialog } = useConfirm();

  useEffect(() => {
    if (!notice || error || lastInstalledTarget) return;
    const delay = lastDismissed ? 6000 : 4000;
    const timer = window.setTimeout(() => {
      setNotice("");
      setLastDismissed(null);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [notice, error, lastInstalledTarget, lastDismissed]);

  const setSectionTab = useCallback((next: SectionTab) => {
    setParams((previous) => {
      const updated = new URLSearchParams(previous);
      if (next === "all") updated.delete("tab");
      else updated.set("tab", next);
      return updated;
    }, { replace: true });
  }, [setParams]);

  const loadList = useCallback(async (silent = false) => {
    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    const { signal } = controller;
    if (!silent) setLoadingList(true);
    try {
      const [mcpRes, listRes] = await Promise.all([
        getSkillhubMcp<{ supported?: boolean; running?: boolean }>({}, { signal }).catch(() => ({ supported: false, running: false })),
        listProjectRecommendations<{ recommendations?: RecommendationSummary[] }>({}, { signal }),
      ]);
      if (signal.aborted) return;
      setMcpSupported(Boolean(mcpRes.supported));
      setMcpRunning(Boolean(mcpRes.running));
      const rows = listRes.recommendations ?? [];
      setListError("");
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
      if (!signal.aborted && !silent) setListError(message(err));
    } finally {
      if (!signal.aborted) setLoadingList(false);
    }
  }, [requestedId, requestedProject]);

  const loadDetail = useCallback(async (id: string, silent = false) => {
    const request = ++detailRequest.current;
    if (!id) {
      setLoadingDetail(false);
      setDetailError("");
      setDetail(null);
      return;
    }
    if (!silent) {
      setDetailError("");
      setLoadingDetail(true);
    }
    try {
      const response = await getProjectRecommendation<{ recommendation?: RecommendationDetail }>({ recommendationId: id });
      if (request !== detailRequest.current) return;
      setDetailError(response.recommendation ? "" : t("rec.missing"));
      setDetail(response.recommendation ?? null);
    } catch (err) {
      if (request === detailRequest.current && !silent) {
        setDetailError(message(err));
        setDetail(null);
      }
    } finally {
      if (request === detailRequest.current) setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadList(false);
    return () => listRequest.current?.abort();
  }, [loadList]);

  useEffect(() => {
    void loadDetail(selectedId, false);
    return () => { detailRequest.current++; };
  }, [loadDetail, selectedId]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchAllSkills(controller.signal).then((skills) => {
      if (controller.signal.aborted) return;
      setInstalledIndex(buildInstalledDiscoveryIndex(skills));
      setLibrarySkillsById(new Map(skills.map((skill) => [skill.id, skill])));
    }).catch(() => {});
    return () => controller.abort();
  }, [libraryRevision, intakeKey]);

  const matchedWorkspace = useMemo(() => {
    if (!detail?.projectPath) return undefined;
    const normalizedProject = normalizeProjectPath(detail.projectPath);
    return projectWorkspaces.find((item) => projectRootOf(item) === normalizedProject);
  }, [detail?.projectPath, projectWorkspaces]);

  const existingScanDirs = useMemo(() => {
    if (!detail?.projectPath) return [];
    const root = workspaceProjectRoot(detail.projectPath);
    if (!root) return [];
    const prefix = root === "/" ? "" : root;
    const dirs: string[] = [];
    for (const item of detail.existingSkills ?? []) {
      const rel = existingSkillKey(item.directory);
      if (!rel || rel === "." || rel.startsWith("/") || rel.includes("..")) continue;
      dirs.push(`${prefix}/${rel}`);
    }
    return dirs;
  }, [detail?.projectPath, detail?.existingSkills]);

  const projectPath = normalizeProjectPath(detail?.projectPath || "");
  // Unchanged directory lists should not trigger another scan after a detail refresh.
  const scanKey = JSON.stringify(projectSkillDirectories(projectPath, [
    ...(matchedWorkspace ? workspaceDirectories(matchedWorkspace) : []),
    ...(extraScanDirs[projectPath] ?? []),
    ...existingScanDirs,
  ]));

  const currentScan = scan.project === projectPath ? scan : emptyScan;
  const { names: installedSkillNames, byKey: installedByKey } = currentScan;
  const scanReadyForCurrent = currentScan.key === scanKey && currentScan.revision === scanRevision;

  useEffect(() => {
    if (!projectPath) return;
    const controller = new AbortController();
    const { signal } = controller;
    const dirs: string[] = JSON.parse(scanKey);
    void Promise.all(dirs.map(async (dir) => {
      const scanned = await scanProject<{ skills?: Candidate[] }>({ projectPath: dir }, { signal })
        .catch(() => null);
      return { dir, scanned };
    })).then((results) => {
      if (signal.aborted) return;
      const names = new Set<string>();
      const byKey = new Map<string, ScannedProjectSkill>();
      const directories = new Set<string>();
      for (const { dir, scanned } of results) {
        if (!scanned) continue;
        const relDir = relativeSkillDirectory(projectPath, dir);
        directories.add(existingSkillKey(relDir).toLowerCase());
        for (const item of scanned.skills ?? []) {
          const name = item.name?.trim() || "";
          const path = item.path?.trim() || name;
          if (name) names.add(name.toLowerCase());
          if (path && !path.includes("/")) names.add(path.toLowerCase());
          const entry: ScannedProjectSkill = {
            directory: dir,
            relDir,
            path,
            name,
            contentDigest: item.contentDigest || "",
          };
          if (path) byKey.set(existingSkillKey(relDir, path).toLowerCase(), entry);
          if (name) byKey.set(existingSkillKey(relDir, name).toLowerCase(), entry);
        }
      }
      setScan({ project: projectPath, key: scanKey, revision: scanRevision, names, byKey, directories });
    });
    return () => controller.abort();
  }, [projectPath, scanKey, scanRevision]);

  const rescanCurrentProject = useCallback(() => setScanRevision((value) => value + 1), []);

  useEffect(() => {
    let timer: number | undefined;
    const refresh = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== "visible" || loadingList || loadingDetail) return;
      timer = window.setTimeout(() => {
        void loadList(true);
        if (selectedId) void loadDetail(selectedId, true);
        rescanCurrentProject();
      }, 120);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadList, loadDetail, selectedId, loadingList, loadingDetail, rescanCurrentProject]);

  const findScannedExisting = useCallback((item: ExistingSkillAssessment): ScannedProjectSkill | undefined => {
    const key = existingSkillKey(item.directory, item.name).toLowerCase();
    return installedByKey.get(key);
  }, [installedByKey]);

  const sortedExistingSkills = useMemo(() => {
    const items = [...(detail?.existingSkills ?? [])];
    items.sort((a, b) => {
      const aPresent = Boolean(findScannedExisting(a));
      const bPresent = Boolean(findScannedExisting(b));
      if (aPresent !== bPresent) return aPresent ? -1 : 1;
      return (VERDICT_ORDER[a.verdict] ?? 2) - (VERDICT_ORDER[b.verdict] ?? 2);
    });
    return items;
  }, [detail?.existingSkills, findScannedExisting]);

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
    if (!currentId) {
      initializedSelectionFor.current = "";
      setSelectedSkillIds(new Set());
      return;
    }
    if (!scanReadyForCurrent) return;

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
  }, [detail?.id, scanReadyForCurrent, sortedLocalSkills, installedSkillNames, selectableSet]);

  const visibleExistingSkills = useMemo(() => sortedExistingSkills.filter((item) => {
    if (!showDismissed && item.dismissed) return false;
    if (item.verdict === "keep") {
      if (sectionTab === "existing") return showKeepExisting || Boolean(showDismissed && item.dismissed);
      return Boolean(showDismissed && item.dismissed);
    }
    return true;
  }), [sortedExistingSkills, showDismissed, sectionTab, showKeepExisting]);
  const existingActionableCount = useMemo(
    () => sortedExistingSkills.filter((item) => item.verdict !== "keep" && (showDismissed || !item.dismissed)).length,
    [sortedExistingSkills, showDismissed],
  );
  const keepExistingCount = useMemo(
    () => sortedExistingSkills.filter((item) => item.verdict === "keep" && !item.dismissed).length,
    [sortedExistingSkills],
  );
  const cleanableExistingItems = useMemo(
    () => sortedExistingSkills.filter((item) => !item.dismissed && item.verdict !== "keep" && Boolean(findScannedExisting(item))),
    [sortedExistingSkills, findScannedExisting],
  );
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

  const dismissedExistingCount = useMemo(
    () => (detail?.existingSkills ?? []).filter((item) => item.dismissed).length,
    [detail?.existingSkills],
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
  const dismissedCount = dismissedExistingCount + dismissedLocalCount + dismissedDiscoveryCount + dismissedCustomCount;

  const activeExistingStats = useMemo(() => {
    const items = detail?.existingSkills ?? [];
    const keep = items.filter((item) => item.verdict === "keep" && !item.dismissed).length;
    const cleanup = items.filter((item) => !item.dismissed && (item.verdict === "remove" || item.verdict === "replace")).length;
    return { total: items.length, keep, cleanup };
  }, [detail?.existingSkills]);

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

  const totalVisibleCount = existingActionableCount
    + visibleLocalSkills.length
    + visibleDiscoverySkills.length
    + visibleCustomProposals.length;
  const allUninstalledSelected = selectableUninstalledIds.length > 0
    && selectableUninstalledIds.every((id) => selectedSkillIds.has(id));

  function selectRecommendation(id: string) {
    setSelectedId(id);
    setShowDismissed(false);
    setShowKeepExisting(false);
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

  async function toggleDismiss(
    kind: RecommendationKind,
    itemKey: string,
    dismissed: boolean,
    label?: string,
  ) {
    if (!detail) return;
    const wasSelected = dismissed && kind === "local" && selectedSkillIds.has(itemKey);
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
      setLastInstalledTarget(null);
      if (dismissed) {
        const displayName = label?.trim() || itemKey;
        setLastDismissed({ recommendationId: detail.id, kind, itemKey, label: displayName, wasSelected });
        setNotice(t("rec.dismissed", { name: displayName }));
      } else {
        setLastDismissed(null);
        setNotice(label ? t("rec.restored", { name: label }) : t("rec.restoredItem"));
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setBusyAction(false);
    }
  }

  async function undoLastDismiss() {
    if (!lastDismissed) return;
    const target = lastDismissed;
    setBusyAction(true);
    setError("");
    try {
      await dismissProjectRecommendationItem({
        recommendationId: target.recommendationId,
        kind: target.kind,
        itemKey: target.itemKey,
        dismissed: false,
      });
      await Promise.all([loadDetail(target.recommendationId, true), loadList(true)]);
      if (target.wasSelected && target.kind === "local") {
        setSelectedSkillIds((previous) => {
          const next = new Set(previous);
          next.add(target.itemKey);
          return next;
        });
      }
      setLastDismissed(null);
      setNotice(t("rec.undoDismiss", { name: target.label }));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusyAction(false);
    }
  }

  async function trashScannedSkill(entry: ScannedProjectSkill) {
    let expectedDigest = entry.contentDigest;
    if (!expectedDigest) {
      const status = await getWorkspaceLink<{ workspaceDigest?: string }>({
        directory: localCandidate(entry.directory, entry.path),
      });
      expectedDigest = status.workspaceDigest || "";
    }
    await manageWorkspaceSkill({
      action: "delete",
      directory: entry.directory,
      path: entry.path,
      expectedDigest,
    });
  }

  async function removeExistingItem(item: ExistingSkillAssessment) {
    const entry = findScannedExisting(item);
    if (!entry) {
      rescanCurrentProject();
      return;
    }
    setBusyAction(true);
    setError("");
    setLastInstalledTarget(null);
    setLastDismissed(null);
    try {
      await trashScannedSkill(entry);
      rescanCurrentProject();
      setNotice(t("rec.movedTrash", { name: item.name }));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusyAction(false);
    }
  }

  async function replaceExistingItem(item: ExistingSkillAssessment, replacement: Skill) {
    const entry = findScannedExisting(item);
    const versionId = replacement.defaultVersion?.id;
    if (!entry || !versionId) return;

    const confirmed = await confirm({
      title: t("rec.replaceTitle"),
      message: t("rec.replaceConfirm", { name: item.name, replacement: replacement.name, directory: entry.relDir }),
      confirmLabel: t("rec.removeInstall"),
    });
    if (!confirmed) return;

    setBusyAction(true);
    setError("");
    setLastDismissed(null);
    try {
      await trashScannedSkill(entry);
      await manageWorkspaceSkill({
        action: "install",
        directory: entry.directory,
        skillId: replacement.id,
        versionId,
      });
      rescanCurrentProject();
      setLastInstalledTarget({ projectName: detail?.projectName || "", directory: entry.directory });
      setNotice(t("rec.replaced", { name: item.name, replacement: replacement.name }));
    } catch (err) {
      rescanCurrentProject();
      setLastInstalledTarget(null);
      setError(message(err));
    } finally {
      setBusyAction(false);
    }
  }

  async function batchRemoveExisting() {
    if (cleanableExistingItems.length === 0) return;
    const confirmed = await confirm({
      title: t("rec.batchTitle"),
      message: t("rec.batchConfirm", { count: cleanableExistingItems.length }),
      confirmLabel: t("rec.removeCount", { count: cleanableExistingItems.length }),
      danger: true,
    });
    if (!confirmed) return;

    setBusyAction(true);
    setError("");
    setLastInstalledTarget(null);
    setLastDismissed(null);
    let okCount = 0;
    const failures: string[] = [];

    for (const item of cleanableExistingItems) {
      const entry = findScannedExisting(item);
      if (!entry) continue;
      try {
        await trashScannedSkill(entry);
        okCount++;
      } catch (err) {
        failures.push(`${item.name}：${message(err)}`);
      }
    }

    rescanCurrentProject();
    setBusyAction(false);

    if (failures.length === 0) {
      setNotice(t("rec.removedCount", { count: okCount }));
    } else if (okCount > 0) {
      setError(t("rec.removePartial", { count: okCount, failed: failures.length, error: failures[0] }));
    } else {
      setError(t("rec.removeError", { error: failures[0] }));
    }
  }

  async function removeRecommendation() {
    if (!detail) return;
    const confirmed = await confirm({
      title: t("rec.deleteTitle"),
      message: t("rec.deleteConfirm", { name: detail.projectName }),
      confirmLabel: t("rec.delete"),
      danger: true,
    });
    if (!confirmed) return;

    setBusyAction(true);
    setError("");
    try {
      await deleteProjectRecommendation({ recommendationId: detail.id });
      setLastInstalledTarget(null);
      setLastDismissed(null);
      setNotice(t("rec.deleted"));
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

  function refreshLibrary() {
    invalidateLibraryCache();
    setIntakeKey((k) => k + 1);
  }

  const defaultInstallDirectory = matchedWorkspace?.path || `${normalizeProjectPath(detail?.projectPath || "")}/.agents/skills`;

  function openInstallDialogFor(items: InstallTargetItem[]) {
    if (!detail || items.length === 0) return;
    setInstallDirectory(defaultInstallDirectory);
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
    const failures: string[] = [];
    const installedIds = new Set<string>();

    for (const item of installItems) {
      try {
        await manageWorkspaceSkill({
          action: "install",
          directory: targetDir,
          skillId: item.skillId,
          versionId: item.versionId,
        });
        installedIds.add(item.skillId);
      } catch (err) {
        failures.push(`${item.name}：${message(err)}`);
      }
    }

    const okCount = installedIds.size;
    setInstalling(false);
    setInstallItems(null);
    setSelectedSkillIds((current) => {
      const next = new Set<string>();
      for (const id of current) {
        if (!installedIds.has(id)) next.add(id);
      }
      return next;
    });
    setExtraScanDirs((previous) => {
      const dirs = previous[projectPath] ?? [];
      return dirs.includes(targetDir) ? previous : { ...previous, [projectPath]: [...dirs, targetDir] };
    });
    rescanCurrentProject();

    if (failures.length === 0) {
      setLastInstalledTarget({ projectName: detail.projectName, directory: targetDir });
      setNotice(t("rec.installSuccess", { count: okCount, directory: targetDir }));
    } else if (okCount > 0) {
      setLastInstalledTarget({ projectName: detail.projectName, directory: targetDir });
      setError(t("rec.installPartial", { count: okCount, failed: failures.length, error: failures[0] }));
    } else {
      setLastInstalledTarget(null);
      setError(t("rec.installError", { error: failures[0] }));
    }
  }

  async function openProjectWorkspace(projectName: string, directory: string) {
    if (openingWorkspace.current) return;
    openingWorkspace.current = true;
    const normalizedDir = normalizeProjectPath(directory);
    const item = { id: crypto.randomUUID(), name: projectName, scope: "project" as const, path: normalizedDir, projectRoot: normalizeProjectPath(detail?.projectPath || "") || workspaceProjectRoot(normalizedDir) };
    try {
      const conflict = await findWorkspaceConflict(item, workspaceState.items);
      if (conflict?.kind === "workspace") {
        if (!conflict.directory) {
          setError(t("rec.conflict", { name: conflict.workspace.name }));
          return;
        }
        workspaceNavigation.workspaceId = conflict.workspace.id;
        workspaceNavigation.directory = conflict.directory;
        workspaceNavigation.scroll = 0;
        setWorkspaceState((previous) => ({ ...previous, selected: conflict.workspace.id }));
      } else {
        setWorkspaceState((previous) => ({ ...previous, items: [...previous.items, item], selected: item.id }));
      }
      navigate("/workspace");
    } catch (error) {
      setError(t("rec.checkError", { error: message(error) }));
    } finally {
      openingWorkspace.current = false;
    }
  }

  function openNewPromptDialog() {
    setPromptPath(unmatchedRequestedProject || "");
    setPromptDialogOpen(true);
  }

  const prompt = useRecommendationPrompt();
  const promptTemplate = prompt.template;
  const validProject = /^(?:\/|[A-Za-z]:[\\/])/.test(promptPath.trim());
  const promptText = validProject ? formatRecommendationPrompt(promptTemplate, promptPath) : "";
  const activeSkillsSubdir = useMemo(() => matchedWorkspace ? relativeSkillDirectory(projectRootOf(matchedWorkspace), matchedWorkspace.path) || projectSkillsSubdir(matchedWorkspace.path) : projectSkillsSubdir(), [matchedWorkspace]);

  function refreshAll() {
    void loadList(false);
    if (selectedId) void loadDetail(selectedId, false);
    rescanCurrentProject();
  }

  const currentSummary = summaries.find((item) => item.id === selectedId);
  const switcherQuery = projectQuery.trim().toLowerCase();
  const sortedSummaries = [...summaries]
    .filter((item) => !switcherQuery || `${item.projectName} ${item.projectPath}`.toLowerCase().includes(switcherQuery))
    .sort((a, b) => (b.updateTime || "").localeCompare(a.updateTime || ""));
  const analyzedRoots = new Set(summaries.map((item) => normalizeProjectPath(item.projectPath)));
  const allUnanalyzedWorkspaces = projectWorkspaces.filter((item) => !analyzedRoots.has(projectRootOf(item)));
  const unanalyzedCount = allUnanalyzedWorkspaces.length;
  const unanalyzedWorkspaces = allUnanalyzedWorkspaces.filter(
    (item) => !switcherQuery || `${item.name} ${item.path}`.toLowerCase().includes(switcherQuery),
  );

  const projectPicker = summaries.length > 0 ? (
    <Popover
      className="filter-popover project-switcher"
      label={t("review.switch.project")}
      closeOnSelect
      onOpenChange={(open) => { if (!open) setProjectQuery(""); }}
      summary={(
        <>
          <span className="project-switcher-name">{currentSummary?.projectName || t("review.select.project")}</span>
          {currentSummary && (
            <span className="project-switcher-count">
              {pendingTotal(currentSummary) > 0 ? t("rec.pending", { count: pendingTotal(currentSummary) }) : t("review.done")}
            </span>
          )}
          {summaries.length > 1 && <span className="project-switcher-total">{t("rec.projects", { count: summaries.length })}</span>}
        </>
      )}
    >
      <div className="popover-panel project-switcher-panel">
        {summaries.length + unanalyzedCount > 5 && (
          <div className="project-switcher-search">
            <SearchInput label={t("review.search.projects")} placeholder={t("review.search.project.names.or.paths")} value={projectQuery} onChange={setProjectQuery} />
          </div>
        )}
        <div className="project-switcher-list">
          <div className="project-switcher-group" role="group" aria-label={t("review.analyzed.projects")}>
            {(summaries.length > 1 || unanalyzedWorkspaces.length > 0) && (
              <span className="project-switcher-heading">{t("rec.analyzed", { count: summaries.length })}</span>
            )}
            {sortedSummaries.map((item) => {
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
                    {pending > 0 ? <span className="badge is-accent">{t("rec.items", { count: pending })}</span> : <span className="badge is-ok">{t("review.done")}</span>}
                    {item.updateTime && <span>{formatRelativeTime(item.updateTime)}</span>}
                  </span>
                </button>
              );
            })}
            {sortedSummaries.length === 0 && unanalyzedWorkspaces.length === 0 && <p className="hint project-switcher-empty">{t("review.no.matching.projects")}</p>}
          </div>
          {unanalyzedWorkspaces.length > 0 && (
            <div className="project-switcher-group" role="group" aria-label={t("review.project.workspaces.not.yet.analyzed")}>
              <span className="project-switcher-heading">{t("review.project.workspaces.not.yet.analyzed")}</span>
              {unanalyzedWorkspaces.map((item) => {
                const wsRoot = projectRootOf(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="project-switcher-option"
                    onClick={() => {
                      setPromptPath(wsRoot);
                      setPromptDialogOpen(true);
                    }}
                  >
                    <span className="project-switcher-option-main">
                      <strong>{item.name}</strong>
                      <code>{compactProjectPath(wsRoot)}</code>
                    </span>
                    <span className="project-switcher-option-meta">
                      <span className="project-switcher-action">{t("review.get.recommendations")}</span>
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
            {t("review.choose.another.project")}
          </button>
        </div>
      </div>
    </Popover>
  ) : null;

  const pageHeader = (
    <div className="page-toolbar recommendation-page-header">
      <h1 className="page-heading">{t("review.project.recommendations")}</h1>
      {projectPicker}
      <div className="action-row">
        {summaries.length > 0 && (
          <button type="button" className="secondary icon-button" onClick={openNewPromptDialog}>
            <FolderPlus size={15} strokeWidth={1.7} aria-hidden="true" />
            {t("review.get.recommendations")}
          </button>
        )}
        <button
          type="button"
          className="secondary toolbar-icon-button"
          disabled={loadingList || loadingDetail}
          aria-busy={loadingList || loadingDetail}
          aria-label={loadingList || loadingDetail ? t("review.refreshing") : t("review.refresh")}
          title={loadingList || loadingDetail ? t("review.refreshing") : t("review.refresh")}
          onClick={() => {
            setRefreshCount((count) => count + 1);
            refreshAll();
          }}
        >
          <RefreshCw
            key={refreshCount}
            size={15}
            strokeWidth={1.7}
            className={`${refreshCount ? "is-rotating" : ""}${loadingList || loadingDetail ? " is-loading" : ""}`}
            aria-hidden="true"
          />
        </button>
        {detail && (
          <Menu label={t("review.more.actions")}>
            <button
              type="button"
              onClick={() => openProjectWorkspace(
                detail.projectName,
                matchedWorkspace?.path || `${normalizeProjectPath(detail.projectPath)}/.agents/skills`,
              )}
            >
              {matchedWorkspace ? t("review.go.to.project.workspace") : t("review.add.as.project.workspace")}
            </button>
            <button
              type="button"
              onClick={() => {
                setPromptPath(detail.projectPath);
                setPromptDialogOpen(true);
              }}
            >
              {t("review.analyze.project.again")}
            </button>
            {promptTemplate && <CopyButton value={formatRecommendationPrompt(promptTemplate, detail.projectPath)} label={t("review.copy.recommendation.prompt")} />}
            <hr />
            <button type="button" className="danger-text" disabled={busyAction} onClick={() => void removeRecommendation()}>
              {t("review.delete.project.recommendations")}
            </button>
          </Menu>
        )}
      </div>
    </div>
  );

  if (loadingList) {
    return (
      <main className="page-shell">
        {pageHeader}
        <p role="status" className="empty-state"><Loading>{t("review.loading.project.recommendations")}</Loading></p>
      </main>
    );
  }

  const showExisting = sectionTab === "all" || sectionTab === "existing";
  const showLocal = sectionTab === "all" || sectionTab === "local";
  const showDiscovery = sectionTab === "all" || sectionTab === "discovery";
  const showCustom = sectionTab === "all" || sectionTab === "custom";
  const tabVisibleCount = (showExisting ? visibleExistingSkills.length : 0)
    + (showLocal ? visibleLocalSkills.length : 0)
    + (showDiscovery ? visibleDiscoverySkills.length : 0)
    + (showCustom ? visibleCustomProposals.length : 0);
  const tabDismissedCount = (showExisting ? dismissedExistingCount : 0)
    + (showLocal ? dismissedLocalCount : 0)
    + (showDiscovery ? dismissedDiscoveryCount : 0)
    + (showCustom ? dismissedCustomCount : 0);
  const selectedCount = selectableUninstalledIds.filter((id) => selectedSkillIds.has(id)).length;

  const selectAllBox = (
    <input
      type="checkbox"
      aria-label={t("review.select.all.uninstalled.local.skills")}
      title={t("review.select.all.uninstalled.local.skills")}
      ref={(input) => { if (input) input.indeterminate = selectedCount > 0 && !allUninstalledSelected; }}
      checked={allUninstalledSelected}
      disabled={selectableUninstalledIds.length === 0}
      onChange={toggleSelectAllUninstalled}
    />
  );

  function dismissControl(
    kind: RecommendationKind,
    key: string,
    dismissed?: boolean,
    label?: string,
    extraMenuActions?: ReactNode,
  ) {
    if (dismissed) {
      return (
        <button type="button" className="text-button" disabled={busyAction} onClick={() => void toggleDismiss(kind, key, false, label)}>
          {t("review.restore")}
        </button>
      );
    }
    return (
      <Menu label={t("review.more.actions")}>
        {extraMenuActions}
        <button type="button" disabled={busyAction} onClick={() => void toggleDismiss(kind, key, true, label)}>
          {kind === "existing" ? t("review.dismiss.suggestion") : t("review.dismiss.recommendation")}
        </button>
      </Menu>
    );
  }

  const statusToasts = unmatchedRequestedProject && summaries.length > 0 ? (
    <div className="recommendation-toast" role="status">
      <span><code>{compactProjectPath(unmatchedRequestedProject)}</code> {t("rec.noProject")}</span>
      {promptTemplate && (
        <CopyButton value={formatRecommendationPrompt(promptTemplate, unmatchedRequestedProject)} label={t("review.copy.recommendation.prompt")} variant="secondary" withIcon />
      )}
    </div>
  ) : null;

  const analysisForm = (idPrefix: string, inDialog: boolean) => (
    <div className="form-stack">
      {projectWorkspaces.length > 0 && (
        <div className="field-stack">
          <span className="field-label">{t("review.existing.project")}</span>
          <div className="rec-chip-list">
            {projectWorkspaces.map((item) => {
              const root = projectRootOf(item);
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
        <label className="field-label" htmlFor={`${idPrefix}-path`}>{t("review.project.folder")}</label>
        <div className="recommendation-prompt-controls">
          <input
            id={`${idPrefix}-path`}
            type="text"
            autoFocus={inDialog}
            list="recommendation-project-paths"
            placeholder={canPickDirectory ? t("review.choose.a.folder.or.paste.its") : t("review.paste.the.full.path.to.the")}
            value={promptPath}
            onChange={(event) => setPromptPath(event.target.value)}
          />
          {canPickDirectory && (
            <button type="button" className="secondary icon-button" onClick={() => void pickPromptDir()}>
              <FolderPlus size={15} strokeWidth={1.7} aria-hidden="true" />
              {t("review.choose.folder")}
            </button>
          )}
        </div>
      </div>
      {promptPath.trim() && !validProject && <p className="hint">{t("review.enter.an.absolute.path.such.as")}</p>}
      <RecommendationGuide
        prompt={prompt}
        text={promptText}
        needsConnection={!!mcpSupported && !mcpRunning}
        onClose={inDialog ? () => setPromptDialogOpen(false) : undefined}
      />
    </div>
  );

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
                {t("review.go.to.project.workspace")}
              </button>
            ) : lastDismissed ? (
              <button
                type="button"
                className="text-button"
                disabled={busyAction}
                onClick={() => void undoLastDismiss()}
              >
                {t("review.undo")}
              </button>
            ) : undefined}
            dismiss={() => {
              setError("");
              setNotice("");
              setLastInstalledTarget(null);
              setLastDismissed(null);
            }}
          />
        )}
        {statusToasts}
        {selectedSkillIds.size > 0 && detail && (
          <div className="action-row selection-bar" role="group" aria-label={t("review.install.recommended.skills")}>
            <span role="status">{t("rec.selected", { count: selectedSkillIds.size })}</span>
            <button type="button" disabled={installing} onClick={openBatchInstallDialog}>{t("review.install.to.project")}</button>
            <button type="button" className="text-button" disabled={installing} onClick={() => setSelectedSkillIds(new Set())}>{t("review.clear.selection")}</button>
          </div>
        )}
      </OverlayStack>

      {listError && <LoadError title={t("review.unable.to.load.project.recommendations")} error={listError} retry={() => void loadList()} stale={!!summaries.length} />}
      {summaries.length === 0 ? !listError && (
        <section className="section-panel recommendation-empty">
          <div className="recommendation-empty-head">
            <Sparkles size={18} strokeWidth={1.7} aria-hidden="true" />
            <div>
              <h2>{t("review.choose.skills.for.your.project")}</h2>
              <p>{t("review.ask.an.ai.assistant.to.recommend")}</p>
            </div>
          </div>
          {analysisForm("rec-empty", false)}
        </section>
      ) : (
        <>
          {loadingDetail && (
            <p role="status" className="empty-state"><Loading>{t("review.loading.recommendations")}</Loading></p>
          )}

          {!loadingDetail && detailError && (
            <LoadError title={t("review.unable.to.load.recommendation.details")} error={detailError} retry={() => void loadDetail(selectedId)} />
          )}
          {!loadingDetail && detail && (
            <section aria-label={t("review.recommendation.details")}>
              <div className="recommendation-overview">
                <div className="recommendation-path">
                  <details className="disclosure"><summary>{t("review.project.location")}</summary><code>{detail.projectPath}</code></details>
                  {detail.sourceClient && <span>{t("rec.source", { name: detail.sourceClient })}</span>}
                  {detail.updateTime && <span>{t("rec.updated", { time: formatTime(detail.updateTime) })}</span>}
                  {activeExistingStats.total > 0 && (
                    <span>{t("rec.existing", { keep: activeExistingStats.keep, cleanup: activeExistingStats.cleanup })}</span>
                  )}
                  {activeLocalStats.total > 0 && <span>{t("rec.installed", { installed: activeLocalStats.installed, total: activeLocalStats.total })}</span>}
                </div>
                {detail.summary && <p className="recommendation-summary">{detail.summary}</p>}
                {(detail.projectTags ?? []).length > 0 && (
                  <div className="rec-chip-list">
                    {(detail.projectTags ?? []).map((tag) => <span className="badge" key={tag}>{tag}</span>)}
                  </div>
                )}
              </div>

              <div className="filter-bar recommendation-filter-bar">
                <Tabs
                  label={t("review.recommendation.sources")}
                  value={sectionTab}
                  onChange={setSectionTab}
                  items={[
                    { value: "all", label: t("rec.all", { count: totalVisibleCount }) },
                    { value: "existing", label: t("rec.cleanup", { count: existingActionableCount }) },
                    { value: "local", label: t("rec.library", { count: visibleLocalSkills.length }) },
                    { value: "discovery", label: t("rec.community", { count: visibleDiscoverySkills.length }) },
                    { value: "custom", label: t("rec.custom", { count: visibleCustomProposals.length }) },
                  ]}
                />
                <div className="recommendation-filter-actions">
                  {sectionTab === "existing" && keepExistingCount > 0 && (
                    <button type="button" className="text-button" onClick={() => setShowKeepExisting((v) => !v)}>
                      {showKeepExisting ? t("review.hide.recommended.to.keep") : t("rec.showKeep", { count: keepExistingCount })}
                    </button>
                  )}
                  {sectionTab === "existing" && cleanableExistingItems.length > 0 && (
                    <button type="button" className="secondary" disabled={busyAction} onClick={() => void batchRemoveExisting()}>
                      {t("rec.batchRemove", { count: cleanableExistingItems.length })}
                    </button>
                  )}
                  {dismissedCount > 0 && (
                    <button type="button" className="text-button" onClick={() => setShowDismissed((v) => !v)}>
                      {showDismissed ? t("review.hide.dismissed") : t("rec.showDismissed", { count: dismissedCount })}
                    </button>
                  )}
                </div>
              </div>

              {tabVisibleCount === 0 ? (() => {
                let emptyTitle = t("review.no.recommendations.to.review");
                let emptyBody = t("review.analyze.the.project.again.for.new");
                if (tabDismissedCount > 0) {
                  emptyTitle = t("review.all.recommendations.dismissed");
                  emptyBody = t("review.restore.dismissed.recommendations.or.analyze.the");
                } else if (sectionTab === "existing") {
                  if (keepExistingCount > 0) {
                    emptyTitle = t("review.no.existing.skills.need.cleanup");
                    emptyBody = t("rec.keepCount", { count: keepExistingCount });
                  } else {
                    emptyTitle = t("review.no.assessment.of.existing.skills");
                    emptyBody = t("review.analyze.the.project.again.to.assess");
                  }
                } else if (sectionTab === "custom") {
                  emptyTitle = t("review.no.project.specific.skill.suggestions");
                  emptyBody = t("review.tell.your.assistant.about.repeated.tasks");
                } else if (sectionTab === "local") {
                  emptyTitle = t("review.no.matching.library.recommendations");
                  emptyBody = t("review.check.community.recommendations.or.analyze.the");
                } else if (sectionTab === "discovery") {
                  emptyTitle = t("review.no.community.recommendations");
                  emptyBody = t("review.search.discover.for.skills.by.task");
                }
                return (
                  <PageState title={emptyTitle} description={emptyBody}>
                    {sectionTab === "existing" && !showKeepExisting && keepExistingCount > 0 && (
                      <button type="button" className="text-button" onClick={() => setShowKeepExisting(true)}>
                        {t("rec.viewKeep", { count: keepExistingCount })}
                      </button>
                    )}
                    {!showDismissed && tabDismissedCount > 0 && (
                      <button type="button" className="text-button" onClick={() => setShowDismissed(true)}>
                        {t("rec.viewDismissed", { count: tabDismissedCount })}
                      </button>
                    )}
                  </PageState>
                );
              })() : (
                <>
                {selectableUninstalledIds.length > 0 && (
                  <label className="workspace-mobile-select-all recommendation-mobile-select-all">{selectAllBox} {t("review.select.all.uninstalled")}</label>
                )}
                <table className="data-table recommendation-table" aria-label={t("review.recommendations")}>
                  <thead>
                    <tr>
                      <th scope="col">{selectAllBox}</th>
                      <th scope="col">{t("review.skill.reason")}</th>
                      <th scope="col">{t("review.type")}</th>
                      <th scope="col">{t("review.actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {showExisting && visibleExistingSkills.map((item) => {
                      const key = existingSkillKey(item.directory, item.name);
                      const scanned = findScannedExisting(item);
                      const checked = currentScan.directories.has(existingSkillKey(item.directory).toLowerCase());
                      const replacementSkill = item.replacementSkillId
                        ? librarySkillsById.get(item.replacementSkillId)
                        : undefined;
                      const replacementInstalled = Boolean(
                        replacementSkill?.name && installedSkillNames.has(replacementSkill.name.trim().toLowerCase()),
                      );
                      const canReplaceInstall = Boolean(
                        !item.dismissed
                        && item.verdict === "replace"
                        && scanned
                        && replacementSkill?.defaultVersion?.id
                        && !replacementInstalled,
                      );
                      const canRemove = Boolean(!item.dismissed && item.verdict !== "keep" && scanned);
                      const verdictClass = item.verdict === "remove"
                        ? " is-danger"
                        : item.verdict === "replace"
                          ? " is-accent"
                          : " is-ok";
                      const replacementLabel = replacementSkill?.name || item.replacementName;
                      const summaryText = [
                        item.reason,
                        item.verdict === "replace" && replacementLabel ? t("rec.replaceWith", { name: replacementLabel }) : "",
                      ].filter(Boolean).join(" → ");
                      return (
                        <tr key={`existing:${key}`} className={`data-entry${item.dismissed ? " is-dismissed" : ""}`}>
                          <td className="recommendation-existing-check">
                            <span aria-hidden="true">—</span>
                          </td>
                          <td>
                            <strong className="entry-title">{item.name}</strong>
                            <code className="recommendation-existing-dir">{item.directory}</code>
                            {scanReadyForCurrent && !scanned && (
                              <span className={checked ? "badge is-ok recommendation-state" : "badge recommendation-state"}>
                                {checked ? t("review.removed") : t("review.could.not.verify")}
                              </span>
                            )}
                            {summaryText && <span className="entry-summary" title={summaryText}>{summaryText}</span>}
                          </td>
                          <td>
                            <span className={`badge${verdictClass}`}>{verdictLabel(item.verdict)}</span>
                          </td>
                          <td className="row-actions-cell">
                            <div className="row-controls">
                              {canReplaceInstall && replacementSkill ? (
                                <>
                                  <button
                                    type="button"
                                    className="text-button"
                                    disabled={busyAction}
                                    onClick={() => void replaceExistingItem(item, replacementSkill)}
                                  >
                                    {t("review.remove.and.replace")}
                                  </button>
                                  {dismissControl(
                                    "existing",
                                    key,
                                    item.dismissed,
                                    item.name,
                                    <button type="button" className="danger-text" disabled={busyAction} onClick={() => void removeExistingItem(item)}>
                                      {t("review.remove.from.project.only")}
                                    </button>,
                                  )}
                                </>
                              ) : canRemove ? (
                                <>
                                  <button
                                    type="button"
                                    className="text-button danger-text"
                                    disabled={busyAction}
                                    onClick={() => void removeExistingItem(item)}
                                  >
                                    {t("review.remove.from.project")}
                                  </button>
                                  {dismissControl("existing", key, item.dismissed, item.name)}
                                </>
                              ) : (
                                <>
                                  <span />
                                  {dismissControl("existing", key, item.dismissed, item.name)}
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {showLocal && visibleLocalSkills.map((item) => {
                      const skillName = item.skill?.name || item.skillId;
                      const isInstalled = Boolean(item.skill?.name && installedSkillNames.has(item.skill.name.trim().toLowerCase()));
                      const versionId = item.skill?.defaultVersion?.id;
                      const canInstall = !item.dismissed && !item.missing && !isInstalled && Boolean(versionId);
                      const disabledReason = item.missing
                        ? t("review.this.skill.was.removed.from.the")
                        : item.dismissed
                          ? t("review.dismissed")
                          : isInstalled
                            ? t("review.this.skill.is.already.installed.in")
                            : !versionId
                              ? t("review.this.skill.has.no.installable.default")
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
                              aria-label={t("workspace.selectSkill", { name: skillName })}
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
                            {item.missing && <span className="badge recommendation-state">{t("review.removed.from.library")}</span>}
                            {isInstalled && <span className="badge is-ok recommendation-state">{t("review.installed.in.project")}</span>}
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
                                  {t("review.install")}
                                </button>
                              ) : <span />}
                              {dismissControl("local", item.skillId, item.dismissed, skillName)}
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
                          <td />
                          <td>
                            {matched?.kind === "skill" ? (
                              <Link className="entry-title" to={`/skills/${matched.skillId}`}>{item.name}</Link>
                            ) : (
                              <strong className="entry-title">{item.name}</strong>
                            )}
                            {isProjectInstalled ? (
                              <span className="badge is-ok recommendation-state">{t("review.installed.in.project")}</span>
                            ) : matchedSkill ? (
                              <span className="badge is-ok recommendation-state">{t("review.saved")}</span>
                            ) : null}
                            {item.reason && <span className="entry-summary" title={item.reason}>{item.reason}</span>}
                          </td>
                          <td><span className="badge" title={`${item.provider || "skills.sh"} · ${item.source}`}>{t("review.community")}</span></td>
                          <td className="row-actions-cell">
                            <div className="row-controls">
                              {canInstallMatched && matchedSkill && matchedVersionId ? (
                                <button
                                  type="button"
                                  className="text-button"
                                  disabled={installing}
                                  onClick={() => openInstallDialogFor([{ skillId: matchedSkill.id, versionId: matchedVersionId, name: matchedSkill.name }])}
                                >
                                  {t("review.install")}
                                </button>
                              ) : !matchedSkill && !isProjectInstalled && canIntake && !item.dismissed ? (
                                <button
                                  type="button"
                                  className="text-button"
                                  onClick={() => setIntakeSource({ url: `https://github.com/${item.source}`, skillId: item.externalId.split("/").pop() || item.name })}
                                >
                                  {t("review.preview")}
                                </button>
                              ) : !matchedSkill && !isProjectInstalled && !canIntake && !item.dismissed ? (
                                <Link className="text-button" to={`/discover?q=${encodeURIComponent(item.name)}`}>{t("review.search.discover")}</Link>
                              ) : <span />}
                              {dismissControl("discovery", item.externalId, item.dismissed, item.name)}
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
                          <td />
                          <td>
                            <strong className="entry-title">{proposal.suggestedName}</strong>
                            {isCreated && <span className="badge is-ok recommendation-state">{t("review.already.in.project")}</span>}
                            {(proposal.purpose || proposal.reason) && (
                              <span className="entry-summary" title={proposal.purpose || proposal.reason}>
                                {[proposal.purpose, proposal.reason].filter(Boolean).map((text) => text!.replace(/[。.]?\s*$/, "。")).join("")}
                              </span>
                            )}
                            {rules.length > 0 && (
                              <details className="recommendation-rules">
                                <summary>{t("rec.rules", { count: rules.length })}</summary>
                                <ul>
                                  {rules.map((rule) => <li key={rule}>{rule}</li>)}
                                </ul>
                              </details>
                            )}
                          </td>
                          <td><span className="badge is-accent">{t("review.project.specific")}</span></td>
                          <td className="row-actions-cell">
                            <div className="row-controls">
                              {!proposal.dismissed && !isCreated ? (
                                <CopyButton value={buildCustomSkillPrompt(detail.projectPath, proposal, activeSkillsSubdir)} label={t("review.copy.creation.prompt")} />
                              ) : <span />}
                              {dismissControl("custom", key, proposal.dismissed, proposal.suggestedName)}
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
          <option key={item.id} value={projectRootOf(item)}>{item.name}</option>
        ))}
      </datalist>

      {promptDialogOpen && (
        <Dialog title={t("rec.get")} compact onClose={() => setPromptDialogOpen(false)}>
          {analysisForm("rec-dialog", true)}
        </Dialog>
      )}

      {installItems && detail && (
        <Dialog
          title={installItems.length === 1 ? t("rec.installOne", { name: installItems[0].name }) : t("review.install.recommended.skills.to.project")}
          compact
          disableClose={installing}
          onClose={() => setInstallItems(null)}
        >
          <form className="form-stack" onSubmit={(event) => void runInstall(event)}>
            <p>{t("rec.installCount", { count: installItems.length, name: detail.projectName })}</p>
            <details className="disclosure">
              <summary>{t("rec.location", { location: normalizeProjectPath(installDirectory) === defaultInstallDirectory ? t("review.default.project.location") : compactProjectPath(installDirectory) || t("review.select.a.location") })}</summary>
              <div className="field-group">
                <label className="field-label" htmlFor="rec-install-dir">{t("review.skills.folder")}</label>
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
                      {t("review.select")}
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
                        aria-pressed={active}
                        onClick={() => setInstallDirectory(candidate)}
                      >
                        {subdir}
                      </button>
                    );
                  })}
                </div>
              </div>
            </details>
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={installing} onClick={() => setInstallItems(null)}>{t("review.cancel")}</button>
              <button type="submit" disabled={installing || !installDirectory.trim()}>
                {installing ? <Loading>{t("review.installing")}</Loading> : t("review.confirm.installation")}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {intakeSource && (
        <Dialog title={t("review.preview.community.skill")} compact disableClose={intakeBusy} onClose={() => { setIntakeSource(null); setIntakeBusy(false); }}>
          <GitHubIntake
            categories={facets.categories ?? []}
            existingTags={facets.tags ?? []}
            initialLink={intakeSource.url}
            initialSkillId={intakeSource.skillId}
            onBusyChange={setIntakeBusy}
            installLabel={t("review.install.to.project")}
            onInstall={async (skillId) => {
              refreshLibrary();
              const { skill } = await getSkill<{ skill: Skill }>({ skillId });
              if (!skill.defaultVersion?.available || !skill.defaultVersion.id) throw new Error(t("review.skill.saved.but.its.version.files"));
              setIntakeSource(null);
              setIntakeBusy(false);
              openInstallDialogFor([{ skillId, name: skill.name, versionId: skill.defaultVersion.id }]);
            }}
            onComplete={(result) => {
              refreshLibrary();
              setLastInstalledTarget(null);
              if (!result.failures?.length) {
                setIntakeSource(null);
                setIntakeBusy(false);
                setNotice(t("rec.saveSuccess", { added: result.addedCount ?? 0, existing: result.existingCount ?? 0 }));
              } else {
                setNotice(t("rec.savePartial", { added: result.addedCount ?? 0, existing: result.existingCount ?? 0, failed: result.failures.length }));
              }
            }}
          />
        </Dialog>
      )}

      {confirmDialog}
    </main>
  );
}
