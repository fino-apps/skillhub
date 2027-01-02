import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, RefreshCw } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useOutletContext, useSearchParams } from "react-router-dom";
import { deleteSkillUsageWorkspace, setSkillUsageExclusion, getSkill, getVersionContent, getVersionFile, getWorkspaceSkill, getSkillUsageSettings, getSkillUsageStats, scanSkillUsage, setSkillUsageSettings } from "@/generated/api-client";
import { t as translateGlobal } from "@/i18n";
import { useI18n } from "@/i18n/context";
import { normalizeSettings, UsageClients, type UsageSettingsData } from "./usage-settings";
import { isUsageRebuildRequiredError, message, type Skill } from "./library-api";
import { estimateSkillTokens, tokenEstimateHint, tokenEstimateTotal, useTokenCount, type Counter, type TokenEstimate } from "./use-token-count";
import { Loading } from "./loading";
import { projectRootOf } from "./recommendation-prompt";
import type { WorkspaceContext } from "./workspace-state";
import WorkspaceImport from "./workspace-import";
import { PageState, LoadError, Menu, OperationFeedback, OverlayStack, Popover, SearchInput, SegmentedControl, useConfirm, useSkillOperation } from "./skill-ui";

type UsageBreakdownItem = {
  key: string;
  label: string;
  calls: number;
  percentage: number;
};

type UsageDaySegment = {
  key: string;
  label: string;
  calls: number;
};

type UsageDailyBucket = {
  dayKey: string;
  label: string;
  totalCalls: number;
  segments: UsageDaySegment[];
};

type UsageSkillRankItem = {
  skillId: string;
  skillName: string;
  skillFilePath?: string;
  calls: number;
  percentage: number;
  lastUsedAt: number;
  byClient?: UsageBreakdownItem[];
  byProject?: UsageBreakdownItem[];
  byModel?: UsageBreakdownItem[];
};

type UsageWorkspaceOption = {
  workspacePath: string;
  workspaceScope: string;
  label: string;
  calls: number;
};

type UsageStatsResponse = {
  enabled: boolean;
  lastScannedAt: number;
  lastScanError?: string;
  rangeStart: string;
  rangeEnd: string;
  totalCalls: number;
  groupBy: string;
  seriesLegend?: UsageBreakdownItem[];
  daily?: UsageDailyBucket[];
  hourly?: UsageDailyBucket[];
  ranking?: UsageSkillRankItem[];
  workspaces?: UsageWorkspaceOption[];
};

const AUTO_SCAN_INTERVAL_SECONDS = 5 * 60;

function shouldAutoScanUsage(
  stats: UsageStatsResponse,
  settings: UsageSettingsData,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  if (!stats.enabled || settings.clients.length === 0) return false;
  if (isUsageRebuildRequiredError(stats.lastScanError)) return false;
  if (!stats.lastScannedAt) return true;
  return nowSeconds - stats.lastScannedAt >= AUTO_SCAN_INTERVAL_SECONDS;
}

const chartPalette = [
  "var(--stats-series-1)",
  "var(--stats-series-2)",
  "var(--stats-series-3)",
  "var(--stats-series-4)",
  "var(--stats-series-5)",
  "var(--muted)",
];

function StatsSelect({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: { value: string; label: string; detail?: string; group?: string; path?: string }[];
  onChange: (value: string) => void;
}) {
  const selected = options.find((option) => option.value === value);
  return (
    <Popover
      className="stats-select"
      label={translateGlobal("stats.select.aria", { label, value: selected?.label ?? value })}
      summary={<><span title={selected?.label ?? value}>{selected?.label ?? value}</span><ChevronDown size={15} strokeWidth={1.7} aria-hidden="true" /></>}
      closeOnSelect
    >
      <div className="menu-items stats-select-options" role="group" aria-label={label}>
        {options.map((option, index) => (
          <Fragment key={option.value}>
            {option.group && option.group !== options[index - 1]?.group && <div className="stats-select-group">{option.group}</div>}
            <button type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
              <span className="stats-select-text">
                <span className="stats-select-label" title={option.label}>{option.label}</span>
                {option.path && <span className="stats-select-path" title={option.path}>{option.path}</span>}
              </span>
              {option.detail && <span className="stats-select-detail">{option.detail}</span>}
            </button>
          </Fragment>
        ))}
      </div>
    </Popover>
  );
}

function WorkspaceSelect({ value, options, onChange }: {
  value: string;
  options: { value: string; label: string; detail?: string; group?: string; path?: string }[];
  onChange: (value: string) => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const selected = options.find((option) => option.value === value);
  const search = query.trim().toLowerCase();
  const filtered = options.filter((option) => `${option.label} ${option.path ?? ""}`.toLowerCase().includes(search));

  return (
    <Popover
      className="filter-popover workspace-switcher"
      label={t("stats.select.scopeAria", { label: selected?.label ?? value })}
      summary={(
        <>
          <span className="workspace-switcher-name" title={selected?.label ?? value}>{selected?.label ?? value}</span>
          {selected?.detail && <span className="workspace-switcher-count">{selected.detail}</span>}
          {options.length > 1 && <span className="workspace-switcher-total">{t("stats.select.totalWorkspaces", { count: options.length - 1 })}</span>}
        </>
      )}
      closeOnSelect
      onOpenChange={(open) => { if (!open) setQuery(""); }}
    >
      <div className="popover-panel workspace-switcher-panel">
        <div className="workspace-switcher-search">
          <SearchInput label={t("stats.select.searchLabel")} placeholder={t("stats.select.searchPlaceholder")} value={query} onChange={setQuery} />
        </div>
        <div className="workspace-switcher-list" role="group" aria-label={t("stats.select.scopeLabel")}>
          {filtered.map((option, index) => (
            <Fragment key={option.value}>
              {option.group && option.group !== filtered[index - 1]?.group && <div className="workspace-switcher-heading">{option.group}</div>}
              <button type="button" className="workspace-switcher-option" aria-current={option.value === value || undefined} onClick={() => onChange(option.value)}>
                <span className="workspace-switcher-option-main">
                  <strong title={option.label}>{option.label}</strong>
                  {option.path && <code title={option.path}>{option.path}</code>}
                </span>
                {option.detail && <span className="workspace-switcher-detail">{option.detail}</span>}
              </button>
            </Fragment>
          ))}
          {filtered.length === 0 && <p className="hint workspace-switcher-empty">{t("stats.select.empty")}</p>}
        </div>
      </div>
    </Popover>
  );
}

function formatPercent(value: number) {
  if (!value) return "0%";
  if (value < 0.1) return "<0.1%";
  return `${value.toFixed(1)}%`;
}

function formatComparison(current: number, previous: number) {
  if (previous === 0) return translateGlobal("stats.compare.noPrev");
  const change = (current - previous) / previous * 100;
  return translateGlobal("stats.compare.delta", { delta: `${change > 0 ? "+" : ""}${change.toFixed(1)}%` });
}

function aggregateBreakdown(ranking: UsageSkillRankItem[], field: "byClient" | "byProject", total: number) {
  const groups = new Map<string, UsageBreakdownItem>();
  for (const skill of ranking) {
    for (const item of skill[field] ?? []) {
      const existing = groups.get(item.key);
      if (existing) existing.calls += item.calls;
      else groups.set(item.key, { ...item });
    }
  }
  return [...groups.values()]
    .map((item) => ({ ...item, percentage: total ? item.calls / total * 100 : 0 }))
    .sort((a, b) => b.calls - a.calls || a.label.localeCompare(b.label));
}

function formatRelativeTime(unix: number) {
  if (!unix) return "—";
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unix);
  if (diff < 60) return translateGlobal("stats.time.justNow");
  if (diff < 3600) return translateGlobal("stats.time.minutesAgo", { count: Math.floor(diff / 60) });
  if (diff < 86400) return translateGlobal("stats.time.hoursAgo", { count: Math.floor(diff / 3600) });
  const days = Math.floor(diff / 86400);
  if (days < 30) return translateGlobal("stats.time.daysAgo", { count: days });
  return new Date(unix * 1000).toLocaleDateString(document.documentElement.lang || "en-US");
}

function formatCallsLabel(count: number, formatted = String(count)) {
  return translateGlobal(count === 1 ? "stats.callsCountOne" : "stats.callsCount", { count: formatted });
}

function formatDayDisplay(dayKey: string) {
  const parts = dayKey.split("-");
  if (parts.length !== 3) return dayKey;
  const date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(date.getTime())) return dayKey;
  const lang = typeof document !== "undefined" ? document.documentElement.lang || "en-US" : "en-US";
  if (lang.toLowerCase().startsWith("en")) {
    return date.toLocaleDateString(lang, { year: "numeric", month: "short", day: "numeric" });
  }
  return `${parts[0]}/${Number(parts[1])}/${Number(parts[2])}`;
}

function skillDirFromFilePath(filePath?: string) {
  const trimmed = filePath?.trim() ?? "";
  if (!trimmed) return "";
  const dir = trimmed.replace(/[/\\]SKILL\.md$/i, "");
  return dir.startsWith("/") || /^[A-Za-z]:[/\\]/.test(dir) ? dir : "";
}

type SkillTokenContent = { description?: string; text?: string; binary?: boolean; tooLarge?: boolean };

function SkillTokenEstimate({ skillId, filePath, count }: {
  skillId: string;
  filePath?: string;
  count: Counter | null | undefined;
}) {
  const [estimate, setEstimate] = useState<TokenEstimate | null>();

  useEffect(() => {
    if (!count) return;
    const counter = count;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setEstimate(undefined);
    async function load() {
      let details: SkillTokenContent;
      let file: SkillTokenContent;
      if (skillId) {
        const { skill } = await getSkill<{ skill: Skill }>({ skillId }, options);
        const versionId = skill.defaultVersion?.id;
        if (!versionId || !skill.defaultVersion?.available) { if (!controller.signal.aborted) setEstimate(null); return; }
        [details, file] = await Promise.all([
          getVersionContent<SkillTokenContent>({ skillId, versionId }, options),
          getVersionFile<SkillTokenContent>({ skillId, versionId, path: "SKILL.md" }, options),
        ]);
        details.description ??= skill.description;
      } else {
        const directory = skillDirFromFilePath(filePath);
        if (!directory) { if (!controller.signal.aborted) setEstimate(null); return; }
        [details, file] = await Promise.all([
          getWorkspaceSkill<SkillTokenContent>({ directory }, options),
          getWorkspaceSkill<SkillTokenContent>({ directory, filePath: "SKILL.md" }, options),
        ]);
      }
      if (!controller.signal.aborted) {
        setEstimate(file.binary || file.tooLarge ? null : estimateSkillTokens(counter, details.description ?? "", file.text ?? ""));
      }
    }
    void load().catch(() => { if (!controller.signal.aborted) setEstimate(null); });
    return () => controller.abort();
  }, [skillId, filePath, count]);

  if (!estimate) return <span title={count === null || estimate === null ? translateGlobal("ws.contentUnavailable") : translateGlobal("ws.loadingContent")}>{count === null || estimate === null ? "—" : "…"}</span>;
  const lang = typeof document !== "undefined" ? document.documentElement.lang || "en-US" : "en-US";
  return <span title={tokenEstimateHint(estimate)}>{tokenEstimateTotal(estimate).toLocaleString(lang)}</span>;
}

function calcChartScale(maxValue: number) {
  if (maxValue <= 0) return { ceiling: 3, ticks: [3, 2, 1, 0] };
  const rawStep = maxValue / 3;
  const magnitude = 10 ** Math.floor(Math.log10(rawStep));
  const normalized = rawStep / magnitude;
  const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 2.5 ? 2.5 : normalized <= 5 ? 5 : normalized <= 8 ? 8 : 10;
  const step = Math.max(1, Math.ceil(factor * magnitude));
  const ceiling = step * 3;
  return { ceiling, ticks: [ceiling, step * 2, step, 0] };
}

export default function StatsPage() {
  const { locale, t } = useI18n();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { state: workspaceState } = useOutletContext<WorkspaceContext>();
  const countTokens = useTokenCount(true);
  const workspacePath = searchParams.get("workspacePath") || "";
  const workspaceScope = searchParams.get("workspaceScope") || "";
  const workspaceLabel = searchParams.get("workspaceLabel") || "";

  const [days, setDays] = useState<"7" | "30">("7");
  const [offset, setOffset] = useState(0);
  const [groupBy, setGroupBy] = useState<"client" | "project" | "skill" | "model">("client");
  const [statsResult, setStatsResult] = useState<{ key: string; data: UsageStatsResponse } | null>(null);
  const [previousResult, setPreviousResult] = useState<{ key: string; data: UsageStatsResponse | null } | null>(null);
  const [settings, setSettings] = useState<UsageSettingsData>();
  const [clients, setClients] = useState<string[]>([]);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [importDir, setImportDir] = useState("");
  const [showAllRows, setShowAllRows] = useState(false);
  const [showAllDistributions, setShowAllDistributions] = useState(false);
  const [rankQuery, setRankQuery] = useState("");
  const [loadError, setLoadError] = useState("");
  const [selectedDayKey, setSelectedDayKey] = useState("");
  const [hoveredDayKey, setHoveredDayKey] = useState("");
  const [hourlyDayKey, setHourlyDayKey] = useState("");
  const [selectedHourKey, setSelectedHourKey] = useState("");
  const [hoveredHourKey, setHoveredHourKey] = useState("");
  const [hourlyResult, setHourlyResult] = useState<{ key: string; data: UsageStatsResponse } | null>(null);
  const [hourlyLoading, setHourlyLoading] = useState(false);
  const [hoveredSeriesKey, setHoveredSeriesKey] = useState("");
  const [refreshCount, setRefreshCount] = useState(0);
  const [autoScanning, setAutoScanning] = useState(false);
  const autoScanCheckedRef = useRef(false);
  const autoScanAbortRef = useRef<AbortController | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const operation = useSkillOperation();
  const { confirm, dialog: confirmDialog } = useConfirm();

  const refreshing = Boolean(operation.busy);
  const scanning = operation.busy === "刷新调用统计" || autoScanning;

  const isWorkspaceScoped = Boolean(workspacePath);
  const effectiveGroupBy = isWorkspaceScoped && groupBy === "project" ? "client" : groupBy;

  const queryKey = JSON.stringify([days, offset, effectiveGroupBy, workspacePath, workspaceScope]);
  const stats = statsResult?.key === queryKey ? statsResult.data : null;
  const previous = previousResult?.key === queryKey ? previousResult.data : null;
  const isHourlyView = Boolean(hourlyDayKey);
  const activeDayKey = hourlyDayKey || selectedDayKey;
  const isDayScoped = Boolean(activeDayKey);
  const hourlyQueryKey = JSON.stringify([activeDayKey, effectiveGroupBy, workspacePath, workspaceScope]);
  const hourlyStats = isDayScoped && hourlyResult?.key === hourlyQueryKey ? hourlyResult.data : null;

  function reloadStats() {
    setLoadAttempt((value) => value + 1);
  }

  useEffect(() => {
    window.addEventListener("skillhub-usage-changed", reloadStats);
    return () => window.removeEventListener("skillhub-usage-changed", reloadStats);
  }, []);

  useEffect(() => () => {
    autoScanAbortRef.current?.abort();
    autoScanAbortRef.current = null;
  }, []);

  useEffect(() => {
    if (autoScanCheckedRef.current || !stats || !settings || loading || operation.busy) return;
    autoScanCheckedRef.current = true;
    if (!shouldAutoScanUsage(stats, settings)) return;

    const controller = new AbortController();
    autoScanAbortRef.current = controller;
    setAutoScanning(true);
    void scanSkillUsage<{ newEvents?: number; settings?: { lastScannedAt?: number; lastScanError?: string } }>(
      { force: false },
      { signal: controller.signal },
    )
      .then((res) => {
        if (controller.signal.aborted) return;
        if ((res.newEvents ?? 0) > 0) {
          reloadStats();
          return;
        }
        const scannedAt = res.settings?.lastScannedAt ?? Math.floor(Date.now() / 1000);
        const scanError = res.settings?.lastScanError ?? "";
        setStatsResult((prev) => (prev ? { ...prev, data: { ...prev.data, lastScannedAt: scannedAt, lastScanError: scanError } } : prev));
        setSettings((prev) => (prev ? { ...prev, lastScannedAt: scannedAt, lastScanError: scanError } : prev));
      })
      .catch(() => {
        if (!controller.signal.aborted) reloadStats();
      })
      .finally(() => {
        if (autoScanAbortRef.current === controller) autoScanAbortRef.current = null;
        if (!controller.signal.aborted) setAutoScanning(false);
      });
  }, [stats, settings, loading, operation.busy]);

  useEffect(() => {
    const controller = new AbortController();
    void getSkillUsageSettings<Partial<UsageSettingsData>>({}, { signal: controller.signal }).then(
      (result) => {
        if (controller.signal.aborted) return;
        const normalized = normalizeSettings(result);
        setSettings(normalized);
        setClients(normalized.clients);
      },
      () => { if (!controller.signal.aborted) setSettings(undefined); },
    );
    return () => controller.abort();
  }, [loadAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void getSkillUsageStats<UsageStatsResponse>({
      days: Number(days),
      offset,
      groupBy: effectiveGroupBy,
      workspacePath,
      workspaceScope,
    }, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) {
          setStatsResult({ key: queryKey, data });
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadError(message(err));
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [days, offset, effectiveGroupBy, workspacePath, workspaceScope, queryKey, loadAttempt]);

  useEffect(() => {
    if (!activeDayKey) {
      setHourlyLoading(false);
      return;
    }
    const controller = new AbortController();
    setHourlyLoading(true);
    setLoadError("");
    void getSkillUsageStats<UsageStatsResponse>({
      dayKey: activeDayKey,
      groupBy: effectiveGroupBy,
      workspacePath,
      workspaceScope,
    }, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) {
          setHourlyResult({ key: hourlyQueryKey, data });
          setHourlyLoading(false);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setLoadError(message(err));
          setHourlyLoading(false);
        }
      });
    return () => controller.abort();
  }, [activeDayKey, effectiveGroupBy, workspacePath, workspaceScope, hourlyQueryKey, loadAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    void getSkillUsageStats<UsageStatsResponse>({
      days: Number(days),
      offset: offset + 1,
      groupBy: effectiveGroupBy,
      workspacePath,
      workspaceScope,
    }, { signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setPreviousResult({ key: queryKey, data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setPreviousResult({ key: queryKey, data: null });
      });
    return () => controller.abort();
  }, [days, offset, effectiveGroupBy, workspacePath, workspaceScope, queryKey, loadAttempt]);

  async function handleRefresh() {
    autoScanCheckedRef.current = true;
    setLoadError("");
    await operation.run("刷新调用统计", async () => {
      try {
        await scanSkillUsage({ force: false });
      } finally {
        reloadStats();
      }
    });
  }

  async function handleEnableAndScan() {
    autoScanCheckedRef.current = true;
    setLoadError("");
    if (!settings || !clients.length) return;
    await operation.run("开启并扫描", async () => {
      await setSkillUsageSettings({ enabled: true, clients, lookbackDays: settings.lookbackDays });
      try {
        const scanRes = await scanSkillUsage<{ newEvents?: number }>({ force: false });
        operation.setNotice(`已开启统计，新增 ${scanRes.newEvents ?? 0} 条调用记录。`);
      } finally {
        reloadStats();
      }
    });
  }

  async function handleDeleteWorkspace() {
    const workspace = statsResult?.data.workspaces?.find((item) => item.workspacePath === workspacePath && item.workspaceScope === workspaceScope);
    if (!workspace) return;
    const confirmed = await confirm({
      title: t("stats.clearWorkspace.title"),
      message: t("stats.clearWorkspace.message", { path: workspace.workspacePath, count: workspace.calls }),
      confirmLabel: t("stats.clearWorkspace.title"),
      danger: true,
    });
    if (!confirmed) return;
    await operation.run(t("stats.clearWorkspace.title"), async () => {
      const result = await deleteSkillUsageWorkspace<{ deletedCount?: number }>({ workspacePath: workspace.workspacePath, workspaceScope: workspace.workspaceScope });
      handleScopeChange("");
      reloadStats();
      window.dispatchEvent(new Event("skillhub-usage-changed"));
      operation.setNotice(t("stats.clearWorkspace.done", { count: result.deletedCount ?? 0 }));
    });
  }

  async function handleExcludeWorkspace() {
    const confirmed = await confirm({
      title: t("stats.excludeWorkspace.title"),
      message: t("stats.excludeWorkspace.message", { path: workspacePath }),
      confirmLabel: t("stats.excludeWorkspace.confirm"),
      danger: true,
    });
    if (!confirmed) return;
    await operation.run(t("stats.excludeWorkspace.title"), async () => {
      await setSkillUsageExclusion({ workspacePath, workspaceScope, excluded: true });
      handleScopeChange("");
      reloadStats();
      window.dispatchEvent(new Event("skillhub-usage-changed"));
      operation.setNotice(t("stats.excludeWorkspace.done"));
    });
  }

  function handleScopeChange(value: string) {
    const next = new URLSearchParams(searchParams);
    if (!value) {
      next.delete("workspacePath");
      next.delete("workspaceScope");
      next.delete("workspaceLabel");
    } else {
      const [scope, ...rest] = value.split(":");
      const path = rest.join(":");
      const matched = statsResult?.data.workspaces?.find((w) => w.workspaceScope === scope && w.workspacePath === path);
      next.set("workspaceScope", scope);
      next.set("workspacePath", path);
      if (matched?.label) next.set("workspaceLabel", matched.label);
      else next.delete("workspaceLabel");
    }
    setOffset(0);
    setSelectedDayKey("");
    setHoveredDayKey("");
    setHourlyDayKey("");
    setSelectedHourKey("");
    setHoveredHourKey("");
    setExpanded({});
    setSearchParams(next, { replace: true });
  }

  function changePeriod(nextDays: "7" | "30", nextOffset: number) {
    setDays(nextDays);
    setOffset(nextOffset);
    setSelectedDayKey("");
    setHoveredDayKey("");
    setHourlyDayKey("");
    setSelectedHourKey("");
    setHoveredHourKey("");
    setExpanded({});
  }

  function toggleRank(rowKey: string) {
    setExpanded((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  }

  const legend = isHourlyView ? hourlyStats?.seriesLegend ?? [] : stats?.seriesLegend ?? [];
  const daily = stats?.daily ?? [];
  const hourly = hourlyStats?.hourly ?? [];
  const rangeRanking = stats?.ranking ?? [];
  const committedDay = daily.find((day) => day.dayKey === selectedDayKey);
  const ranking = isDayScoped ? (hourlyStats ? hourlyStats.ranking ?? [] : rangeRanking) : rangeRanking;
  const hoveredDay = !isHourlyView ? daily.find((day) => day.dayKey === hoveredDayKey) : undefined;
  const selectedDay = committedDay;
  const committedHour = isHourlyView ? hourly.find((hour) => hour.dayKey === selectedHourKey) : undefined;
  const hoveredHour = isHourlyView ? hourly.find((hour) => hour.dayKey === hoveredHourKey) : undefined;
  const activeTotalCalls = isDayScoped
    ? (hourlyStats ? hourlyStats.totalCalls ?? 0 : (committedDay ? committedDay.totalCalls ?? 0 : stats?.totalCalls ?? 0))
    : stats?.totalCalls ?? 0;
  const selectedTotal = isHourlyView
    ? (committedHour ? committedHour.totalCalls ?? 0 : activeTotalCalls)
    : (selectedDay ? selectedDay.totalCalls ?? 0 : stats?.totalCalls ?? 0);
  const selectedSegments = new Map(
    (isHourlyView
      ? (committedHour ? committedHour.segments ?? [] : legend)
      : (selectedDay ? selectedDay.segments ?? [] : legend)
    ).map((segment) => [segment.key, segment.calls ?? 0]),
  );
  const activeSeriesKey = hoveredSeriesKey && legend.some((item) => item.key === hoveredSeriesKey) ? hoveredSeriesKey : "";

  const colorMap = useMemo(() => {
    const map = new Map<string, string>();
    let colorIdx = 0;
    legend.forEach((item) => {
      if (item.key === "__other__" || item.key === "__unknown__") {
        map.set(item.key, "var(--muted)");
      } else {
        map.set(item.key, chartPalette[colorIdx % (chartPalette.length - 1)]);
        colorIdx++;
      }
    });
    return map;
  }, [legend]);

  const maxDailyCalls = useMemo(() => {
    let max = 0;
    for (const day of daily) {
      const calls = day.totalCalls ?? 0;
      if (calls > max) max = calls;
    }
    return max;
  }, [daily]);

  const maxHourlyCalls = useMemo(() => {
    let max = 0;
    for (const hour of hourly) {
      const calls = hour.totalCalls ?? 0;
      if (calls > max) max = calls;
    }
    return max;
  }, [hourly]);

  const chartScale = useMemo(
    () => calcChartScale(isHourlyView ? maxHourlyCalls : maxDailyCalls),
    [isHourlyView, maxHourlyCalls, maxDailyCalls],
  );

  const filteredRanking = useMemo(() => {
    const q = rankQuery.trim().toLowerCase();
    if (!q) return ranking;
    return ranking.filter((item) => item.skillName.toLowerCase().includes(q));
  }, [ranking, rankQuery]);

  const visibleRanking = rankQuery.trim() || showAllRows ? filteredRanking : filteredRanking.slice(0, 10);
  const totalCallsCount = Number(stats?.totalCalls ?? 0);
  const activeTotalCallsCount = Number(activeTotalCalls);
  const clientBreakdown = useMemo(() => aggregateBreakdown(ranking, "byClient", activeTotalCallsCount), [ranking, activeTotalCallsCount]);
  const projectBreakdown = useMemo(() => aggregateBreakdown(ranking, "byProject", activeTotalCallsCount), [ranking, activeTotalCallsCount]);
  const comparisonStatus = previousResult?.key !== queryKey ? t("stats.compare.loading") : t("stats.compare.failed");
  const comparisonTitle = previous ? t("stats.compare.title", { start: previous.rangeStart, end: previous.rangeEnd }) : undefined;
  const currentScopeValue = workspacePath ? `${workspaceScope}:${workspacePath}` : "";
  const projectNames = new Map(workspaceState.items.filter((item) => item.scope === "project").map((item) => [projectRootOf(item), item.name]));
  const workspaces = (statsResult?.data.workspaces ?? []).map((item) => ({
    ...item,
    label: item.workspaceScope === "project" ? projectNames.get(item.workspacePath) || item.label : item.label,
  }));
  const hasCurrentScope = workspaces.some((ws) => `${ws.workspaceScope}:${ws.workspacePath}` === currentScopeValue);
  const workspaceOptions = [
    ...(currentScopeValue && !hasCurrentScope ? [{ workspaceScope, workspacePath, label: workspaceLabel || workspacePath.split("/").pop() || t("stats.scope.currentWorkspace"), calls: undefined }] : []),
    ...workspaces,
  ];

  const clientNames = settings?.availableClients.filter((item) => settings.clients.includes(item.id)).map((item) => item.label) ?? [];
  const scopeText = !stats && loadError ? t("stats.scope.unavailable") : !stats ? t("stats.scope.loading") : !stats.enabled ? t("stats.scope.disabled")
    : !settings ? t("stats.scope.local") : clientNames.length > 3 ? t("stats.scope.trackingCount", { count: clientNames.length })
    : clientNames.join("、") || t("stats.scope.noneSelected");

  const periodControls = (
    <>
      <div className="stats-period-toolbar" aria-label={t("stats.period.aria")}>
        <SegmentedControl
          value={days}
          label={t("stats.period.label")}
          items={[{ value: "7", label: t("stats.period.days7") }, { value: "30", label: t("stats.period.days30") }]}
          onChange={(value) => changePeriod(value === "30" ? "30" : "7", 0)}
        />
        {totalCallsCount > 0 && <div className="stats-controls">
          <StatsSelect
            label={t("stats.group.label")}
            value={effectiveGroupBy}
            onChange={(value) => setGroupBy(value as "client" | "project" | "skill" | "model")}
            options={[
              { value: "client", label: t("stats.group.client") },
              { value: "model", label: t("stats.group.model") },
              ...(!isWorkspaceScoped ? [{ value: "project", label: t("stats.group.project") }] : []),
              { value: "skill", label: t("stats.group.skill") },
            ]}
          />
        </div>}
      </div>
      <div className="stats-period-range-row">
        <span className="stats-period-range" aria-live="polite">
          {isHourlyView
            ? t("stats.hourlyView", { day: formatDayDisplay(hourlyDayKey) })
            : stats ? `${formatDayDisplay(stats.rangeStart)} – ${formatDayDisplay(stats.rangeEnd)}` : t("stats.loadingRange")}
        </span>
        <div className="stats-period-navigation">
          <button type="button" className="secondary stats-nav-btn" aria-label={t("stats.prevPeriod")} onClick={() => changePeriod(days, offset + 1)}>
            <ChevronLeft size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
          <button type="button" className="secondary stats-nav-btn" aria-label={t("stats.nextPeriod")} disabled={offset === 0} onClick={() => changePeriod(days, Math.max(0, offset - 1))}>
            <ChevronRight size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
          {offset > 0 && <button type="button" className="text-button" onClick={() => changePeriod(days, 0)}>{t("stats.backToRecent")}</button>}
        </div>
      </div>
    </>
  );

  return (
    <main className="page-shell stats-page">
      {confirmDialog}
      {importDir && (
        <WorkspaceImport
          directories={[importDir]}
          onClose={() => setImportDir("")}
          onComplete={(completed) => {
            setImportDir("");
            if (completed.length > 0) {
              reloadStats();
              operation.setNotice(t("stats.notice.imported"));
            }
          }}
        />
      )}
      <header className="stats-header">
        <div className="page-toolbar">
          <h1 className="page-heading">{t("stats.heading")}</h1>
          <WorkspaceSelect
            value={currentScopeValue}
            onChange={handleScopeChange}
            options={[
              { value: "", label: t("stats.scopeAll"), group: t("stats.groupGlobal") },
              ...([["user", t("stats.groupAssistants")], ["project", t("stats.groupProjects")], ["other", t("stats.groupOther")]] as const).flatMap(([scope, group]) =>
                workspaceOptions
                  .filter((ws) => scope === "project" ? ws.workspaceScope === "project" && projectNames.has(ws.workspacePath) : scope === "other" ? ws.workspaceScope !== "user" && (ws.workspaceScope !== "project" || !projectNames.has(ws.workspacePath)) : ws.workspaceScope === scope)
                  .map((ws) => ({
                    value: `${ws.workspaceScope}:${ws.workspacePath}`,
                    label: scope === "user" ? ws.label.replace(/^全局 · /, "") : ws.label,
                    detail: ws.calls === undefined ? undefined : formatCallsLabel(ws.calls),
                    path: ws.workspacePath,
                    group,
                  })),
              ),
            ]}
          />
          <div className="action-row">
            <button
              type="button"
              className="secondary toolbar-icon-button"
              disabled={loading || refreshing || autoScanning}
              aria-busy={scanning}
              aria-label={scanning ? t("stats.actions.refreshing") : t("stats.actions.refresh")}
              title={scanning ? t("stats.actions.refreshing") : t("stats.actions.refresh")}
              onClick={() => {
                setRefreshCount((count) => count + 1);
                void handleRefresh();
              }}
            >
              <RefreshCw
                key={refreshCount}
                className={`${refreshCount ? "is-rotating" : ""}${scanning ? " is-loading" : ""}`}
                size={15}
                strokeWidth={1.7}
                aria-hidden="true"
              />
            </button>
            <Menu label={t("stats.actions.more")}>
              <button type="button" onClick={() => window.dispatchEvent(new Event("skillhub-open-usage-settings"))}>{t("stats.actions.settings")}</button>
              {isWorkspaceScoped && workspaces.some((ws) => ws.workspacePath === workspacePath && ws.workspaceScope === workspaceScope) && (
                <>
                  <hr />
                  <button type="button" className="danger-text" disabled={loading || refreshing || autoScanning} onClick={() => void handleDeleteWorkspace()}>{t("stats.actions.clearWorkspace")}</button>
                  {(workspaceScope === "project" || workspaceScope === "user") && <button type="button" className="danger-text" disabled={loading || refreshing || autoScanning} onClick={() => void handleExcludeWorkspace()}>{t("stats.actions.excludeWorkspace")}</button>}
                </>
              )}
            </Menu>
          </div>
        </div>
        <div className="stats-subtitle">
          <span title={clientNames.join("、")}>{scopeText}</span>
          {stats && (
            <span className="stats-scan-time" aria-live="polite">
              {autoScanning
                ? t("stats.status.updating")
                : stats.lastScannedAt
                  ? t("stats.status.scannedAt", { time: new Date(stats.lastScannedAt * 1000).toLocaleString(locale) })
                  : t("stats.status.notScanned")}
            </span>
          )}
        </div>
      </header>

      {loadError && <LoadError title={t("stats.error.loadFailed")} error={loadError} retry={reloadStats} stale={!!stats} />}
      {!loadError && !operation.error && stats?.lastScanError && <p className="inline-alert" role="alert">{t("stats.error.lastScan", { error: stats.lastScanError })}</p>}
      <OverlayStack>
        <OperationFeedback {...operation} floating />
      </OverlayStack>


      {loading && !stats ? (
        <div className="section-panel">
          <p role="status"><Loading>{t("stats.loading")}</Loading></p>
        </div>
      ) : !stats ? null : (
        <>
          {(!stats.enabled || settings?.clients.length === 0) && (
            <section className="section-panel usage-settings-panel form-stack">
              <h2>{stats.enabled ? t("stats.setup.titleChoose") : t("stats.setup.titleIntro")}</h2>
              <p className="stats-panel-desc">{t("stats.setup.desc")}</p>
              {settings ? (
                <UsageClients settings={{ ...settings, clients }} busy={refreshing} onChange={setClients} />
              ) : <p role="status">{loading ? t("stats.setup.loadingClients") : t("stats.setup.loadClientsError")}</p>}
              <div className="action-row">
                <button type="button" disabled={refreshing || !settings || !clients.length} onClick={() => void handleEnableAndScan()}>
                  {refreshing ? t("stats.actions.readingLogs") : t("stats.actions.startTracking")}
                </button>
                {!settings && !loading && <button type="button" className="secondary" onClick={reloadStats}>{t("common.retry")}</button>}
                {settings && !clients.length && <span className="hint">{t("stats.setup.pickOneHint")}</span>}
              </div>
            </section>
          )}
          {stats.enabled && settings?.clients.length !== 0 && totalCallsCount === 0 && (
            <section className="section-panel stats-history-panel">
              {periodControls}
              <PageState
                title={t("stats.empty.title")}
                description={offset || isWorkspaceScoped ? t("stats.empty.scopedDesc") : t("stats.empty.defaultDesc")}
              >
                <button type="button" className="secondary" disabled={refreshing || loading || autoScanning} onClick={() => void handleRefresh()}>
                  {scanning ? <Loading>{t("stats.actions.updating")}</Loading> : t("stats.actions.updateNow")}
                </button>
                <button type="button" className="text-button" onClick={() => window.dispatchEvent(new Event("skillhub-open-usage-settings"))}>{t("stats.actions.viewScope")}</button>
              </PageState>
            </section>
          )}
          {totalCallsCount > 0 && (
            <div className="stats-sections">
              <div className="stats-summary-grid" aria-label={t("stats.summary.aria")}>
                <div className="stats-summary-card">
                  <span className="stats-summary-label">{offset ? t("stats.summary.selectedPeriod") : t("stats.summary.lastDays", { days })}</span>
                  <strong className="stats-summary-value">{t(totalCallsCount === 1 ? "stats.summary.callsValueOne" : "stats.summary.callsValue", { count: totalCallsCount.toLocaleString(locale) })}</strong>
                </div>
                <div className="stats-summary-card">
                  <span className="stats-summary-label">{t("stats.summary.activeSkills")}</span>
                  <strong className="stats-summary-value">{t("stats.summary.skillsValue", { count: rangeRanking.length })}</strong>
                </div>
                <div className="stats-summary-card">
                  <span className="stats-summary-label">{t("stats.summary.topSkill")}</span>
                  <strong className="stats-summary-value stats-summary-name" title={rangeRanking[0]?.skillName}>{rangeRanking[0]?.skillName || t("stats.summary.noRecord")}</strong>
                </div>
              </div>
              <section className="section-panel stats-history-panel" aria-labelledby="usage-history-heading">
                <div className="stats-panel-head">
                  <div>
                    <h2 id="usage-history-heading">{t("stats.trend.title")}</h2>
                    <p className="stats-panel-desc">
                      {isHourlyView ? t("stats.trend.hourlyDesc", { day: formatDayDisplay(hourlyDayKey) }) : t("stats.trend.dailyDesc")}
                    </p>
                  </div>
                  <Link className="text-button" to="/workspace">{t("stats.trend.manageInstalled")}</Link>
                </div>

                {periodControls}

                <div className="stats-range-bar">
                  <div className="stats-range-label">
                    {isHourlyView ? (
                      <>
                        <span className="stats-selected-total">{formatCallsLabel(selectedTotal, selectedTotal.toLocaleString(locale))}</span>
                        <span className="stats-summary-sub" role="status">
                          {hourlyLoading && !hourlyStats
                            ? t("stats.trend.loadingHour")
                            : committedHour
                              ? t("stats.trend.pinnedHour", {
                                day: formatDayDisplay(hourlyDayKey),
                                hour: committedHour.label,
                                pct: formatPercent(activeTotalCallsCount > 0 ? selectedTotal / activeTotalCallsCount * 100 : 0),
                              })
                              : t("stats.trend.hintHour", { day: formatDayDisplay(hourlyDayKey) })}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="stats-selected-total">{formatCallsLabel(selectedTotal, selectedTotal.toLocaleString(locale))}</span>
                        {committedDay ? (
                          <span className="stats-summary-sub" role="status">
                            {selectedTotal > 0
                              ? t("stats.trend.pinnedDay", {
                                day: formatDayDisplay(committedDay.dayKey),
                                pct: formatPercent(totalCallsCount > 0 ? selectedTotal / totalCallsCount * 100 : 0),
                              })
                              : t("stats.trend.emptyDay", { day: formatDayDisplay(committedDay.dayKey) })}
                          </span>
                        ) : (
                          <span className="stats-summary-sub" title={comparisonTitle}>
                            {t("stats.trend.rangeTotal", { comparison: previous ? formatComparison(totalCallsCount, previous.totalCalls ?? 0) : comparisonStatus })}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                  <div className="stats-range-actions">
                    {isHourlyView ? (
                      <>
                        {committedHour && (
                          <button
                            type="button"
                            className="stats-range-back"
                            onClick={() => {
                              setSelectedHourKey("");
                              setHoveredHourKey("");
                              chartRef.current?.focus();
                            }}
                          >
                            {t("stats.trend.backToDay")}
                          </button>
                        )}
                        <button
                          type="button"
                          className="secondary stats-range-action-btn"
                          onClick={() => {
                            setHourlyDayKey("");
                            setSelectedHourKey("");
                            setHoveredHourKey("");
                            chartRef.current?.focus();
                          }}
                        >
                          {t("stats.trend.backToDays", { days })}
                        </button>
                      </>
                    ) : (
                      committedDay && (
                        <>
                          {(committedDay.totalCalls ?? 0) > 0 && (
                            <button
                              type="button"
                              className="secondary stats-range-action-btn"
                              onClick={() => {
                                setHourlyDayKey(committedDay.dayKey);
                                setSelectedHourKey("");
                                setHoveredHourKey("");
                                setHoveredDayKey("");
                                chartRef.current?.focus();
                              }}
                            >
                              {t("stats.trend.view24h")}
                            </button>
                          )}
                          <button type="button" className="stats-range-back" onClick={() => { setSelectedDayKey(""); setHoveredDayKey(""); chartRef.current?.focus(); }}>{t("stats.trend.unpin")}</button>
                        </>
                      )
                    )}
                  </div>
                </div>

                <div ref={chartRef} className="stats-chart" role="group" aria-label={isHourlyView ? t("stats.trend.chartHourlyAria", { day: formatDayDisplay(hourlyDayKey) }) : t("stats.trend.chartDailyAria")} tabIndex={-1}>
                  <div className="stats-chart-frame">
                    <div className="stats-y-axis" aria-hidden="true">
                      {chartScale.ticks.map((tick) => (
                        <span key={tick}>{tick}</span>
                      ))}
                    </div>
                    {isHourlyView ? (
                      <div className="stats-chart-bars" data-compact="true" data-hourly="true" data-has-active={committedHour ? "true" : undefined}>
                        {hourly.map((hour, idx) => {
                          const totalCalls = hour.totalCalls ?? 0;
                          const segments = hour.segments ?? [];
                          const heightPct = chartScale.ceiling > 0 ? Math.max(totalCalls > 0 ? 3 : 0, (totalCalls / chartScale.ceiling) * 100) : 0;
                          const majorLabel = true;
                          const mediumLabel = false;
                          const wideLabel = false;
                          const isHovered = hoveredHour?.dayKey === hour.dayKey;
                          const isPinned = committedHour?.dayKey === hour.dayKey;
                          const ariaLabel = t("stats.trend.barAria", { label: `${hour.label}:00–${hour.label}:59`, count: totalCalls, breakdown: totalCalls ? ` (${segments.map((s) => `${s.label} ${s.calls ?? 0}`).join(" / ")})` : "" });
                          const alignEdge = idx <= 2 ? "start" : idx >= 21 ? "end" : "center";
                          return (
                            <button
                              key={hour.dayKey}
                              type="button"
                              className="stats-bar-col"
                              data-active={isPinned ? "true" : undefined}
                              data-hovered={isHovered ? "true" : undefined}
                              aria-pressed={isPinned}
                              aria-label={ariaLabel}
                              onClick={() => setSelectedHourKey((current) => current === hour.dayKey ? "" : hour.dayKey)}
                              onPointerEnter={(event) => { if (event.pointerType === "mouse") setHoveredHourKey(hour.dayKey); }}
                              onPointerLeave={() => setHoveredHourKey("")}
                              onFocus={() => setHoveredHourKey(hour.dayKey)}
                              onBlur={() => setHoveredHourKey("")}
                            >
                              {isHovered && (
                                <div className="stats-bar-tooltip" data-align={alignEdge} role="tooltip">
                                  <div className="stats-bar-tooltip-title">{hour.label}:00–{hour.label}:59 · {formatCallsLabel(totalCalls)}</div>
                                  {segments.length > 0 && (
                                    <div className="stats-bar-tooltip-list">
                                      {segments.map((seg) => (
                                        <span key={seg.key}>
                                          <i style={{ backgroundColor: colorMap.get(seg.key) ?? "var(--accent)" }} />
                                          {seg.label} {seg.calls ?? 0}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                              <div className="stats-bar-track">
                                {totalCalls > 0 ? (
                                  <div className="stats-bar-stack-wrap" style={{ height: `${heightPct}%` }}>
                                    <div className="stats-bar-stack">
                                      {segments.map((seg) => (
                                        <span
                                          key={seg.key}
                                          className="stats-bar-seg"
                                          data-series-dim={activeSeriesKey && activeSeriesKey !== seg.key ? "true" : undefined}
                                          style={{
                                            flexGrow: seg.calls ?? 0,
                                            backgroundColor: colorMap.get(seg.key) ?? "var(--accent)",
                                          }}
                                        />
                                      ))}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="stats-bar-zero" aria-hidden="true" />
                                )}
                              </div>
                              <span className="stats-bar-label" data-major={majorLabel || undefined} data-medium={mediumLabel || undefined} data-wide={wideLabel || undefined} aria-hidden="true">{hour.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="stats-chart-bars" data-compact={days === "30" ? "true" : undefined} data-has-active={committedDay ? "true" : undefined}>
                        {daily.map((day, idx) => {
                          const totalCalls = day.totalCalls ?? 0;
                          const segments = day.segments ?? [];
                          const heightPct = chartScale.ceiling > 0 ? Math.max(totalCalls > 0 ? 3 : 0, (totalCalls / chartScale.ceiling) * 100) : 0;
                          const majorLabel = idx === 0 || idx === daily.length - 1 || idx === Math.floor(daily.length / 2);
                          const mediumLabel = days === "7" || idx === 7 || idx === 22;
                          const wideLabel = days === "30" && idx % 5 === 0;
                          const isHovered = hoveredDay?.dayKey === day.dayKey;
                          const isPinned = committedDay?.dayKey === day.dayKey;
                          const date = new Date(`${day.dayKey}T00:00:00`);
                          const dayLabel = Number.isNaN(date.getTime()) ? day.label : date.toLocaleDateString(locale, { month: "short", day: "numeric" });
                          const ariaLabel = t("stats.trend.barAria", { label: dayLabel, count: totalCalls, breakdown: totalCalls ? ` (${segments.map((s) => `${s.label} ${s.calls ?? 0}`).join(" / ")})` : "" });
                          const alignEdge = idx === 0 || (days === "30" && idx <= 2) ? "start" : idx === daily.length - 1 || (days === "30" && idx >= daily.length - 3) ? "end" : "center";
                          return (
                            <button
                              key={day.dayKey}
                              type="button"
                              className="stats-bar-col"
                              data-active={isPinned ? "true" : undefined}
                              data-hovered={isHovered ? "true" : undefined}
                              aria-pressed={isPinned}
                              aria-label={ariaLabel}
                              onClick={() => setSelectedDayKey((current) => current === day.dayKey ? "" : day.dayKey)}
                              onPointerEnter={(event) => { if (event.pointerType === "mouse") setHoveredDayKey(day.dayKey); }}
                              onPointerLeave={() => setHoveredDayKey("")}
                              onFocus={() => setHoveredDayKey(day.dayKey)}
                              onBlur={() => setHoveredDayKey("")}
                            >
                              {isHovered && (
                                <div className="stats-bar-tooltip" data-align={alignEdge} role="tooltip">
                                  <div className="stats-bar-tooltip-title">{formatDayDisplay(day.dayKey)} · {formatCallsLabel(totalCalls)}</div>
                                  {segments.length > 0 && (
                                    <div className="stats-bar-tooltip-list">
                                      {segments.map((seg) => (
                                        <span key={seg.key}>
                                          <i style={{ backgroundColor: colorMap.get(seg.key) ?? "var(--accent)" }} />
                                          {seg.label} {seg.calls ?? 0}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                              <div className="stats-bar-track">
                                {totalCalls > 0 && (
                                  <div className="stats-bar-stack-wrap" style={{ height: `${heightPct}%` }}>
                                    <div className="stats-bar-stack">
                                      {segments.map((seg) => (
                                        <span
                                          key={seg.key}
                                          className="stats-bar-seg"
                                          data-series-dim={activeSeriesKey && activeSeriesKey !== seg.key ? "true" : undefined}
                                          style={{
                                            flexGrow: seg.calls ?? 0,
                                            backgroundColor: colorMap.get(seg.key) ?? "var(--accent)",
                                          }}
                                        />
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                              <span className="stats-bar-label" data-major={majorLabel || undefined} data-medium={mediumLabel || undefined} data-wide={wideLabel || undefined} aria-hidden="true">{dayLabel}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {legend.length > 0 ? (
                  <div className="stats-distribution-summary">
                    <p className="stats-legend-caption">
                      {(isHourlyView ? (committedHour ? t("stats.trend.distHourPinned") : t("stats.trend.distDay")) : (committedDay ? t("stats.trend.distDay") : t("stats.trend.distRange")))}
                      {t("stats.trend.distCaptionSuffix")}
                    </p>
                    <div
                      className="stats-distribution-bar"
                      role="img"
                      aria-label={selectedTotal > 0
                        ? legend
                          .filter((item) => (selectedSegments.get(item.key) ?? 0) > 0)
                          .map((item) => `${item.label} ${formatPercent((selectedSegments.get(item.key) ?? 0) / selectedTotal * 100)}`)
                          .join("，")
                        : t("stats.trend.noCallsAria")}
                    >
                      {selectedTotal > 0 && legend.map((item) => {
                        const calls = selectedSegments.get(item.key) ?? 0;
                        if (calls <= 0) return null;
                        const pct = calls / selectedTotal * 100;
                        return (
                          <span
                            key={item.key}
                            className="stats-distribution-seg"
                            data-dim={activeSeriesKey && activeSeriesKey !== item.key ? "true" : undefined}
                            title={`${item.label} · ${formatPercent(pct)} · ${formatCallsLabel(calls)}`}
                            style={{
                              flexGrow: calls,
                              backgroundColor: colorMap.get(item.key) ?? "var(--accent)",
                            }}
                            onPointerEnter={(event) => { if (event.pointerType === "mouse") setHoveredSeriesKey(item.key); }}
                            onPointerLeave={() => setHoveredSeriesKey("")}
                          />
                        );
                      })}
                    </div>
                    <div className="stats-legend">
                      {legend.map((item) => {
                        const calls = selectedSegments.get(item.key) ?? 0;
                        const pct = selectedTotal > 0 ? calls / selectedTotal * 100 : 0;
                        return (
                          <div
                            key={item.key}
                            className="stats-legend-item"
                            data-dim={activeSeriesKey && activeSeriesKey !== item.key ? "true" : undefined}
                            onPointerEnter={(event) => { if (event.pointerType === "mouse") setHoveredSeriesKey(item.key); }}
                            onPointerLeave={() => setHoveredSeriesKey("")}
                          >
                            <span className="stats-legend-bar" style={{ backgroundColor: colorMap.get(item.key) ?? "var(--accent)" }} aria-hidden="true" />
                            <div className="stats-legend-meta">
                              <span className="stats-legend-name" title={item.label}>{item.label}</span>
                              <span className="stats-legend-val">{formatPercent(pct)} · {formatCallsLabel(calls)}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="stats-empty-note">{t("stats.trend.emptyNote")}</p>
                )}
              </section>

              <section className="section-panel stats-ranking-panel" aria-labelledby="usage-ranking-heading">
                <div className="stats-panel-head">
                  <div>
                    <h2 id="usage-ranking-heading">{t("stats.ranking.title")}</h2>
                    <p className="stats-panel-desc">
                      {isDayScoped
                        ? t("stats.ranking.descDay", { day: formatDayDisplay(activeDayKey) })
                        : t("stats.ranking.descRange")}
                    </p>
                  </div>
                  {ranking.length > 0 && (
                    <div className="stats-rank-search">
                      <SearchInput
                        name="rank-q"
                        label={t("stats.ranking.filterLabel")}
                        placeholder={t("stats.ranking.filterPlaceholder")}
                        value={rankQuery}
                        onChange={setRankQuery}
                      />
                    </div>
                  )}
                </div>

                {ranking.length === 0 ? (
                  <p className="stats-empty-note">{t("stats.ranking.empty")}</p>
                ) : filteredRanking.length === 0 ? (
                  <PageState kind="search" title={t("stats.ranking.noMatchTitle")} description={t("stats.ranking.noMatchDesc")}>
                    <button type="button" className="text-button" onClick={() => setRankQuery("")}>{t("stats.ranking.clearSearch")}</button>
                  </PageState>
                ) : (
                  <>
                    <div className="stats-table-scroll" role="region" aria-label={t("stats.ranking.tableAria")} tabIndex={0}>
                      <table className="data-table stats-ranking-table">
                        <thead>
                          <tr>
                            <th>{t("stats.ranking.colSkill")}</th>
                            <th className="stats-num-col" title={t("stats.ranking.colTokensTitle")}>{t("stats.ranking.colTokens")}</th>
                            <th className="stats-num-col">{t("stats.ranking.colPct")}</th>
                            <th className="stats-num-col">{t("stats.ranking.colCalls")}</th>
                            <th className="stats-num-col">{t("stats.ranking.colRecent")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visibleRanking.map((item) => {
                            const rowKey = item.skillId || item.skillName;
                            const isOpen = Boolean(expanded[rowKey]);
                            const skillDir = !item.skillId ? skillDirFromFilePath(item.skillFilePath) : "";
                            return (
                              <Fragment key={rowKey}>
                                <tr
                                  className="stats-rank-row"
                                  onClick={() => toggleRank(rowKey)}
                                >
                                  <td>
                                    <div className="stats-rank-name-cell">
                                      <button
                                        type="button"
                                        className="text-button stats-expand-btn"
                                        aria-expanded={isOpen}
                                        aria-label={isOpen ? t("stats.ranking.collapseAria", { name: item.skillName }) : t("stats.ranking.expandAria", { name: item.skillName })}
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          toggleRank(rowKey);
                                        }}
                                      >
                                        {isOpen ? <ChevronDown size={14} strokeWidth={1.7} /> : <ChevronRight size={14} strokeWidth={1.7} />}
                                      </button>
                                      <span className="stats-skill-name">{item.skillName}</span>
                                      {!item.skillId && (
                                        <>
                                          <span className="badge stats-untracked-badge" title={t("stats.ranking.untrackedTitle")}>{t("stats.ranking.untracked")}</span>
                                          {skillDir && (
                                            <button
                                              type="button"
                                              className="text-button stats-import-btn"
                                              title={t("stats.ranking.importFrom", { dir: skillDir })}
                                              onClick={(event) => {
                                                event.stopPropagation();
                                                setImportDir(skillDir);
                                              }}
                                            >
                                              {t("stats.ranking.import")}
                                            </button>
                                          )}
                                        </>
                                      )}
                                      {item.skillId && (
                                        <Link
                                          className="stats-skill-link"
                                          to={`/skills/${encodeURIComponent(item.skillId)}`}
                                          state={{ backTo: `${location.pathname}${location.search}`, backLabel: t("stats.heading") }}
                                          title={t("stats.ranking.viewDetail")}
                                          aria-label={t("stats.ranking.viewDetailAria", { name: item.skillName })}
                                          onClick={(event) => event.stopPropagation()}
                                        >
                                          <ExternalLink size={13} strokeWidth={1.7} aria-hidden="true" />
                                        </Link>
                                      )}
                                    </div>
                                  </td>
                                  <td className="stats-num-col"><SkillTokenEstimate skillId={item.skillId} filePath={item.skillFilePath} count={countTokens} /></td>
                                  <td className="stats-num-col">{formatPercent(item.percentage)}</td>
                                  <td className="stats-num-col">{item.calls}</td>
                                  <td className="stats-num-col">{formatRelativeTime(item.lastUsedAt)}</td>
                                </tr>
                                {isOpen && (
                                  <tr className="stats-rank-detail-row">
                                    <td colSpan={5}>
                                      <div className="stats-rank-detail">
                                        <div>
                                          <span className="stats-detail-title">{t("stats.ranking.byClient")}</span>
                                          <div className="stats-detail-chips">
                                            {(item.byClient ?? []).map((c) => (
                                              <div key={c.key} className="stats-detail-item"><span>{c.label}</span><span>{formatCallsLabel(c.calls)} · {formatPercent(c.percentage)}</span></div>
                                            ))}
                                          </div>
                                        </div>
                                        <div>
                                          <span className="stats-detail-title">{t("stats.ranking.byWorkspace")}</span>
                                          <div className="stats-detail-chips">
                                            {(item.byProject ?? []).map((p) => (
                                              <div key={p.key} className="stats-detail-item"><span>{p.label}</span><span>{formatCallsLabel(p.calls)} · {formatPercent(p.percentage)}</span></div>
                                            ))}
                                          </div>
                                        </div>
                                        {(item.byModel?.length ?? 0) > 0 && (
                                          <div>
                                            <span className="stats-detail-title">{t("stats.ranking.byModel")}</span>
                                            <div className="stats-detail-chips">
                                              {(item.byModel ?? []).map((m) => (
                                                <div key={m.key} className="stats-detail-item"><span>{m.label}</span><span>{formatCallsLabel(m.calls)} · {formatPercent(m.percentage)}</span></div>
                                              ))}
                                            </div>
                                          </div>
                                        )}
                                      </div>
                                      {skillDir && (
                                        <div className="stats-source-path">
                                          <span className="stats-detail-title">{t("stats.ranking.sourcePath")}</span>
                                          <code title={skillDir}>{skillDir}</code>
                                        </div>
                                      )}
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {!rankQuery.trim() && ranking.length > 10 && (
                      <div className="load-more">
                        <button type="button" className="secondary" onClick={() => setShowAllRows((v) => !v)}>
                          {showAllRows ? t("stats.ranking.collapseList") : t("stats.ranking.showMore", { count: ranking.length })}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>
              <section className="section-panel stats-distribution-panel" aria-labelledby="usage-distribution-heading">
                <div className="stats-panel-head">
                  <div>
                    <h2 id="usage-distribution-heading">{isDayScoped ? t("stats.dist.titleDay", { day: formatDayDisplay(activeDayKey) }) : t("stats.dist.titleRange")}</h2>
                    <p className="stats-panel-desc">{isDayScoped ? t("stats.dist.descDay", { day: formatDayDisplay(activeDayKey) }) : t("stats.dist.descRange")}</p>
                  </div>
                </div>
                <div className="stats-distribution-grid">
                  {([["client", t("stats.dist.platform"), clientBreakdown], ["project", t("stats.dist.workspace"), projectBreakdown]] as const).map(([key, label, items]) => (
                    <div className="stats-distribution-group" key={key}>
                      <h3>{label}</h3>
                      {items.length === 0 ? <p className="stats-empty-note">{t("stats.dist.empty")}</p> : (showAllDistributions ? items : items.slice(0, 5)).map((item, index) => (
                        <div className="stats-distribution-item" key={item.key}>
                          <div className="stats-distribution-line">
                            <span title={item.label}>{item.label}</span>
                            <span>{formatCallsLabel(item.calls)} · {formatPercent(item.percentage)}</span>
                          </div>
                          <div className="stats-distribution-track" aria-hidden="true">
                            <span style={{
                              width: `${item.percentage}%`,
                              backgroundColor: ((key === "client" && effectiveGroupBy === "client") || (key === "project" && effectiveGroupBy === "project"))
                                ? colorMap.get(item.key) ?? chartPalette[index % chartPalette.length]
                                : chartPalette[index % chartPalette.length],
                            }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
                {(clientBreakdown.length > 5 || projectBreakdown.length > 5) && (
                  <button type="button" className="text-button stats-distribution-more" onClick={() => setShowAllDistributions((value) => !value)}>
                    {showAllDistributions ? t("stats.dist.collapse") : t("stats.dist.showAll")}
                  </button>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </main>
  );
}
