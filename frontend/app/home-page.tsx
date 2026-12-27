import { ChevronDown, ExternalLink, RefreshCw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { batchDeleteSkills, checkGitHubUpdates, deleteSkill, listSkills, repairVersion } from "@/generated/api-client";
import { useLibraryFacets } from "./use-library-facets";
import ArchiveUrlIntake from "./archive-url-intake";
import GitHubIntake from "./github-intake";
import SkillWizard from "./skill-wizard";
import TeamSubscriptions from "./team-subscriptions";
import { useGitHubUpdates, type GitHubUpdate } from "./github-update";
import { invalidateLibraryCache, libraryNavigation, message, repositorySourceKey, sourceLabel, sourceURL, type Facets, type ImportResult, type LibraryPage, type Skill } from "./library-api";
import { buildLibraryFilter, LIBRARY_PAGE_SIZE, readFilterSelection, setFilterSelection, toggleFilterValue } from "./library-filter";
import LibraryBackup from "./library-backup";
import { Loading } from "./loading";
import { BatchUpdateCount, LibraryBatchUpdateDialog, type BatchUpdateOutcome, type BatchUpdateProgress, type SkippedSkillItem, type UpdatableSkillItem } from "./library-batch-update";
import { UploadIntake } from "./local-intake";
import { mergeSummaryText } from "./skill-merge";
import SkillMetadata, { BatchMetadata } from "./skill-metadata";
import { BackToTop, PageState, Dialog, ExportVersionDialog, LoadError, Menu, OperationFeedback, OverlayStack, Popover, SearchInput, SegmentedControl, useConfirm, useSkillOperation } from "./skill-ui";
import { commonTasks, skillGuide, taskKeyword } from "./skill-guide";
import { WorkspaceInstall } from "./workspace-install";
import type { GitHubLibraryCheck } from "./use-github-library-check";

const MAX_BATCH_SELECT = 100;
const MAX_VISIBLE_TAGS = 2;

type Panel =
  | { kind: "import"; source: "file" | "github" | "archive-url" | "subscriptions"; initialLink?: string }
  | { kind: "default-library" }
  | { kind: "export"; skillId: string; versionId: string }
  | { kind: "workspace"; skill: Skill }
  | { kind: "batch-workspace"; items: Skill[] }
  | { kind: "metadata"; skill: Skill }
  | { kind: "batch"; skills: Skill[] }
  | { kind: "batch-update"; items: UpdatableSkillItem[]; skippedItems: SkippedSkillItem[] }
  | { kind: "create" };

function hasAvailableUpdate(update?: GitHubUpdate) {
  return !!update && !update.checkError && !update.saveError && update.state === "available" && !!update.commitSha;
}

type FilterOption = { value: string; label: string };

function SkillUpdateBadge({ skillId, library, update }: { skillId: string; library: string; update?: GitHubUpdate }) {
  if (!update) return null;
  const upstreamRemoved = update.checkState === "upstream_removed";
  const failed = upstreamRemoved || !!(update.checkError || update.saveError);
  if (!failed && update.state !== "available" && update.state !== "saved") return null;

  const label = upstreamRemoved ? "上游已删除" : update.checkError ? "检查失败" : update.saveError ? "保存失败" : update.state === "available" ? "有更新" : "新版待切换";
  const badgeClass = failed ? "badge is-danger entry-update-badge" : update.state === "available" ? "badge is-accent entry-update-badge" : "badge entry-update-badge";
  const destination = failed
    ? "&githubUpdate=1"
    : update.state === "available"
      ? "&update=1"
      : update.matchingVersionId
        ? `&version=${encodeURIComponent(update.matchingVersionId)}`
        : "";
  const title = upstreamRemoved
    ? "上游仓库或技能目录已删除，点击处理"
    : update.checkError || update.saveError || (update.state === "available" ? "查看远程新版本" : "查看已保存的新版本");

  return (
    <Link
      className={badgeClass}
      to={`/skills/${encodeURIComponent(skillId)}?tab=versions${destination}`}
      state={{ library, updateCommit: update.commitSha, updateRef: update.sourceRef }}
      title={title}
    >
      {label}
    </Link>
  );
}

function LibraryFilter({
  name,
  options,
  selected,
  onChange,
}: {
  name: string;
  options: FilterOption[];
  selected: string[];
  onChange: (values: string[]) => void;
}) {
  const [search, setSearch] = useState("");
  const needle = search.trim().toLocaleLowerCase();
  const matches = options.filter(({ label }) => label.toLocaleLowerCase().includes(needle));
  const display = selected.length === 0
    ? `全部${name}`
    : selected.length === 1
      ? options.find((option) => option.value === selected[0])?.label ?? `已选${name}`
      : `${name}（${selected.length}）`;

  return (
    <Popover
      className={`filter-popover${selected.length > 0 ? " has-filters" : ""}`}
      label={`${name}：${display}`}
      summary={<span className="filter-facet-text">{display}</span>}
      onOpenChange={(open) => {
        if (!open) setSearch("");
      }}
    >
      <div className="popover-panel">
        <SearchInput label={`搜索${name}`} placeholder={`搜索${name}`} value={search} onChange={setSearch} />
        <div className="popover-panel-bar">
          <span>{selected.length > 0 ? `已选 ${selected.length} / ${options.length} 项` : `共 ${options.length} 项`}</span>
          {selected.length > 0 && <button type="button" className="text-button" onClick={() => onChange([])}>重置</button>}
        </div>
        {matches.map(({ value, label }) => {
          const checked = selected.includes(value);
          return (
            <label key={value} className="filter-option">
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onChange(checked ? selected.filter((item) => item !== value) : [...selected, value])}
              />
              <span>{label}</span>
            </label>
          );
        })}
        {!matches.length && <p>没有匹配的{name}</p>}
      </div>
    </Popover>
  );
}

function LibraryToolbar({
  hideFilters,
  params,
  advanced,
  onAdvanced,
  facets,
  onChange,
  status,
  actions,
  welcome,
  onHideWelcome,
}: {
  hideFilters: boolean;
  params: URLSearchParams;
  advanced: boolean;
  onAdvanced: () => void;
  facets: Facets;
  onChange: (next: URLSearchParams) => void;
  status: ReactNode;
  actions: ReactNode;
  welcome: boolean;
  onHideWelcome: () => void;
}) {
  const query = params.get("q") ?? "";
  const sourceOptions: FilterOption[] = (facets.sourceOptions ?? []).map((option) => ({ value: option.key, label: option.label }));
  const sources = readFilterSelection(params, "sourceKey");
  const categories = readFilterSelection(params, "category");
  const tags = readFilterSelection(params, "tag");
  const hasUpdate = params.get("hasUpdate") === "1";
  const categoryValues = Array.from(new Set([...(facets.categories ?? []), ...categories.map((value) => value.slice(2))])).filter(Boolean);
  const categoryOptions: FilterOption[] = [{ value: "c:", label: "未分类" }, ...categoryValues.map((value) => ({ value: `c:${value}`, label: value }))];
  const tagValues = Array.from(new Set([...(facets.tags ?? []), ...tags.map((value) => value.slice(2))])).filter(Boolean);
  const tagOptions: FilterOption[] = [{ value: "t:", label: "无标签" }, ...tagValues.map((value) => ({ value: `t:${value}`, label: value }))];

  for (const value of sources) {
    if (!sourceOptions.some((option) => option.value === value)) sourceOptions.push({ value, label: "已选来源" });
  }

  function set(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    onChange(next);
  }

  function setSelection(name: string, values: string[], options: FilterOption[]) {
    onChange(setFilterSelection(params, name, values, options));
  }

  return (
    <>
      <div className="page-toolbar">
        <h1 id="skill-library-heading" className="page-heading" tabIndex={-1}>技能库</h1>
        {actions}
      </div>
      {welcome && !hideFilters && !params.size && (
        <div className="library-intro">
          <div className="library-intro-heading">
            <p>为 AI 助手添加技能，在对话中处理表格、文档和工作汇报。</p>
            <button type="button" className="text-button" aria-label="隐藏常用任务" onClick={onHideWelcome}><X size={15} aria-hidden="true" /></button>
          </div>
          <div className="action-row">
            {commonTasks.map(({ title }) => (
              <button type="button" className="secondary" key={title} onClick={() => set("q", title)}>{title}</button>
            ))}
          </div>
        </div>
      )}
      <div hidden={hideFilters} className="filter-bar library-filters" data-advanced={advanced}>
        <SearchInput name="q" label="搜索技能" placeholder="搜索技能或任务" value={query} onChange={(value) => set("q", value)} shortcut />
        <div className="filter-facets" role="group" aria-label="筛选技能">
          {advanced && <LibraryFilter name="来源" options={sourceOptions} selected={sources} onChange={(values) => setSelection("sourceKey", values, sourceOptions)} />}
          <LibraryFilter name="分类" options={categoryOptions} selected={categories} onChange={(values) => setSelection("category", values, categoryOptions)} />
          {advanced && <LibraryFilter name="标签" options={tagOptions} selected={tags} onChange={(values) => setSelection("tag", values, tagOptions)} />}
        </div>
        <button type="button" className="secondary library-filter-toggle" aria-expanded={advanced} onClick={onAdvanced}>
          {advanced ? "收起筛选" : hasUpdate ? "更多筛选 · 有更新" : sources.length > 0 ? `更多筛选 · 来源（${sources.length}）` : "更多筛选"}
        </button>
        {advanced && <button
          type="button"
          className="secondary library-filter-toggle"
          aria-pressed={hasUpdate}
          onClick={() => set("hasUpdate", hasUpdate ? "" : "1")}
        >
          有更新
        </button>}
        <div className="filter-bar-status">
          {status}
          {params.size > 0 && (
            <button type="button" className="text-button" onClick={() => onChange(new URLSearchParams())}>清除筛选</button>
          )}
        </div>
      </div>
    </>
  );
}

export default function HomePage() {
  const { libraryRevision, githubCheck } = useOutletContext<{ libraryRevision: number; githubCheck: GitHubLibraryCheck }>();
  const [params, setParams] = useSearchParams();
  const scope = params.toString();
  const initial = useRef(libraryNavigation.returning?.scope === scope ? libraryNavigation.returning : null);
  const request = useRef<AbortController | null>(null);
  const selectAll = useRef<HTMLInputElement>(null);
  const loadMore = useRef<HTMLDivElement>(null);
  const lastCheckedIndex = useRef<number | null>(null);
  const immediateReload = useRef(false);
  const [results, setResults] = useState<{ scope: string; skills: Skill[]; total: number; token: string } | null>(initial.current);
  const [selected, setSelected] = useState<string[]>([]);
  const [dismissedDuplicateHint, setDismissedDuplicateHint] = useState(false);
  const [welcome, setWelcome] = useState(() => {
    try { return localStorage.getItem("skillhub-hide-tasks") !== "1"; } catch { return true; }
  });
  const [advanced, setAdvanced] = useState(() => params.has("sourceKey") || params.has("tag") || params.has("hasUpdate"));
  const [expandedTags, setExpandedTags] = useState<Record<string, boolean>>({});
  const [importUnderFilter, setImportUnderFilter] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [batchUpdate, setBatchUpdate] = useState<{ scope: string; progress: BatchUpdateProgress } | null>(null);
  const [batchOutcomes, setBatchOutcomes] = useState<Record<string, BatchUpdateOutcome>>({});
  const [panelBusy, setPanelBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [refreshCount, setRefreshCount] = useState(0);
  const facets = useLibraryFacets(libraryRevision, refresh);
  const [pending, setPending] = useState(!initial.current);
  const [failure, setFailure] = useState<{ scope: string; pageToken: string; message: string } | null>(null);
  const operation = useSkillOperation();
  const { confirm, dialog: confirmDialog } = useConfirm();

  const current = results?.scope === scope ? results : null;
  const display = current ?? results;
  const skills = display?.skills ?? [];
  const duplicateGroups = useMemo(() => {
    const byName = new Map<string, Skill[]>();
    for (const item of skills) {
      const key = item.name.trim().toLocaleLowerCase();
      if (!key) continue;
      const group = byName.get(key);
      if (group) group.push(item);
      else byName.set(key, [item]);
    }
    return Array.from(byName.values()).filter((group) => group.length > 1);
  }, [skills]);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const githubUpdates = useGitHubUpdates(skills.filter((skill) => !!skill.repositoryUrl).map((skill) => skill.id));
  const token = current?.token ?? "";
  const error = failure?.scope === scope ? failure : null;
  const loading = !error && (pending || !current);
  const refreshing = !current && !!results && loading;
  const filteringUpdates = params.get("hasUpdate") === "1";
  const batchProgress = batchUpdate?.scope === scope ? batchUpdate.progress : null;
  const showBatchProgress = batchProgress && (batchProgress.running || !githubCheck.label);

  useEffect(() => {
    if (!batchProgress || batchProgress.running || panel?.kind === "batch-update") return;
    const timer = window.setTimeout(() => setBatchUpdate(null), 4000);
    return () => window.clearTimeout(timer);
  }, [batchProgress, panel?.kind]);

  useEffect(() => {
    if (!filteringUpdates) return;
    const refreshMatches = () => {
      setBatchUpdate((current) => current?.progress.running ? current : null);
      lastCheckedIndex.current = null;
      void load("", new AbortController(), current?.skills.length);
    };
    window.addEventListener("skillhub-library-results-changed", refreshMatches);
    return () => window.removeEventListener("skillhub-library-results-changed", refreshMatches);
  }, [filteringUpdates, scope, current?.skills.length]);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    const saved = refresh === 0 && initial.current?.scope === scope ? initial.current : null;
    const immediate = immediateReload.current;
    immediateReload.current = false;
    let frame = 0;
    const delay = setTimeout(async () => {
      if (!saved || saved.revision !== libraryNavigation.revision) {
        await load("", controller, saved?.skills.length ?? 0);
      }
      if (saved && !controller.signal.aborted) {
        frame = requestAnimationFrame(() => {
          initial.current = null;
          libraryNavigation.returning = null;
          const link = document.getElementById(`skill-link-${saved.skillId}`);
          if (link) window.scrollTo(0, saved.scroll);
          (link ?? document.getElementById("skill-library-heading"))?.focus({ preventScroll: !!link });
        });
      }
    }, saved || filteringUpdates || immediate ? 0 : 140);
    return () => {
      clearTimeout(delay);
      cancelAnimationFrame(frame);
      controller.abort();
      request.current?.abort();
    };
  }, [scope, refresh, libraryRevision]);

  async function load(pageToken: string, controller = new AbortController(), restoreCount = 0) {
    if (request.current !== controller) {
      request.current?.abort();
      request.current = controller;
    }
    setPending(true);
    setFailure(null);
    const { filter } = buildLibraryFilter(params);
    filter.keyword = taskKeyword(filter.keyword);
    let status = 0;
    try {
      const items: Skill[] = [];
      let next = pageToken;
      let total = 0;
      do {
        const result = await listSkills<LibraryPage>({ ...filter, pageToken: next }, {
          signal: controller.signal,
          onResponseMeta: (meta) => { status = meta.status; },
        });
        items.push(...(result.skills ?? []));
        total = result.totalCount ?? 0;
        next = result.nextPageToken ?? "";
      } while (next && items.length < restoreCount && !controller.signal.aborted);
      if (controller.signal.aborted) return;
      if (filter.hasUpdate && !pageToken) {
        const visible = new Set(items.map(({ id }) => id));
        setSelected((previous) => previous.filter((id) => visible.has(id)));
      }
      setResults((previous) => {
        const loaded = pageToken && previous?.scope === scope ? previous.skills : [];
        const ids = new Set(loaded.map(({ id }) => id));
        return { scope, skills: [...loaded, ...items.filter(({ id }) => !ids.has(id))], total, token: next };
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      if (pageToken && status === 400) {
        await load("", new AbortController(), skills.length + filter.pageSize);
        return;
      }
      setFailure({ scope, pageToken, message: message(err) });
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  useEffect(() => {
    const target = loadMore.current;
    if (!target || !token || loading || error) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        observer.disconnect();
        void load(token);
      }
    }, { rootMargin: "200px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [scope, token, loading, error]);

  function updateFilters(next: URLSearchParams) {
    if (next.toString() === scope) return;
    setSelected([]);
    setImportUnderFilter(false);
    lastCheckedIndex.current = null;
    setParams(next, { replace: true });
  }

  function toggleFacetFilter(name: "sourceKey" | "category" | "tag", value: string) {
    updateFilters(toggleFilterValue(params, name, value));
  }

  function reload() {
    invalidateLibraryCache();
    setSelected([]);
    lastCheckedIndex.current = null;
    immediateReload.current = true;
    setPending(true);
    setFailure(null);
    setRefresh((value) => value + 1);
  }

  function closePanel() {
    setPanel(null);
    setPanelBusy(false);
  }

  function imported(result: ImportResult, pendingItems = false) {
    reload();
    if (pendingItems || result.failures?.length) return;
    closePanel();
    const added = result.addedCount ?? 0;
    setImportUnderFilter(added > 0 && Boolean(scope));
    operation.setNotice(`新增 ${added} 项，已有 ${result.existingCount ?? 0} 项。`);
  }

  function handleSelectRow(index: number, skillId: string, event: MouseEvent<HTMLInputElement>) {
    const isSelected = selected.includes(skillId);
    if (event.shiftKey && lastCheckedIndex.current !== null && lastCheckedIndex.current !== index) {
      const start = Math.min(lastCheckedIndex.current, index);
      const end = Math.max(lastCheckedIndex.current, index);
      const rangeIds = skills.slice(start, end + 1).map(({ id }) => id);
      setSelected((prev) => {
        if (isSelected) {
          const remove = new Set(rangeIds);
          return prev.filter((id) => !remove.has(id));
        }
        const next = [...prev];
        for (const id of rangeIds) {
          if (next.length >= MAX_BATCH_SELECT) break;
          if (!next.includes(id)) next.push(id);
        }
        return next;
      });
    } else {
      setSelected((prev) => (isSelected ? prev.filter((id) => id !== skillId) : prev.length >= MAX_BATCH_SELECT ? prev : [...prev, skillId]));
    }
    lastCheckedIndex.current = index;
  }

  async function removeSingle(skill: Skill) {
    const ok = await confirm({
      title: `删除「${skill.name}」？`,
      message: "删除后将同时移除该 Skill 的已保存版本，工作区中已安装的文件不受影响。",
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    setImportUnderFilter(false);
    void operation.run(`delete-${skill.id}`, async () => {
      await deleteSkill({ skillId: skill.id });
      reload();
      operation.setNotice(`已删除「${skill.name}」。`);
    });
  }

  async function removeSelected() {
    const count = selected.length;
    const ok = await confirm({
      title: `删除选中的 ${count} 项 Skill？`,
      message: "删除后将同时移除这些 Skill 的已保存版本，工作区中已安装的文件不受影响。",
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    const targets = [...selected];
    setImportUnderFilter(false);
    void operation.run("batch-delete", async () => {
      await batchDeleteSkills({ skillIds: targets });
      reload();
      operation.setNotice(`已删除 ${targets.length} 项 Skill。`);
    });
  }

  const selectable = skills.slice(0, MAX_BATCH_SELECT);
  const allSelected = selectable.length > 0 && selectable.every(({ id }) => selectedIds.has(id));
  const selectedSkills = skills.filter(({ id }) => selectedIds.has(id));
  const githubSelected = selectedSkills.filter((skill) => !!skill.repositoryUrl);
  const updatableSelected: UpdatableSkillItem[] = selectedSkills
    .map((skill) => ({ skill, update: githubUpdates[skill.id] }))
    .filter((entry): entry is UpdatableSkillItem => hasAvailableUpdate(entry.update));

  async function checkSelectedUpdates() {
    if (githubSelected.length === 0) return;
    const targets = [...githubSelected];
    void operation.run("batch-check-updates", async () => {
      let failed = 0;
      for (const item of targets) {
        try {
          await checkGitHubUpdates({ skillId: item.id });
        } catch {
          failed += 1;
        }
      }
      window.dispatchEvent(new Event("skillhub-update-checked"));
      const succeeded = targets.length - failed;
      if (succeeded === 0) {
        throw new Error(`启动 ${failed} 项 GitHub 更新检查失败，请稍后重试。`);
      }
      operation.setNotice(
        failed > 0
          ? `已启动 ${succeeded} 项 GitHub 更新检查，${failed} 项失败。`
          : `已启动 ${succeeded} 项 GitHub 更新检查，结果将自动刷新。`,
      );
    });
  }

  useEffect(() => {
    if (selectAll.current) selectAll.current.indeterminate = selected.length > 0 && !allSelected;
  }, [selected.length, allSelected, display]);

  const library = scope ? `/?${scope}` : "/";

  const activeSources = new Set(params.getAll("sourceKey"));
  const activeCategories = new Set(params.getAll("category"));
  const activeTags = new Set(params.getAll("tag"));
  const installableSelected = selectedSkills.filter((skill) => skill.defaultVersion?.available);
  const showEmpty = !loading && !error && current !== null && current.skills.length === 0;

  return (
    <main className="page-shell">
      <LibraryToolbar
        welcome={welcome}
        onHideWelcome={() => {
          setWelcome(false);
          try { localStorage.setItem("skillhub-hide-tasks", "1"); } catch { /* 仅本次隐藏 */ }
        }}
        hideFilters={!scope && (showEmpty || (!!error && !skills.length))}
        params={params}
        advanced={advanced}
        onAdvanced={() => setAdvanced(!advanced)}
        facets={facets}
        onChange={updateFilters}
        status={
          <span className="result-count" role="status" title={showBatchProgress ? "本批已保存／待更新" : githubCheck.active ? githubCheck.description : githubCheck.error}>
            {showBatchProgress ? <BatchUpdateCount progress={batchProgress} />
              : !error ? (
                <>
                  {githubCheck.active && <><Loading>{githubCheck.overallLabel}</Loading><span aria-hidden="true">·</span></>}
                  <span>{!githubCheck.active && githubCheck.label ? githubCheck.label
                    : loading ? "正在查找…"
                    : filteringUpdates ? `${current?.total ?? 0} 项待更新` : `共 ${current?.total ?? 0} 项`}</span>
                </>
              )
              : null}
          </span>
        }
        actions={
          <div className="action-row library-import-actions">
            <Popover className="popover-menu library-add" label="添加技能" summary={<>添加技能 <ChevronDown size={14} /></>} closeOnSelect>
              <div className="menu-items">
                <button type="button" onClick={() => setPanel({ kind: "import", source: "file" })}>从文件夹或 ZIP 导入</button>
                <button type="button" onClick={() => setPanel({ kind: "import", source: "github" })}>从 GitHub 链接导入</button>
                <button type="button" onClick={() => setPanel({ kind: "create" })}>新建技能</button>
              </div>
            </Popover>
            <button
              type="button"
              className="secondary toolbar-icon-button"
              disabled={loading}
              aria-busy={loading}
              aria-label={loading ? "刷新中…" : "刷新"}
              title={loading ? "刷新中…" : "刷新"}
              onClick={() => {
                setRefreshCount((count) => count + 1);
                reload();
              }}
            >
              <RefreshCw
                key={refreshCount}
                className={`${refreshCount ? "is-rotating" : ""}${loading ? " is-loading" : ""}`}
                size={15}
                strokeWidth={1.7}
                aria-hidden="true"
              />
            </button>
            <Menu label="更多操作">
              {!welcome && <button type="button" onClick={() => {
                setWelcome(true);
                try { localStorage.removeItem("skillhub-hide-tasks"); } catch { /* 仅本次显示 */ }
              }}>显示常用任务</button>}
              <button type="button" onClick={() => window.dispatchEvent(new Event("skillhub-open-backup"))}>备份与恢复</button>
              <button type="button" onClick={() => setPanel({ kind: "default-library" })}>导入内置技能库</button>
            </Menu>
          </div>
        }
      />

      <OverlayStack>
        {panel?.kind !== "export" && (
          <OperationFeedback
            {...(error?.pageToken && !operation.error && !operation.notice && !operation.savedPath
              ? {
                  error: error.message,
                  dismiss: () => setFailure(null),
                  action: (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void load(error.pageToken)}
                    >
                      重试
                    </button>
                  ),
                }
              : {
                  ...operation,
                  dismiss: () => {
                    setImportUnderFilter(false);
                    operation.dismiss();
                  },
                  action: importUnderFilter && scope && operation.notice ? (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        setImportUnderFilter(false);
                        operation.dismiss();
                        updateFilters(new URLSearchParams());
                      }}
                    >
                      清除筛选查看
                    </button>
                  ) : undefined,
                })}
            floating
          />
        )}
        {!scope && !dismissedDuplicateHint && duplicateGroups.length > 0 && selected.length === 0 && (
          <div className="action-row selection-bar" role="status">
            <span>
              健康度提示：发现 {duplicateGroups.length} 组同名技能（如「{duplicateGroups[0][0].name}」），建议对比并合并冗余条目。
            </span>
            <Link className="text-button" to={`/skills/${duplicateGroups[0][0].id}`}>查看并合并</Link>
            <button type="button" className="text-button" onClick={() => setDismissedDuplicateHint(true)}>忽略</button>
          </div>
        )}
        {selected.length > 0 && (
          <div className="action-row selection-bar" role="group" aria-label="批量操作">
            <span role="status">
              已选 {selected.length} 项{selected.length >= MAX_BATCH_SELECT ? `（上限 ${MAX_BATCH_SELECT} 项）` : ""}
            </span>
            {updatableSelected.length > 0 && (
              <button
                type="button"
                disabled={!!operation.busy}
                onClick={() => {
                  setBatchUpdate(null);
                  const updatableIds = new Set(updatableSelected.map((item) => item.skill.id));
                  const skippedItems: SkippedSkillItem[] = selectedSkills
                    .filter((skill) => !updatableIds.has(skill.id))
                    .map((skill) => {
                      const entry = githubUpdates[skill.id];
                      const reason = !skill.repositoryUrl
                        ? "非 GitHub 来源"
                        : entry?.checkState === "upstream_removed"
                          ? "上游已删除"
                          : entry?.checkError
                            ? "上次检查失败"
                            : "暂无新版本";
                      return { skillId: skill.id, name: skill.name, reason };
                    });
                  setPanel({
                    kind: "batch-update",
                    items: updatableSelected,
                    skippedItems,
                  });
                }}
              >
                {`批量更新 (${updatableSelected.length})`}
              </button>
            )}
            {githubSelected.length > 0 && (
              <button
                type="button"
                className="secondary"
                disabled={!!operation.busy}
                onClick={() => void checkSelectedUpdates()}
              >
                {operation.busy === "batch-check-updates" ? "检查中…" : `批量检查更新 (${githubSelected.length})`}
              </button>
            )}
            {installableSelected.length > 0 && (
              <button
                type="button"
                className="secondary"
                disabled={!!operation.busy}
                onClick={() => {
                  operation.dismiss();
                  setPanel({ kind: "batch-workspace", items: installableSelected });
                }}
              >
                批量添加到助手
              </button>
            )}
            <button type="button" className="secondary" onClick={() => setPanel({ kind: "batch", skills: selectedSkills })}>批量编辑</button>
            <button type="button" className="secondary danger-text" disabled={!!operation.busy} onClick={() => void removeSelected()}>批量删除</button>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setSelected([]);
                lastCheckedIndex.current = null;
                selectAll.current?.focus({ preventScroll: true });
              }}
            >
              清除选择
            </button>
          </div>
        )}
      </OverlayStack>

      <BackToTop />

      {error && !error.pageToken && (
        <LoadError title="无法读取技能库" error={error.message} retry={() => void load("")} stale={!!skills.length} />
      )}

      {showEmpty && (scope ? (
        <PageState kind="search" title="没有匹配的技能" description="换个关键词，或清除筛选查看全部技能。">
          <button type="button" className="secondary" onClick={() => updateFilters(new URLSearchParams())}>清除筛选</button>
          {(params.get("q")?.trim().length ?? 0) >= 2 && (
            <Link to={`/discover?q=${encodeURIComponent(params.get("q")!.trim())}`}>到社区搜索</Link>
          )}
        </PageState>
      ) : (
        <PageState title="技能库还是空的" description="从内置技能开始，或导入已有的技能文件。">
          <button type="button" onClick={() => setPanel({ kind: "default-library" })}>导入内置技能库</button>
          <button type="button" className="text-button" onClick={() => setPanel({ kind: "import", source: "file" })}>导入文件</button>
        </PageState>
      ))}

      {skills.length > 0 && !showEmpty && (
        <table className="data-table library-table" data-advanced={advanced} aria-busy={loading} data-refreshing={refreshing || undefined}>
          <thead>
            <tr>
              <th scope="col">
                <input
                  ref={selectAll}
                  type="checkbox"
                  aria-label={skills.length > MAX_BATCH_SELECT ? `选择前 ${MAX_BATCH_SELECT} 项` : "选择当前已加载条目"}
                  checked={allSelected}
                  onChange={() => {
                    lastCheckedIndex.current = null;
                    setSelected(allSelected ? [] : selectable.map(({ id }) => id));
                  }}
                />
              </th>
              <th scope="col">技能 / 用途</th>
              <th scope="col" className="col-source">来源</th>
              <th scope="col" className="col-category">分类</th>
              <th scope="col" className="col-tags">标签</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            {skills.map((skill, index) => {
              const version = skill.defaultVersion;
              const guide = skillGuide(skill);
              const source = sourceLabel(skill);
              const repoKey = repositorySourceKey(skill.repositoryUrl);
              const url = sourceURL(skill);
              const skillTags = skill.tags ?? [];
              const tagsExpanded = !!expandedTags[skill.id];
              const visibleTags = tagsExpanded ? skillTags : skillTags.slice(0, MAX_VISIBLE_TAGS);
              const hiddenTags = tagsExpanded ? [] : skillTags.slice(MAX_VISIBLE_TAGS);
              const curatedPurpose = skill.purpose?.trim() ?? "";
              const purpose = curatedPurpose || skill.description?.trim() || "";
              const isFallbackPurpose = !curatedPurpose && Boolean(purpose);
              const update = githubUpdates[skill.id];
              const isSelected = selectedIds.has(skill.id);
              const selectionDisabled = selected.length >= MAX_BATCH_SELECT && !isSelected;

              return (
                <tr key={skill.id} className="data-entry" data-selected={isSelected || undefined}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`选择 ${skill.name}`}
                      checked={isSelected}
                      disabled={selectionDisabled}
                      title={selectionDisabled ? `单次最多选择 ${MAX_BATCH_SELECT} 项` : undefined}
                      onChange={() => {}}
                      onClick={(event) => handleSelectRow(index, skill.id, event)}
                    />
                  </td>
                  <td>
                    <div className="entry-headline">
                      <Link
                        id={`skill-link-${skill.id}`}
                        className="entry-title"
                        to={`/skills/${skill.id}`}
                        state={{ library }}
                        onClick={() => {
                          libraryNavigation.returning = { scope, skills, total: display?.total ?? 0, token, scroll: window.scrollY, skillId: skill.id, revision: libraryNavigation.revision };
                        }}
                      >
                        {guide?.title ?? skill.name}
                      </Link>
                      {guide && <span className="skill-original-name">{skill.name}</span>}
                      {skill.repositoryUrl && <SkillUpdateBadge skillId={skill.id} library={library} update={update} />}
                      {batchOutcomes[skill.id]?.status === "failed" && (
                        <Link
                          className="badge is-danger entry-update-badge"
                          to={`/skills/${encodeURIComponent(skill.id)}?tab=versions&githubUpdate=1`}
                          state={{ library }}
                          title={batchOutcomes[skill.id].error || "批量更新失败，点击查看原因"}
                        >
                          更新失败
                        </Link>
                      )}
                      {batchOutcomes[skill.id]?.status === "skipped" && (
                        <span
                          className="badge entry-update-badge"
                          title={batchOutcomes[skill.id].error || "上次批量更新已跳过"}
                        >
                          已跳过
                        </span>
                      )}
                    </div>
                    {purpose && (
                      <span className="entry-summary" data-fallback={isFallbackPurpose || undefined} title={purpose}>
                        {purpose}
                      </span>
                    )}
                    <div className="mobile-meta">
                      <span className="mobile-meta-source">
                        {url ? (
                          <a className="source-external-link" href={url} target="_blank" rel="noreferrer">
                            <span className="source-external-text">{source}</span>
                            <ExternalLink className="inline-icon" size={12} strokeWidth={1.7} aria-hidden="true" />
                          </a>
                        ) : source}
                      </span>
                      {skill.category && (
                        <>
                          <span className="mobile-meta-sep" aria-hidden="true">·</span>
                          <button
                            type="button"
                            className="table-category-button"
                            aria-pressed={activeCategories.has(`c:${skill.category}`)}
                            title={`按分类「${skill.category}」筛选`}
                            onClick={() => toggleFacetFilter("category", `c:${skill.category}`)}
                          >
                            {skill.category}
                          </button>
                        </>
                      )}
                      {visibleTags.length > 0 && (
                        <div className="table-tag-list mobile-meta-tags">
                          {visibleTags.map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              className="table-tag-pill"
                              aria-pressed={activeTags.has(`t:${tag}`)}
                              title={`按标签「${tag}」筛选`}
                              onClick={() => toggleFacetFilter("tag", `t:${tag}`)}
                            >
                              {tag}
                            </button>
                          ))}
                          {hiddenTags.length > 0 && (
                            <button
                              type="button"
                              className="table-tag-pill table-tag-more"
                              title={hiddenTags.join(" · ")}
                              aria-label={`展开其余 ${hiddenTags.length} 个标签`}
                              onClick={() => setExpandedTags((prev) => ({ ...prev, [skill.id]: true }))}
                            >
                              +{hiddenTags.length}
                            </button>
                          )}
                          {tagsExpanded && skillTags.length > MAX_VISIBLE_TAGS && (
                            <button
                              type="button"
                              className="table-tag-pill table-tag-more"
                              aria-label="收起标签"
                              onClick={() => setExpandedTags((prev) => ({ ...prev, [skill.id]: false }))}
                            >
                              收起
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="col-source">
                    {repoKey ? (
                      <div className="action-row source-filter-cell">
                        <button
                          type="button"
                          className="table-category-button"
                          aria-pressed={activeSources.has(repoKey)}
                          title={`按来源「${source}」筛选`}
                          onClick={() => toggleFacetFilter("sourceKey", repoKey)}
                        >
                          <span className="source-external-text">{source}</span>
                        </button>
                        {url && (
                          <a className="source-kind source-external-link" href={url} title={url} aria-label={`打开 ${source}`} target="_blank" rel="noreferrer">
                            <ExternalLink className="inline-icon" size={13} strokeWidth={1.7} aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    ) : url ? (
                      <a className="source-kind source-external-link" href={url} title={url} target="_blank" rel="noreferrer">
                        <span className="source-external-text">{source}</span>
                        <ExternalLink className="inline-icon" size={13} strokeWidth={1.7} aria-hidden="true" />
                      </a>
                    ) : <span className="source-kind">{source}</span>}
                  </td>
                  <td className="col-category">
                    {skill.category ? (
                      <button
                        type="button"
                        className="table-category-button"
                        aria-pressed={activeCategories.has(`c:${skill.category}`)}
                        title={`按分类「${skill.category}」筛选`}
                        onClick={() => toggleFacetFilter("category", `c:${skill.category}`)}
                      >
                        {skill.category}
                      </button>
                    ) : (
                      <span className="table-empty-cell">未分类</span>
                    )}
                  </td>
                  <td className="col-tags">
                    {skillTags.length > 0 ? (
                      <div className="table-tag-list">
                        {visibleTags.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            className="table-tag-pill"
                            aria-pressed={activeTags.has(`t:${tag}`)}
                            title={`按标签「${tag}」筛选`}
                            onClick={() => toggleFacetFilter("tag", `t:${tag}`)}
                          >
                            {tag}
                          </button>
                        ))}
                        {hiddenTags.length > 0 && (
                          <button
                            type="button"
                            className="table-tag-pill table-tag-more"
                            title={hiddenTags.join(" · ")}
                            aria-label={`展开其余 ${hiddenTags.length} 个标签`}
                            onClick={() => setExpandedTags((prev) => ({ ...prev, [skill.id]: true }))}
                          >
                            +{hiddenTags.length}
                          </button>
                        )}
                        {tagsExpanded && skillTags.length > MAX_VISIBLE_TAGS && (
                          <button
                            type="button"
                            className="table-tag-pill table-tag-more"
                            aria-label="收起标签"
                            onClick={() => setExpandedTags((prev) => ({ ...prev, [skill.id]: false }))}
                          >
                            收起
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="table-empty-cell">—</span>
                    )}
                  </td>
                  <td className="row-actions-cell">
                    <div className="row-controls">
                      {version && (version.available ? (
                        <button
                          type="button"
                          className="text-button row-primary-action"
                          disabled={!!operation.busy}
                          onClick={() => { operation.dismiss(); setPanel({ kind: "workspace", skill }); }}
                        >
                          添加到助手
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="text-button row-primary-action"
                          disabled={!!operation.busy}
                          onClick={() => void operation.run(version.id, async () => {
                            await repairVersion({ skillId: skill.id, versionId: version.id });
                            operation.setNotice("版本已补齐，可以导出。");
                            reload();
                          })}
                        >
                          补齐版本
                        </button>
                      ))}
                      <Menu label={`${skill.name} 更多操作`}>
                        <button type="button" onClick={() => setPanel({ kind: "metadata", skill })}>编辑整理信息</button>
                        {version?.available && (
                          <button type="button" onClick={() => { operation.dismiss(); setPanel({ kind: "export", skillId: skill.id, versionId: version.id }); }}>导出默认版本</button>
                        )}
                        <button type="button" className="danger-text" disabled={!!operation.busy} onClick={() => void removeSingle(skill)}>删除</button>
                      </Menu>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {token && (
        <div ref={loadMore} className="load-more">
          {error?.pageToken ? (
            <p className="list-end-note">
              加载更多未完成，
              <button className="text-button" type="button" onClick={() => void load(token)}>点击继续加载</button>
            </p>
          ) : loading && <span role="status"><Loading>正在加载更多（已显示 {skills.length} / {display?.total ?? skills.length} 项）…</Loading></span>}
        </div>
      )}

      {!token && current && current.skills.length > 0 && current.total > LIBRARY_PAGE_SIZE && (
        <p className="list-end-note">已显示全部 {current.total} 项</p>
      )}

      {panel?.kind === "create" && (
        <Dialog title="新建自定义技能" workflow disableClose={panelBusy} onClose={closePanel}>
          <SkillWizard categories={facets.categories ?? []} existingTags={facets.tags ?? []} onBusyChange={setPanelBusy} onComplete={imported} />
        </Dialog>
      )}
      {panel?.kind === "export" && (
        <ExportVersionDialog skillId={panel.skillId} versionId={panel.versionId} operation={operation} onClose={closePanel} />
      )}
      {panel?.kind === "workspace" && (
        <WorkspaceInstall skill={panel.skill} onClose={closePanel} />
      )}
      {panel?.kind === "batch-workspace" && (
        <WorkspaceInstall items={panel.items} onClose={closePanel} />
      )}
      {panel?.kind === "import" && (
        <Dialog title="导入技能" compact disableClose={panelBusy} onClose={closePanel}>
          <div className="form-stack">
            <SegmentedControl
              label="导入来源"
              value={panel.source}
              disabled={panelBusy}
              items={[
                { value: "file", label: "本机文件" },
                { value: "github", label: "GitHub 链接" },
                { value: "archive-url", label: "ZIP 直链" },
                { value: "subscriptions", label: "团队订阅" },
              ]}
              onChange={(source) => setPanel({ ...panel, source })}
            />
            <div hidden={panel.source !== "file"}>
              <UploadIntake categories={facets.categories ?? []} existingTags={facets.tags ?? []} onBusyChange={setPanelBusy} onComplete={imported} />
            </div>
            <div hidden={panel.source !== "github"}>
              <GitHubIntake
                key={panel.initialLink}
                categories={facets.categories ?? []}
                existingTags={facets.tags ?? []}
                initialLink={panel.initialLink}
                onBusyChange={setPanelBusy}
                onComplete={imported}
              />
            </div>
            {panel.source === "archive-url" && (
              <ArchiveUrlIntake categories={facets.categories ?? []} existingTags={facets.tags ?? []} onBusyChange={setPanelBusy} onComplete={imported} />
            )}
            {panel.source === "subscriptions" && (
              <TeamSubscriptions onSelectForImport={(url) => setPanel({ kind: "import", source: "github", initialLink: url })} />
            )}
          </div>
        </Dialog>
      )}
      {panel?.kind === "default-library" && (
        <Dialog title="导入内置默认技能库" compact disableClose={panelBusy} onClose={closePanel}>
          <LibraryBackup
            defaultImport
            onBusyChange={setPanelBusy}
            onImported={(result) => {
              closePanel();
              reload();
              const stats = `内置默认技能库导入完成：新增 ${result.addedCount ?? 0} 项，合并 ${result.mergedCount ?? 0} 项，跳过 ${result.skippedCount ?? 0} 项。`;
              operation.setNotice((result.mergedCount ?? 0) > 0 && result.versions ? `${stats}${mergeSummaryText(result.versions)}` : stats);
            }}
          />
        </Dialog>
      )}
      {panel?.kind === "metadata" && (
        <Dialog title="编辑整理信息" compact disableClose={panelBusy} onClose={closePanel}>
          <SkillMetadata
            skill={panel.skill}
            categories={facets.categories ?? []}
            existingTags={facets.tags ?? []}
            onBusyChange={setPanelBusy}
            onCancel={closePanel}
            onSaved={() => {
              closePanel();
              reload();
              operation.setNotice("整理信息已保存。");
            }}
          />
        </Dialog>
      )}
      {panel?.kind === "batch" && (
        <Dialog title="批量编辑" compact disableClose={panelBusy} onClose={closePanel}>
          <BatchMetadata
            skills={panel.skills}
            categories={facets.categories ?? []}
            existingTags={facets.tags ?? []}
            onBusyChange={setPanelBusy}
            onCancel={closePanel}
            onSaved={() => {
              closePanel();
              reload();
              operation.setNotice(`已更新 ${panel.skills.length} 项 Skill。`);
            }}
          />
        </Dialog>
      )}
      {panel?.kind === "batch-update" && (
        <LibraryBatchUpdateDialog
          items={panel.items}
          skippedCount={panel.skippedItems.length}
          skippedItems={panel.skippedItems}
          progress={batchProgress}
          onProgress={(progress) => setBatchUpdate({ scope, progress })}
          onClose={closePanel}
          onComplete={(updatedCount, madeDefault, outcomes: BatchUpdateOutcome[]) => {
            window.dispatchEvent(new Event("skillhub-update-checked"));
            reload();
            const nextOutcomes: Record<string, BatchUpdateOutcome> = {};
            for (const entry of outcomes) {
              if (entry.status === "failed") nextOutcomes[entry.skillId] = entry;
            }
            for (const item of panel.skippedItems) {
              if (!nextOutcomes[item.skillId]) {
                nextOutcomes[item.skillId] = { skillId: item.skillId, name: item.name, status: "skipped", error: item.reason };
              }
            }
            setBatchOutcomes(nextOutcomes);
            const failedCount = outcomes.filter((item) => item.status === "failed").length;
            const skippedTotal = panel.skippedItems.length;
            if (updatedCount > 0 || failedCount > 0 || skippedTotal > 0) {
              operation.setNotice(
                `批量更新完成：已更新 ${updatedCount} 项${madeDefault && updatedCount > 0 ? "（已设为默认）" : ""}`
                + `${skippedTotal > 0 ? `，跳过 ${skippedTotal} 项` : ""}`
                + `${failedCount > 0 ? `，失败 ${failedCount} 项` : ""}。`,
              );
            }
          }}
        />
      )}
      {confirmDialog}
    </main>
  );
}
