import { ChevronDown, ExternalLink, RefreshCw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { batchDeleteSkills, checkGitHubUpdates, deleteSkill, listSkills, repairVersion } from "@/generated/api-client";
import { useI18n } from "@/i18n/context";
import { useLibraryFacets } from "./use-library-facets";
import ArchiveUrlIntake from "./archive-url-intake";
import GitHubIntake from "./github-intake";
import SkillWizard from "./skill-wizard";
import TeamSubscriptions from "./team-subscriptions";
import { useGitHubUpdates, type GitHubUpdate } from "./github-update";
import { invalidateLibraryCache, libraryNavigation, message, repositorySourceKey, localizedSourceName, sourceLabel, sourceURL, type Facets, type ImportResult, type LibraryPage, type Skill } from "./library-api";
import { buildLibraryFilter, LIBRARY_PAGE_SIZE, readFilterSelection, setFilterSelection, toggleFilterValue } from "./library-filter";
import LibraryBackup from "./library-backup";
import { Loading } from "./loading";
import { BatchUpdateCount, LibraryBatchUpdateDialog, type BatchUpdateOutcome, type BatchUpdateProgress, type SkippedSkillItem, type UpdatableSkillItem } from "./library-batch-update";
import { UploadIntake } from "./local-intake";
import { mergeSummaryText } from "./skill-merge";
import SkillMetadata, { BatchMetadata } from "./skill-metadata";
import { BackToTop, PageState, Dialog, ExportVersionDialog, LoadError, Menu, OperationFeedback, OverlayStack, Popover, SearchInput, SegmentedControl, useConfirm, useSkillOperation } from "./skill-ui";
import { commonTasks, localizedGuideTitle, showGuideOriginalName, skillGuide, taskKeyword } from "./skill-guide";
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
  const { t } = useI18n();
  if (!update) return null;
  const upstreamRemoved = update.checkState === "upstream_removed";
  const failed = upstreamRemoved || !!(update.checkError || update.saveError);
  if (!failed && update.state !== "available" && update.state !== "saved") return null;

  const label = upstreamRemoved
    ? t("library.badge.upstreamRemoved")
    : update.checkError
      ? t("library.badge.checkFailed")
      : update.saveError
        ? t("library.badge.saveFailed")
        : update.state === "available"
          ? t("library.badge.hasUpdate")
          : t("library.badge.savedPending");
  const badgeClass = failed ? "badge is-danger entry-update-badge" : update.state === "available" ? "badge is-accent entry-update-badge" : "badge entry-update-badge";
  const destination = failed
    ? "&githubUpdate=1"
    : update.state === "available"
      ? "&update=1"
      : update.matchingVersionId
        ? `&version=${encodeURIComponent(update.matchingVersionId)}`
        : "";
  const title = upstreamRemoved
    ? t("library.badge.upstreamRemovedTitle")
    : update.checkError || update.saveError || (update.state === "available" ? t("library.badge.viewRemoteUpdate") : t("library.badge.viewSavedUpdate"));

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
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const needle = search.trim().toLocaleLowerCase();
  const matches = options.filter(({ label }) => label.toLocaleLowerCase().includes(needle));
  const display = selected.length === 0
    ? t("library.filter.all", { name })
    : selected.length === 1
      ? options.find((option) => option.value === selected[0])?.label ?? t("library.filter.selected", { name })
      : t("library.filter.count", { name, count: selected.length });

  return (
    <Popover
      className={`filter-popover${selected.length > 0 ? " has-filters" : ""}`}
      label={t("library.filter.label", { name, display })}
      summary={<span className="filter-facet-text">{display}</span>}
      onOpenChange={(open) => {
        if (!open) setSearch("");
      }}
    >
      <div className="popover-panel">
        <SearchInput label={t("library.filter.search", { name })} placeholder={t("library.filter.search", { name })} value={search} onChange={setSearch} />
        <div className="popover-panel-bar">
          <span>{selected.length > 0 ? t("library.filter.selectedOfTotal", { selected: selected.length, total: options.length }) : t("library.filter.total", { total: options.length })}</span>
          {selected.length > 0 && <button type="button" className="text-button" onClick={() => onChange([])}>{t("library.filter.reset")}</button>}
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
        {!matches.length && <p>{t("library.filter.noMatch", { name })}</p>}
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
  const { t } = useI18n();
  const query = params.get("q") ?? "";
  const sourceOptions: FilterOption[] = (facets.sourceOptions ?? []).map((option) => ({ value: option.key, label: option.label }));
  const sources = readFilterSelection(params, "sourceKey");
  const categories = readFilterSelection(params, "category");
  const tags = readFilterSelection(params, "tag");
  const hasUpdate = params.get("hasUpdate") === "1";
  const categoryValues = Array.from(new Set([...(facets.categories ?? []), ...categories.map((value) => value.slice(2))])).filter(Boolean);
  const categoryOptions: FilterOption[] = [{ value: "c:", label: t("library.filter.uncategorized") }, ...categoryValues.map((value) => ({ value: `c:${value}`, label: value }))];
  const tagValues = Array.from(new Set([...(facets.tags ?? []), ...tags.map((value) => value.slice(2))])).filter(Boolean);
  const tagOptions: FilterOption[] = [{ value: "t:", label: t("library.filter.untagged") }, ...tagValues.map((value) => ({ value: `t:${value}`, label: value }))];

  for (const value of sources) {
    if (!sourceOptions.some((option) => option.value === value)) sourceOptions.push({ value, label: t("library.filter.selectedSource") });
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
        <h1 id="skill-library-heading" className="page-heading" tabIndex={-1}>{t("library.heading")}</h1>
        {actions}
      </div>
      {welcome && !hideFilters && !params.size && (
        <div className="library-intro">
          <div className="library-intro-heading">
            <p>{t("library.intro.text")}</p>
            <button type="button" className="text-button" aria-label={t("library.intro.hideAria")} onClick={onHideWelcome}><X size={15} aria-hidden="true" /></button>
          </div>
          <div className="action-row">
            {commonTasks.map(({ title }, index) => {
              const label = t((["library.task.pptx", "library.task.xlsx", "library.task.pdf", "library.task.report", "library.task.meeting"] as const)[index]);
              return <button type="button" className="secondary" key={title} onClick={() => set("q", label)}>{label}</button>;
            })}
          </div>
        </div>
      )}
      <div hidden={hideFilters} className="filter-bar library-filters" data-advanced={advanced}>
        <SearchInput name="q" label={t("library.filter.searchLabel")} placeholder={t("library.filter.searchPlaceholder")} value={query} onChange={(value) => set("q", value)} shortcut />
        <div className="filter-facets" role="group" aria-label={t("library.filter.groupAria")}>
          {advanced && <LibraryFilter name={t("library.filter.source")} options={sourceOptions} selected={sources} onChange={(values) => setSelection("sourceKey", values, sourceOptions)} />}
          <LibraryFilter name={t("library.filter.category")} options={categoryOptions} selected={categories} onChange={(values) => setSelection("category", values, categoryOptions)} />
          {advanced && <LibraryFilter name={t("library.filter.tag")} options={tagOptions} selected={tags} onChange={(values) => setSelection("tag", values, tagOptions)} />}
        </div>
        <button type="button" className="secondary library-filter-toggle" aria-expanded={advanced} onClick={onAdvanced}>
          {advanced ? t("library.filter.collapse") : hasUpdate ? t("library.filter.moreWithUpdate") : sources.length > 0 ? t("library.filter.moreWithSource", { count: sources.length }) : t("library.filter.more")}
        </button>
        {advanced && <button
          type="button"
          className="secondary library-filter-toggle"
          aria-pressed={hasUpdate}
          onClick={() => set("hasUpdate", hasUpdate ? "" : "1")}
        >
          {t("library.badge.hasUpdate")}
        </button>}
        <div className="filter-bar-status">
          {status}
          {params.size > 0 && (
            <button type="button" className="text-button" onClick={() => onChange(new URLSearchParams())}>{t("library.filter.clear")}</button>
          )}
        </div>
      </div>
    </>
  );
}

export default function HomePage() {
  const { t, locale } = useI18n();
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
    operation.setNotice(t("library.notice.imported", { added, existing: result.existingCount ?? 0 }));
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
      title: t("library.confirm.deleteTitle", { name: skill.name }),
      message: t("library.confirm.deleteMessage"),
      confirmLabel: t("library.actions.delete"),
      danger: true,
    });
    if (!ok) return;
    setImportUnderFilter(false);
    void operation.run(`delete-${skill.id}`, async () => {
      await deleteSkill({ skillId: skill.id });
      reload();
      operation.setNotice(t("library.notice.deleted", { name: skill.name }));
    });
  }

  async function removeSelected() {
    const count = selected.length;
    const ok = await confirm({
      title: t("library.confirm.batchDeleteTitle", { count }),
      message: t("library.confirm.batchDeleteMessage"),
      confirmLabel: t("library.actions.delete"),
      danger: true,
    });
    if (!ok) return;
    const targets = [...selected];
    setImportUnderFilter(false);
    void operation.run("batch-delete", async () => {
      await batchDeleteSkills({ skillIds: targets });
      reload();
      operation.setNotice(t("library.notice.batchDeleted", { count: targets.length }));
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
        throw new Error(t("library.batch.checkStartFailed", { failed }));
      }
      operation.setNotice(
        failed > 0
          ? t("library.batch.checkStartedPartial", { succeeded, failed })
          : t("library.batch.checkStarted", { succeeded }),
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
          <span className="result-count" role="status" title={showBatchProgress ? t("library.status.batchTitle") : githubCheck.active ? githubCheck.description : githubCheck.error}>
            {showBatchProgress ? <BatchUpdateCount progress={batchProgress} />
              : !error ? (
                <>
                  {githubCheck.active && <><Loading>{githubCheck.overallLabel}</Loading><span aria-hidden="true">·</span></>}
                  <span>{!githubCheck.active && githubCheck.label ? githubCheck.label
                    : loading ? t("library.status.searching")
                    : filteringUpdates ? t("library.status.pendingUpdates", { count: current?.total ?? 0 }) : t("library.status.total", { count: current?.total ?? 0 })}</span>
                </>
              )
              : null}
          </span>
        }
        actions={
          <div className="action-row library-import-actions">
            <Popover className="popover-menu library-add" label={t("library.actions.add")} summary={<>{t("library.actions.add")} <ChevronDown size={14} /></>} closeOnSelect>
              <div className="menu-items">
                <button type="button" onClick={() => setPanel({ kind: "import", source: "file" })}>{t("library.actions.importFile")}</button>
                <button type="button" onClick={() => setPanel({ kind: "import", source: "github" })}>{t("library.actions.importGitHub")}</button>
                <button type="button" onClick={() => setPanel({ kind: "create" })}>{t("library.actions.create")}</button>
              </div>
            </Popover>
            <button
              type="button"
              className="secondary toolbar-icon-button"
              disabled={loading}
              aria-busy={loading}
              aria-label={loading ? t("library.actions.refreshing") : t("library.actions.refresh")}
              title={loading ? t("library.actions.refreshing") : t("library.actions.refresh")}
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
            <Menu label={t("library.actions.more")}>
              {!welcome && <button type="button" onClick={() => {
                setWelcome(true);
                try { localStorage.removeItem("skillhub-hide-tasks"); } catch { /* 仅本次显示 */ }
              }}>{t("library.actions.showTasks")}</button>}
              <button type="button" onClick={() => window.dispatchEvent(new Event("skillhub-open-backup"))}>{t("library.actions.backup")}</button>
              <button type="button" onClick={() => setPanel({ kind: "default-library" })}>{t("library.actions.importDefault")}</button>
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
                      {t("common.retry")}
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
                      {t("library.actions.clearAndView")}
                    </button>
                  ) : undefined,
                })}
            floating
          />
        )}
        {!scope && !dismissedDuplicateHint && duplicateGroups.length > 0 && selected.length === 0 && (
          <div className="action-row selection-bar" role="status">
            <span>
              {t("library.duplicate.hint", { count: duplicateGroups.length, name: duplicateGroups[0][0].name })}
            </span>
            <Link className="text-button" to={`/skills/${duplicateGroups[0][0].id}`}>{t("library.duplicate.review")}</Link>
            <button type="button" className="text-button" onClick={() => setDismissedDuplicateHint(true)}>{t("library.duplicate.dismiss")}</button>
          </div>
        )}
        {selected.length > 0 && (
          <div className="action-row selection-bar" role="group" aria-label={t("library.batch.aria")}>
            <span role="status">
              {t("library.batch.selected", { count: selected.length })}{selected.length >= MAX_BATCH_SELECT ? t("library.batch.selectedLimit", { limit: MAX_BATCH_SELECT }) : ""}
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
                        ? t("library.batch.skipNotGitHub")
                        : entry?.checkState === "upstream_removed"
                          ? t("library.batch.skipUpstreamRemoved")
                          : entry?.checkError
                            ? t("library.batch.skipCheckFailed")
                            : t("library.batch.skipNoUpdate");
                      return { skillId: skill.id, name: skill.name, reason };
                    });
                  setPanel({
                    kind: "batch-update",
                    items: updatableSelected,
                    skippedItems,
                  });
                }}
              >
                {t("library.batch.update", { count: updatableSelected.length })}
              </button>
            )}
            {githubSelected.length > 0 && (
              <button
                type="button"
                className="secondary"
                disabled={!!operation.busy}
                onClick={() => void checkSelectedUpdates()}
              >
                {operation.busy === "batch-check-updates" ? t("library.batch.checking") : t("library.batch.checkUpdates", { count: githubSelected.length })}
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
                {t("library.batch.addToAssistant")}
              </button>
            )}
            <button type="button" className="secondary" onClick={() => setPanel({ kind: "batch", skills: selectedSkills })}>{t("library.batch.edit")}</button>
            <button type="button" className="secondary danger-text" disabled={!!operation.busy} onClick={() => void removeSelected()}>{t("library.batch.delete")}</button>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setSelected([]);
                lastCheckedIndex.current = null;
                selectAll.current?.focus({ preventScroll: true });
              }}
            >
              {t("library.batch.clear")}
            </button>
          </div>
        )}
      </OverlayStack>

      <BackToTop />

      {error && !error.pageToken && (
        <LoadError title={t("library.error.loadFailed")} error={error.message} retry={() => void load("")} stale={!!skills.length} />
      )}

      {showEmpty && (scope ? (
        <PageState kind="search" title={t("library.empty.filteredTitle")} description={t("library.empty.filteredDesc")}>
          <button type="button" className="secondary" onClick={() => updateFilters(new URLSearchParams())}>{t("library.filter.clear")}</button>
          {(params.get("q")?.trim().length ?? 0) >= 2 && (
            <Link to={`/discover?q=${encodeURIComponent(params.get("q")!.trim())}`}>{t("library.actions.searchCommunity")}</Link>
          )}
        </PageState>
      ) : (
        <PageState title={t("library.empty.title")} description={t("library.empty.desc")}>
          <button type="button" onClick={() => setPanel({ kind: "default-library" })}>{t("library.actions.importDefault")}</button>
          <button type="button" className="text-button" onClick={() => setPanel({ kind: "import", source: "file" })}>{t("library.actions.importFileShort")}</button>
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
                  aria-label={skills.length > MAX_BATCH_SELECT ? t("library.table.selectFirst", { limit: MAX_BATCH_SELECT }) : t("library.table.selectLoaded")}
                  checked={allSelected}
                  onChange={() => {
                    lastCheckedIndex.current = null;
                    setSelected(allSelected ? [] : selectable.map(({ id }) => id));
                  }}
                />
              </th>
              <th scope="col">{t("library.table.colSkill")}</th>
              <th scope="col" className="col-source">{t("library.table.colSource")}</th>
              <th scope="col" className="col-category">{t("library.table.colCategory")}</th>
              <th scope="col" className="col-tags">{t("library.table.colTags")}</th>
              <th scope="col">{t("library.table.colActions")}</th>
            </tr>
          </thead>
          <tbody>
            {skills.map((skill, index) => {
              const version = skill.defaultVersion;
              const guide = skillGuide(skill);
              const source = localizedSourceName(sourceLabel(skill));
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
                      aria-label={t("library.table.selectSkill", { name: skill.name })}
                      checked={isSelected}
                      disabled={selectionDisabled}
                      title={selectionDisabled ? t("library.table.selectLimitTitle", { limit: MAX_BATCH_SELECT }) : undefined}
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
                        {localizedGuideTitle(guide, skill.name, locale)}
                      </Link>
                      {showGuideOriginalName(guide, locale) && <span className="skill-original-name">{skill.name}</span>}
                      {skill.repositoryUrl && <SkillUpdateBadge skillId={skill.id} library={library} update={update} />}
                      {batchOutcomes[skill.id]?.status === "failed" && (
                        <Link
                          className="badge is-danger entry-update-badge"
                          to={`/skills/${encodeURIComponent(skill.id)}?tab=versions&githubUpdate=1`}
                          state={{ library }}
                          title={batchOutcomes[skill.id].error || t("library.batch.outcomeFailedTitle")}
                        >
                          {t("library.batch.outcomeFailed")}
                        </Link>
                      )}
                      {batchOutcomes[skill.id]?.status === "skipped" && (
                        <span
                          className="badge entry-update-badge"
                          title={batchOutcomes[skill.id].error || t("library.batch.outcomeSkippedTitle")}
                        >
                          {t("library.batch.outcomeSkipped")}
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
                            title={t("library.table.filterCategory", { value: skill.category })}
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
                              title={t("library.table.filterTag", { value: tag })}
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
                              aria-label={t("library.table.expandTags", { count: hiddenTags.length })}
                              onClick={() => setExpandedTags((prev) => ({ ...prev, [skill.id]: true }))}
                            >
                              +{hiddenTags.length}
                            </button>
                          )}
                          {tagsExpanded && skillTags.length > MAX_VISIBLE_TAGS && (
                            <button
                              type="button"
                              className="table-tag-pill table-tag-more"
                              aria-label={t("library.table.collapseTags")}
                              onClick={() => setExpandedTags((prev) => ({ ...prev, [skill.id]: false }))}
                            >
                              {t("library.table.collapse")}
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
                          title={t("library.table.filterSource", { value: source })}
                          onClick={() => toggleFacetFilter("sourceKey", repoKey)}
                        >
                          <span className="source-external-text">{source}</span>
                        </button>
                        {url && (
                          <a className="source-kind source-external-link" href={url} title={url} aria-label={t("library.table.openSource", { source })} target="_blank" rel="noreferrer">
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
                        title={t("library.table.filterCategory", { value: skill.category })}
                        onClick={() => toggleFacetFilter("category", `c:${skill.category}`)}
                      >
                        {skill.category}
                      </button>
                    ) : (
                      <span className="table-empty-cell">{t("library.filter.uncategorized")}</span>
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
                            title={t("library.table.filterTag", { value: tag })}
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
                            aria-label={t("library.table.expandTags", { count: hiddenTags.length })}
                            onClick={() => setExpandedTags((prev) => ({ ...prev, [skill.id]: true }))}
                          >
                            +{hiddenTags.length}
                          </button>
                        )}
                        {tagsExpanded && skillTags.length > MAX_VISIBLE_TAGS && (
                          <button
                            type="button"
                            className="table-tag-pill table-tag-more"
                            aria-label={t("library.table.collapseTags")}
                            onClick={() => setExpandedTags((prev) => ({ ...prev, [skill.id]: false }))}
                          >
                            {t("library.table.collapse")}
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
                          {t("library.actions.addToAssistant")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="text-button row-primary-action"
                          disabled={!!operation.busy}
                          onClick={() => void operation.run(version.id, async () => {
                            await repairVersion({ skillId: skill.id, versionId: version.id });
                            operation.setNotice(t("library.notice.repaired"));
                            reload();
                          })}
                        >
                          {t("library.actions.repairVersion")}
                        </button>
                      ))}
                      <Menu label={t("library.actions.moreForSkill", { name: skill.name })}>
                        <button type="button" onClick={() => setPanel({ kind: "metadata", skill })}>{t("library.actions.editMetadata")}</button>
                        {version?.available && (
                          <button type="button" onClick={() => { operation.dismiss(); setPanel({ kind: "export", skillId: skill.id, versionId: version.id }); }}>{t("library.actions.exportDefault")}</button>
                        )}
                        <button type="button" className="danger-text" disabled={!!operation.busy} onClick={() => void removeSingle(skill)}>{t("library.actions.delete")}</button>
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
              {t("library.list.loadMoreFailed")}
              <button className="text-button" type="button" onClick={() => void load(token)}>{t("library.actions.loadMoreContinue")}</button>
            </p>
          ) : loading && <span role="status"><Loading>{t("library.list.loadingMore", { shown: skills.length, total: display?.total ?? skills.length })}</Loading></span>}
        </div>
      )}

      {!token && current && current.skills.length > 0 && current.total > LIBRARY_PAGE_SIZE && (
        <p className="list-end-note">{t("library.list.shownAll", { total: current.total })}</p>
      )}

      {panel?.kind === "create" && (
        <Dialog title={t("library.dialog.createTitle")} workflow disableClose={panelBusy} onClose={closePanel}>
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
        <Dialog title={t("library.dialog.importTitle")} compact disableClose={panelBusy} onClose={closePanel}>
          <div className="form-stack">
            <SegmentedControl
              label={t("library.dialog.importSource")}
              value={panel.source}
              disabled={panelBusy}
              items={[
                { value: "file", label: t("library.dialog.sourceFile") },
                { value: "github", label: t("library.dialog.sourceGitHub") },
                { value: "archive-url", label: t("library.dialog.sourceArchiveUrl") },
                { value: "subscriptions", label: t("library.dialog.sourceSubscriptions") },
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
        <Dialog title={t("library.dialog.defaultTitle")} compact disableClose={panelBusy} onClose={closePanel}>
          <LibraryBackup
            defaultImport
            onBusyChange={setPanelBusy}
            onImported={(result) => {
              closePanel();
              reload();
              const stats = t("library.notice.defaultImported", {
                added: result.addedCount ?? 0,
                merged: result.mergedCount ?? 0,
                skipped: result.skippedCount ?? 0,
              });
              operation.setNotice((result.mergedCount ?? 0) > 0 && result.versions ? `${stats}${mergeSummaryText(result.versions)}` : stats);
            }}
          />
        </Dialog>
      )}
      {panel?.kind === "metadata" && (
        <Dialog title={t("library.dialog.metadataTitle")} compact disableClose={panelBusy} onClose={closePanel}>
          <SkillMetadata
            skill={panel.skill}
            categories={facets.categories ?? []}
            existingTags={facets.tags ?? []}
            onBusyChange={setPanelBusy}
            onCancel={closePanel}
            onSaved={() => {
              closePanel();
              reload();
              operation.setNotice(t("library.notice.metadataSaved"));
            }}
          />
        </Dialog>
      )}
      {panel?.kind === "batch" && (
        <Dialog title={t("library.dialog.batchTitle")} compact disableClose={panelBusy} onClose={closePanel}>
          <BatchMetadata
            skills={panel.skills}
            categories={facets.categories ?? []}
            existingTags={facets.tags ?? []}
            onBusyChange={setPanelBusy}
            onCancel={closePanel}
            onSaved={() => {
              closePanel();
              reload();
              operation.setNotice(t("library.notice.batchUpdated", { count: panel.skills.length }));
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
                t("library.batch.updateDone", { updated: updatedCount })
                + (madeDefault && updatedCount > 0 ? t("library.batch.madeDefaultSuffix") : "")
                + (skippedTotal > 0 ? t("library.batch.skippedSuffix", { count: skippedTotal }) : "")
                + (failedCount > 0 ? t("library.batch.failedSuffix", { count: failedCount }) : "")
                + "。",
              );
            }
          }}
        />
      )}
      {confirmDialog}
    </main>
  );
}
