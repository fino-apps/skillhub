import { ChevronDown, ChevronLeft, ChevronRight, ExternalLink, RefreshCw } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useOutletContext, useSearchParams } from "react-router-dom";
import { deleteSkillUsageWorkspace, setSkillUsageExclusion, getSkill, getVersionContent, getVersionFile, getWorkspaceSkill, getSkillUsageSettings, getSkillUsageStats, scanSkillUsage, setSkillUsageSettings } from "@/generated/api-client";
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
      label={`${label}：${selected?.label ?? value}`}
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
  const [query, setQuery] = useState("");
  const selected = options.find((option) => option.value === value);
  const search = query.trim().toLowerCase();
  const filtered = options.filter((option) => `${option.label} ${option.path ?? ""}`.toLowerCase().includes(search));

  return (
    <Popover
      className="filter-popover workspace-switcher"
      label={`统计范围：${selected?.label ?? value}`}
      summary={(
        <>
          <span className="workspace-switcher-name" title={selected?.label ?? value}>{selected?.label ?? value}</span>
          {selected?.detail && <span className="workspace-switcher-count">{selected.detail}调用</span>}
          {options.length > 1 && <span className="workspace-switcher-total">共 {options.length - 1} 个工作区</span>}
        </>
      )}
      closeOnSelect
      onOpenChange={(open) => { if (!open) setQuery(""); }}
    >
      <div className="popover-panel workspace-switcher-panel">
        <div className="workspace-switcher-search">
          <SearchInput label="搜索工作区" placeholder="搜索工作区名称或路径…" value={query} onChange={setQuery} />
        </div>
        <div className="workspace-switcher-list" role="group" aria-label="统计范围">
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
          {filtered.length === 0 && <p className="hint workspace-switcher-empty">没有匹配的工作区</p>}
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
  if (previous === 0) return "上一区间无记录";
  const change = (current - previous) / previous * 100;
  return `较上一区间 ${change > 0 ? "+" : ""}${change.toFixed(1)}%`;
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
  if (diff < 60) return "刚刚";
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`;
  const days = Math.floor(diff / 86400);
  if (days < 30) return `${days} 天前`;
  return new Date(unix * 1000).toLocaleDateString("zh-CN");
}

function formatDayDisplay(dayKey: string) {
  const parts = dayKey.split("-");
  if (parts.length !== 3) return dayKey;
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

  if (!estimate) return <span title={count === null || estimate === null ? "技能内容不可用" : "正在读取技能内容"}>{count === null || estimate === null ? "—" : "…"}</span>;
  return <span title={tokenEstimateHint(estimate)}>{tokenEstimateTotal(estimate).toLocaleString("zh-CN")}</span>;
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
      title: "清除已有统计",
      message: `将删除 ${workspace.workspacePath} 的全部 ${workspace.calls} 条调用统计记录，不删除目录和原始会话。新调用或重新扫描历史日志可能使记录再次出现。`,
      confirmLabel: "清除已有统计",
      danger: true,
    });
    if (!confirmed) return;
    await operation.run("清除已有统计", async () => {
      const result = await deleteSkillUsageWorkspace<{ deletedCount?: number }>({ workspacePath: workspace.workspacePath, workspaceScope: workspace.workspaceScope });
      handleScopeChange("");
      reloadStats();
      window.dispatchEvent(new Event("skillhub-usage-changed"));
      operation.setNotice(`已删除 ${result.deletedCount ?? 0} 条调用记录。`);
    });
  }

  async function handleExcludeWorkspace() {
    const confirmed = await confirm({
      title: "停止统计此位置",
      message: `将删除 ${workspacePath} 的已有统计记录，并在今后的扫描中排除该目录。可在统计设置中恢复，恢复后需全量重扫历史记录。`,
      confirmLabel: "排除目录",
      danger: true,
    });
    if (!confirmed) return;
    await operation.run("停止统计此位置", async () => {
      await setSkillUsageExclusion({ workspacePath, workspaceScope, excluded: true });
      handleScopeChange("");
      reloadStats();
      window.dispatchEvent(new Event("skillhub-usage-changed"));
      operation.setNotice("已排除该目录，可在统计设置中恢复。");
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
  const comparisonStatus = previousResult?.key !== queryKey ? "正在加载上一区间…" : "上一区间数据加载失败";
  const comparisonTitle = previous ? `对比 ${previous.rangeStart} – ${previous.rangeEnd}` : undefined;
  const currentScopeValue = workspacePath ? `${workspaceScope}:${workspacePath}` : "";
  const projectNames = new Map(workspaceState.items.filter((item) => item.scope === "project").map((item) => [projectRootOf(item), item.name]));
  const workspaces = (statsResult?.data.workspaces ?? []).map((item) => ({
    ...item,
    label: item.workspaceScope === "project" ? projectNames.get(item.workspacePath) || item.label : item.label,
  }));
  const hasCurrentScope = workspaces.some((ws) => `${ws.workspaceScope}:${ws.workspacePath}` === currentScopeValue);
  const workspaceOptions = [
    ...(currentScopeValue && !hasCurrentScope ? [{ workspaceScope, workspacePath, label: workspaceLabel || workspacePath.split("/").pop() || "当前工作区", calls: undefined }] : []),
    ...workspaces,
  ];

  const clientNames = settings?.availableClients.filter((item) => settings.clients.includes(item.id)).map((item) => item.label) ?? [];
  const scopeText = !stats && loadError ? "统计范围暂不可用" : !stats ? "正在读取统计范围…" : !stats.enabled ? "本机统计已关闭"
    : !settings ? "数据来自本机记录" : clientNames.length > 3 ? `正在统计 ${clientNames.length} 个助手`
    : clientNames.join("、") || "未选择助手";

  const periodControls = (
    <>
      <div className="stats-period-toolbar" aria-label="统计时间范围">
        <SegmentedControl
          value={days}
          label="时间范围"
          items={[{ value: "7", label: "7 天" }, { value: "30", label: "30 天" }]}
          onChange={(value) => changePeriod(value === "30" ? "30" : "7", 0)}
        />
        {totalCallsCount > 0 && <div className="stats-controls">
          <StatsSelect
            label="分组维度"
            value={effectiveGroupBy}
            onChange={(value) => setGroupBy(value as "client" | "project" | "skill" | "model")}
            options={[
              { value: "client", label: "按平台" },
              { value: "model", label: "按模型" },
              ...(!isWorkspaceScoped ? [{ value: "project", label: "按项目" }] : []),
              { value: "skill", label: "按技能" },
            ]}
          />
        </div>}
      </div>
      <div className="stats-period-range-row">
        <span className="stats-period-range" aria-live="polite">
          {isHourlyView
            ? t("stats.hourlyView", { day: formatDayDisplay(hourlyDayKey) })
            : stats ? `${stats.rangeStart} – ${stats.rangeEnd}` : t("stats.loadingRange")}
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
                    detail: ws.calls === undefined ? undefined : t("stats.callsCount", { count: ws.calls }),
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
                  <strong className="stats-summary-value">{t("stats.summary.callsValue", { count: totalCallsCount.toLocaleString() })}</strong>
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
                  <Link className="text-button" to="/workspace">管理已安装技能 →</Link>
                </div>

                {periodControls}

                <div className="stats-range-bar">
                  <div className="stats-range-label">
                    {isHourlyView ? (
                      <>
                        <span className="stats-selected-total">{selectedTotal.toLocaleString()} 次</span>
                        <span className="stats-summary-sub" role="status">
                          {hourlyLoading && !hourlyStats
                            ? "正在加载时段数据…"
                            : committedHour
                              ? `${formatDayDisplay(hourlyDayKey)} ${committedHour.label}:00–${committedHour.label}:59 · 占当天 ${formatPercent(activeTotalCallsCount > 0 ? selectedTotal / activeTotalCallsCount * 100 : 0)} · 已固定`
                              : `${formatDayDisplay(hourlyDayKey)} · 24 小时 · 点击柱体固定时段`}
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="stats-selected-total">{selectedTotal.toLocaleString()} 次</span>
                        {committedDay ? (
                          <span className="stats-summary-sub" role="status">
                            {selectedTotal > 0
                              ? `${formatDayDisplay(committedDay.dayKey)} · 占区间 ${formatPercent(totalCallsCount > 0 ? selectedTotal / totalCallsCount * 100 : 0)} · 已固定`
                              : `${formatDayDisplay(committedDay.dayKey)} · 当天没有调用记录`}
                          </span>
                        ) : (
                          <span className="stats-summary-sub" title={comparisonTitle}>
                            区间总调用 · {previous ? formatComparison(totalCallsCount, previous.totalCalls ?? 0) : comparisonStatus}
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
                            返回当天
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
                          返回 {days} 天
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
                              查看 24 小时
                            </button>
                          )}
                          <button type="button" className="stats-range-back" onClick={() => { setSelectedDayKey(""); setHoveredDayKey(""); chartRef.current?.focus(); }}>取消固定</button>
                        </>
                      )
                    )}
                  </div>
                </div>

                <div ref={chartRef} className="stats-chart" role="group" aria-label={isHourlyView ? `${formatDayDisplay(hourlyDayKey)} 24 小时使用分布` : "按日期查看使用趋势"} tabIndex={-1}>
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
                          const ariaLabel = totalCalls === 0
                            ? `${hour.label}:00–${hour.label}:59: 0 次`
                            : `${hour.label}:00–${hour.label}:59: 共 ${totalCalls} 次 (${segments.map((s) => `${s.label} ${s.calls ?? 0}`).join(" / ")})`;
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
                                  <div className="stats-bar-tooltip-title">{hour.label}:00–{hour.label}:59 · {totalCalls} 次</div>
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
                          const ariaLabel = totalCalls === 0
                            ? `${day.label}: 0 次`
                            : `${day.label}: 共 ${totalCalls} 次 (${segments.map((s) => `${s.label} ${s.calls ?? 0}`).join(" / ")})`;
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
                                  <div className="stats-bar-tooltip-title">{formatDayDisplay(day.dayKey)} · {totalCalls} 次</div>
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
                              <span className="stats-bar-label" data-major={majorLabel || undefined} data-medium={mediumLabel || undefined} data-wide={wideLabel || undefined} aria-hidden="true">{day.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {legend.length > 0 ? (
                  <div className="stats-distribution-summary">
                    <p className="stats-legend-caption">{isHourlyView ? (committedHour ? "该时段调用分布" : "当天调用分布") : (committedDay ? "当天调用分布" : "区间调用分布")} · 占比按对应时间内的总调用计算</p>
                    <div
                      className="stats-distribution-bar"
                      role="img"
                      aria-label={selectedTotal > 0
                        ? legend
                          .filter((item) => (selectedSegments.get(item.key) ?? 0) > 0)
                          .map((item) => `${item.label} ${formatPercent((selectedSegments.get(item.key) ?? 0) / selectedTotal * 100)}`)
                          .join("，")
                        : "暂无调用记录"}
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
                            title={`${item.label} · ${formatPercent(pct)} · ${calls} 次`}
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
                              <span className="stats-legend-val">{formatPercent(pct)} · {calls} 次</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <p className="stats-empty-note">当前时间段内暂无调用记录。</p>
                )}
              </section>

              <section className="section-panel stats-ranking-panel" aria-labelledby="usage-ranking-heading">
                <div className="stats-panel-head">
                  <div>
                    <h2 id="usage-ranking-heading">技能使用排行</h2>
                    <p className="stats-panel-desc">
                      {isDayScoped
                        ? `按 ${formatDayDisplay(activeDayKey)} 当天的调用次数排序，展开可查看平台、模型与工作区明细。`
                        : "按所选时间范围内的调用次数排序，展开可查看平台、模型与工作区明细。"}
                    </p>
                  </div>
                  {ranking.length > 0 && (
                    <div className="stats-rank-search">
                      <SearchInput
                        name="rank-q"
                        label="筛选技能"
                        placeholder="搜索技能名称…"
                        value={rankQuery}
                        onChange={setRankQuery}
                      />
                    </div>
                  )}
                </div>

                {ranking.length === 0 ? (
                  <p className="stats-empty-note">当前范围内没有可排名的技能。</p>
                ) : filteredRanking.length === 0 ? (
                  <PageState kind="search" title="没有匹配的技能" description="试试更短的名称，或查看完整排行。">
                    <button type="button" className="text-button" onClick={() => setRankQuery("")}>清除搜索</button>
                  </PageState>
                ) : (
                  <>
                    <div className="stats-table-scroll" role="region" aria-label="技能使用排行表" tabIndex={0}>
                      <table className="data-table stats-ranking-table">
                        <thead>
                          <tr>
                            <th>技能</th>
                            <th className="stats-num-col" title="技能描述与正文的预估 token 数；已入库技能使用当前默认版本">tokens</th>
                            <th className="stats-num-col">占总调用 %</th>
                            <th className="stats-num-col">调用次数</th>
                            <th className="stats-num-col">最近调用</th>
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
                                        aria-label={isOpen ? `收起 ${item.skillName} 明细` : `展开 ${item.skillName} 明细`}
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
                                          <span className="badge stats-untracked-badge" title="技能库中未匹配到同名或关联目录的技能">未入库</span>
                                          {skillDir && (
                                            <button
                                              type="button"
                                              className="text-button stats-import-btn"
                                              title={`从 ${skillDir} 导入`}
                                              onClick={(event) => {
                                                event.stopPropagation();
                                                setImportDir(skillDir);
                                              }}
                                            >
                                              导入
                                            </button>
                                          )}
                                        </>
                                      )}
                                      {item.skillId && (
                                        <Link
                                          className="stats-skill-link"
                                          to={`/skills/${encodeURIComponent(item.skillId)}`}
                                          state={{ backTo: `${location.pathname}${location.search}`, backLabel: "使用情况" }}
                                          title="查看技能详情"
                                          aria-label={`查看 ${item.skillName} 详情`}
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
                                          <span className="stats-detail-title">按平台分布</span>
                                          <div className="stats-detail-chips">
                                            {(item.byClient ?? []).map((c) => (
                                              <div key={c.key} className="stats-detail-item"><span>{c.label}</span><span>{c.calls} 次 · {formatPercent(c.percentage)}</span></div>
                                            ))}
                                          </div>
                                        </div>
                                        <div>
                                          <span className="stats-detail-title">按工作区分布</span>
                                          <div className="stats-detail-chips">
                                            {(item.byProject ?? []).map((p) => (
                                              <div key={p.key} className="stats-detail-item"><span>{p.label}</span><span>{p.calls} 次 · {formatPercent(p.percentage)}</span></div>
                                            ))}
                                          </div>
                                        </div>
                                        {(item.byModel?.length ?? 0) > 0 && (
                                          <div>
                                            <span className="stats-detail-title">按模型分布</span>
                                            <div className="stats-detail-chips">
                                              {(item.byModel ?? []).map((m) => (
                                                <div key={m.key} className="stats-detail-item"><span>{m.label}</span><span>{m.calls} 次 · {formatPercent(m.percentage)}</span></div>
                                              ))}
                                            </div>
                                          </div>
                                        )}
                                      </div>
                                      {skillDir && (
                                        <div className="stats-source-path">
                                          <span className="stats-detail-title">来源路径</span>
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
                          {showAllRows ? "收起列表" : `显示更多（共 ${ranking.length} 项）`}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>
              <section className="section-panel stats-distribution-panel" aria-labelledby="usage-distribution-heading">
                <div className="stats-panel-head">
                  <div>
                    <h2 id="usage-distribution-heading">{isDayScoped ? `${formatDayDisplay(activeDayKey)} 平台与工作区分布` : "平台与工作区分布"}</h2>
                    <p className="stats-panel-desc">{isDayScoped ? `${formatDayDisplay(activeDayKey)} 当天各平台和工作区的调用占比。` : "所选时间范围内各平台和工作区的调用占比。"}</p>
                  </div>
                </div>
                <div className="stats-distribution-grid">
                  {([ ["平台", clientBreakdown], ["工作区", projectBreakdown] ] as const).map(([label, items]) => (
                    <div className="stats-distribution-group" key={label}>
                      <h3>{label}</h3>
                      {items.length === 0 ? <p className="stats-empty-note">暂无分布数据。</p> : (showAllDistributions ? items : items.slice(0, 5)).map((item, index) => (
                        <div className="stats-distribution-item" key={item.key}>
                          <div className="stats-distribution-line">
                            <span title={item.label}>{item.label}</span>
                            <span>{item.calls} 次 · {formatPercent(item.percentage)}</span>
                          </div>
                          <div className="stats-distribution-track" aria-hidden="true">
                            <span style={{
                              width: `${item.percentage}%`,
                              backgroundColor: ((label === "平台" && effectiveGroupBy === "client") || (label === "工作区" && effectiveGroupBy === "project"))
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
                    {showAllDistributions ? "收起分布" : "显示全部分布"}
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
