import { BadgeCheck, BarChart3, BookOpen, ChevronRight, Compass, Folder, FolderKanban, Layers3, LibraryBig, Plug, Plus, Settings, Sparkles, Trophy, UserRound, Pencil, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { listUserWorkspaces } from "@/generated/api-client";
import { useI18n } from "@/i18n/context";
import { invalidateLibraryCache } from "./library-api";
import { isDemo, isDesktop } from "@/lib/config";
import { Loading } from "./loading";
import { ThemeToggle } from "./theme-toggle";
import { formatVersionLabel, useAppUpdate } from "./use-app-update";
import { useGitHubLibraryCheck } from "./use-github-library-check";
import { ProjectIcon, projectIconColors } from "./workspace-icons";
import { findUserPreset } from "./workspace-presets";
import {
  discoverPresetWorkspaces,
  fetchWorkspaces,
  persistReplaceWorkspaces,
  readSelectedWorkspace,
  readWorkspaces,
  storageKey,
  writeSelectedWorkspace,
  type UserWorkspaceResult,
  type Workspace,
} from "./workspace-state";

const discoveryLinks = [
  { value: "topics", labelKey: "nav.discoverTopics", href: "/discover?view=topics", icon: Layers3 },
  { value: "official", labelKey: "nav.discoverOfficial", href: "/discover?view=official", icon: BadgeCheck },
] as const;

const loadSettingsDialog = () => import("./settings-dialog");
const SettingsDialog = lazy(loadSettingsDialog);
const DemoBanner = lazy(() => import("@/demo/demo-banner").then((mod) => ({ default: mod.DemoBanner })));

function preloadSettingsDialog() {
  void loadSettingsDialog().catch(() => {});
}

function SettingsDialogFallback({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog?.open) dialog?.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      className="app-dialog settings-dialog settings-dialog-menu"
      aria-label={t("settings.title.menu")}
      onClose={onClose}
      onCancel={(event) => {
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2>{t("settings.title.menu")}</h2>
        <button className="dialog-close" type="button" onClick={onClose} aria-label={t("common.close")}>
          <X size={17} strokeWidth={1.7} aria-hidden="true" />
        </button>
      </div>
      <div className="dialog-body">
        <p role="status"><Loading>{t("settings.loading")}</Loading></p>
      </div>
    </dialog>
  );
}

const projectTitle = isDesktop ? "skillhub" : "skillhub | fino";

export function formatDocumentTitle(page?: string) {
  return page ? `${page} | ${projectTitle}` : projectTitle;
}

function WorkspaceIcon({ item }: { item: Workspace }) {
  if (item.scope === "project" || item.icon?.startsWith("lucide:")) {
    return <span className="workspace-item-icon"><ProjectIcon icon={item.icon} color={item.iconColor} /></span>;
  }
  if (item.icon) return <span className="workspace-item-icon" aria-hidden="true">{item.icon}</span>;
  const preset = findUserPreset(item);
  if (preset) {
    return <img className={`workspace-item-icon${"monochrome" in preset ? " workspace-brand-monochrome" : ""}`} src={preset.icon} alt="" />;
  }
  const Icon = item.id === "user-agents" ? LibraryBig : Folder;
  return <Icon className="workspace-item-icon" size={16} strokeWidth={1.7} aria-hidden="true" />;
}

function ProjectName({ name }: { name: string }) {
  const container = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(0);

  useEffect(() => {
    const measure = () => setOverflow(Math.max(0, (text.current?.scrollWidth || 0) - (container.current?.clientWidth || 0)));
    const observer = new ResizeObserver(measure);
    if (container.current) observer.observe(container.current);
    measure();
    return () => observer.disconnect();
  }, [name]);

  return <span className="project-nav-name" ref={container}><span ref={text} style={{ "--project-overflow": `${overflow}px`, "--project-duration": `${Math.max(3, overflow / 25)}s` } as React.CSSProperties} data-overflow={overflow > 0 || undefined}>{name}</span></span>;
}

export default function AppLayout() {
  const { t } = useI18n();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const [state, setState] = useState(readWorkspaces);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem("skillhub-sidebar-width"));
      return saved >= 160 && saved <= 400 ? saved : 208;
    } catch { return 208; }
  });
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const resizeSidebar = (width: number) => setSidebarWidth(Math.max(160, Math.min(400, window.innerWidth - 320, width)));

  useEffect(() => {
    try { localStorage.setItem("skillhub-sidebar-width", String(sidebarWidth)); } catch { /* Storage may be unavailable. */ }
  }, [sidebarWidth]);
  const draggedProject = useRef<string | null>(null);
  const [draggingProject, setDraggingProject] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null);
  const [storageError, setStorageError] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(true);
  const [userWorkspacesOpen, setUserWorkspacesOpen] = useState(true);
  const [projectWorkspacesOpen, setProjectWorkspacesOpen] = useState(true);
  const [discoverOpen, setDiscoverOpen] = useState(true);
  const previousProjectIds = useRef<Set<string> | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSubview, setSettingsSubview] = useState<"menu" | "usage" | "backup" | "about">("menu");
  const [libraryRevision, setLibraryRevision] = useState(0);
  const appUpdate = useAppUpdate();
  const githubCheck = useGitHubLibraryCheck(pathname === "/" ? search : "");

  useEffect(() => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(preloadSettingsDialog, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(preloadSettingsDialog, 1000);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!isDemo) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify(state));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [state]);

  useEffect(() => {
    if (isDemo) return;
    writeSelectedWorkspace(state.selected);
  }, [state.selected]);

  useEffect(() => {
    const projectIds = state.items.filter((item) => item.scope === "project").map((item) => item.id);
    const previous = previousProjectIds.current;
    previousProjectIds.current = new Set(projectIds);
    if (!previous) return;
    if (projectIds.some((id) => !previous.has(id))) {
      setWorkspaceOpen(true);
      setProjectWorkspacesOpen(true);
    }
  }, [state.items]);

  useEffect(() => {
    if (isDemo) return;
    let activeController = new AbortController();

    async function load(controller: AbortController) {
      try {
        const items = await fetchWorkspaces({ signal: controller.signal });
        if (controller.signal.aborted) return;
        let next = items;
        if (next.length === 0) {
          let discovered: Workspace[] = [];
          try {
            const presets = await listUserWorkspaces<{ workspaces?: UserWorkspaceResult[] }>({}, { signal: controller.signal });
            discovered = discoverPresetWorkspaces(presets.workspaces ?? []);
          } catch {
            discovered = discoverPresetWorkspaces([]);
          }
          if (controller.signal.aborted) return;
          next = await persistReplaceWorkspaces(discovered);
          if (controller.signal.aborted) return;
        }
        const preferred = readSelectedWorkspace();
        setState({
          items: next,
          selected: next.some((item) => item.id === preferred) ? preferred : (next[0]?.id ?? "user-agents"),
          presetsScanned: true,
        });
        setStorageError(false);
      } catch {
        if (!controller.signal.aborted) setStorageError(true);
      }
    }

    void load(activeController);
    const restore = () => {
      activeController.abort();
      activeController = new AbortController();
      void load(activeController);
    };
    window.addEventListener("skillhub-settings-restored", restore);
    return () => {
      activeController.abort();
      window.removeEventListener("skillhub-settings-restored", restore);
    };
  }, []);

  useEffect(() => {
    const openUsage = () => {
      setSettingsSubview("usage");
      setSettingsOpen(true);
    };
    const openBackup = () => {
      setSettingsSubview("backup");
      setSettingsOpen(true);
    };
    window.addEventListener("skillhub-open-usage-settings", openUsage);
    window.addEventListener("skillhub-open-backup", openBackup);
    return () => {
      window.removeEventListener("skillhub-open-usage-settings", openUsage);
      window.removeEventListener("skillhub-open-backup", openBackup);
    };
  }, []);

  useEffect(() => {
    const pageTitle = pathname === "/issues" ? "Issues"
      : pathname === "/console" ? "API Console"
      : pathname === "/mcp" ? t("title.mcp")
      : pathname === "/stats" ? t("title.stats")
      : pathname === "/discover/recommendations" ? t("title.recommendations")
      : pathname === "/discover" ? t("title.discover")
      : pathname.startsWith("/workspace") ? t("title.workspace") : "";
    document.title = formatDocumentTitle(pageTitle);
  }, [pathname, t]);

  const inLibrary = pathname === "/" || pathname.startsWith("/skills/");

  const dragged = state.items.find((entry) => entry.id === draggedProject.current);
  const dragColor = (!dragged?.icon || dragged.icon.startsWith("lucide:")) && projectIconColors.some((color) => color.id === dragged?.iconColor) ? dragged?.iconColor : "default";

  return (
    <div className="desktop-app" style={{ "--sidebar-width": `${sidebarWidth}px` } as React.CSSProperties} data-resizing={resizingSidebar || undefined}>
      <aside className="desktop-sidebar">
        {isDesktop && <div className="desktop-sidebar-titlebar" aria-hidden="true" />}
        <Link className="desktop-brand" to="/" aria-label={t("nav.homeAria")}>
          <img className="desktop-brand-mark" src={`${import.meta.env.BASE_URL}skillhub-mark.svg?v=4`} alt="" width={24} height={24} />
          <span>skillhub</span>
        </Link>
        <nav className="desktop-navigation" aria-label={t("nav.mainAria")}>
          <Link className="desktop-nav-link" to="/" aria-current={inLibrary ? "page" : undefined} title={t("nav.library")}>
            <span className="desktop-nav-icon" aria-hidden="true"><BookOpen size={18} strokeWidth={1.7} /></span>
            <span className="desktop-nav-label">{t("nav.library")}</span>
          </Link>
          <div className="workspace-nav">
            <div className="workspace-nav-heading">
              <NavLink className="desktop-nav-link" to="/discover" title={t("nav.discover")} onClick={() => setDiscoverOpen(true)}>
                <span className="desktop-nav-icon" aria-hidden="true"><Compass size={18} strokeWidth={1.7} /></span>
                <span className="desktop-nav-label">{t("nav.discover")}</span>
              </NavLink>
              <button
                className="workspace-nav-toggle"
                type="button"
                aria-expanded={discoverOpen}
                aria-controls="discover-navigation"
                aria-label={discoverOpen ? t("nav.discoverCollapse") : t("nav.discoverExpand")}
                onClick={() => setDiscoverOpen((open) => !open)}
              >
                <ChevronRight size={16} strokeWidth={1.7} aria-hidden="true" />
              </button>
            </div>
            <div className="workspace-nav-list" id="discover-navigation" hidden={!discoverOpen}>
              <Link
                className="workspace-nav-item"
                to="/discover?board=all-time"
                aria-current={pathname === "/discover" && !new URLSearchParams(search).get("q")?.trim() && !new URLSearchParams(search).get("view") ? "page" : undefined}
              >
                <Trophy className="workspace-nav-item-icon" size={16} strokeWidth={1.7} aria-hidden="true" />
                {t("nav.discoverAllTime")}
              </Link>
              {discoveryLinks.map((item) => (
                <Link className="workspace-nav-item" key={item.href} to={item.href} aria-current={pathname === "/discover" && new URLSearchParams(search).get("view") === item.value ? "page" : undefined}>
                  <item.icon className="workspace-nav-item-icon" size={16} strokeWidth={1.7} aria-hidden="true" />
                  {t(item.labelKey)}
                </Link>
              ))}
              <Link
                className="workspace-nav-item"
                to="/discover/recommendations"
                aria-current={pathname === "/discover/recommendations" ? "page" : undefined}
              >
                <Sparkles className="workspace-nav-item-icon" size={16} strokeWidth={1.7} aria-hidden="true" />
                {t("nav.discoverRecommendations")}
              </Link>
            </div>
          </div>
          <div className="workspace-nav">
            <div className="workspace-nav-heading">
              <NavLink className="desktop-nav-link" to="/workspace" title={t("nav.workspace")} onClick={() => setWorkspaceOpen(true)}>
                <span className="desktop-nav-icon" aria-hidden="true"><FolderKanban size={18} strokeWidth={1.7} /></span>
                <span className="desktop-nav-label">{t("nav.workspace")}</span>
              </NavLink>
              <button
                className="workspace-nav-toggle"
                type="button"
                aria-expanded={workspaceOpen}
                aria-controls="workspace-navigation"
                aria-label={workspaceOpen ? t("nav.workspaceCollapse") : t("nav.workspaceExpand")}
                onClick={() => setWorkspaceOpen((open) => !open)}
              >
                <ChevronRight size={16} strokeWidth={1.7} aria-hidden="true" />
              </button>
            </div>
            <div className="workspace-nav-list" id="workspace-navigation" hidden={!workspaceOpen}>
              <div className="workspace-nav-group">
                <button
                  type="button"
                  className="workspace-nav-group-toggle"
                  aria-expanded={userWorkspacesOpen}
                  aria-controls="user-workspace-navigation"
                  onClick={() => setUserWorkspacesOpen((open) => !open)}
                >
                  <span className="workspace-nav-group-icon" aria-hidden="true">
                    <UserRound size={14} strokeWidth={1.7} />
                    <ChevronRight className="workspace-nav-group-arrow" size={14} strokeWidth={1.7} />
                  </span>
                  {t("nav.userWorkspaces")}
                </button>
                <Link className="workspace-nav-group-add" to="/workspace?add=user" aria-label={t("nav.addUserWorkspace")} title={t("nav.addUserWorkspace")}>
                  <Plus size={16} strokeWidth={1.7} aria-hidden="true" />
                </Link>
              </div>
              <div id="user-workspace-navigation" hidden={!userWorkspacesOpen}>
                {state.items.filter((item) => item.scope === "user").map((item) => (
                  <Link
                    className="workspace-nav-item workspace-nav-child"
                    key={item.id}
                    to="/workspace"
                    title={item.id === "user-agents" && item.name === "共享技能" ? t("workspace.shared") : item.name}
                    aria-current={pathname.startsWith("/workspace") && state.selected === item.id ? "page" : undefined}
                    onClick={() => setState((previous) => ({ ...previous, selected: item.id }))}
                  >
                    <WorkspaceIcon item={item} />
                    {item.id === "user-agents" && item.name === "共享技能" ? t("workspace.shared") : item.name}
                  </Link>
                ))}
              </div>
              <div className="workspace-nav-group">
                <button
                  type="button"
                  className="workspace-nav-group-toggle"
                  aria-expanded={projectWorkspacesOpen}
                  aria-controls="project-workspace-navigation"
                  onClick={() => setProjectWorkspacesOpen((open) => !open)}
                >
                  <span className="workspace-nav-group-icon" aria-hidden="true">
                    <Folder size={14} strokeWidth={1.7} />
                    <ChevronRight className="workspace-nav-group-arrow" size={14} strokeWidth={1.7} />
                  </span>
                  {t("nav.projects")}
                </button>
                <Link className="workspace-nav-group-add" to="/workspace?add=project" aria-label={t("nav.addProject")} title={t("nav.addProject")}>
                  <Plus size={16} strokeWidth={1.7} aria-hidden="true" />
                </Link>
              </div>
              <div id="project-workspace-navigation" hidden={!projectWorkspacesOpen} onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(null);
              }}>
                {state.items.filter((item) => item.scope === "project").map((item) => {
                  const edit = () => { setState((previous) => ({ ...previous, selected: item.id })); navigate(`/workspace?edit=${encodeURIComponent(item.id)}`); };
                  return <div
                    className={`project-nav-row${dropTarget?.id === item.id ? ` project-icon-color-${dragColor}` : ""}`}
                    key={item.id}
                    draggable
                    data-dragging={draggingProject === item.id || undefined}
                    data-drop={dropTarget?.id === item.id ? (dropTarget.after ? "after" : "before") : undefined}
                    onDragStart={(event) => {
                      draggedProject.current = item.id;
                      const preview = document.createElement("div");
                      preview.className = "project-drag-preview";
                      const nameBounds = event.currentTarget.querySelector(".project-nav-name")?.getBoundingClientRect();
                      const sidebarBounds = event.currentTarget.closest(".desktop-sidebar")?.getBoundingClientRect();
                      if (nameBounds && sidebarBounds) preview.style.width = `${sidebarBounds.right - nameBounds.left}px`;
                      const icon = event.currentTarget.querySelector(".workspace-item-icon");
                      if (icon) preview.appendChild(icon.cloneNode(true));
                      const name = document.createElement("span");
                      name.textContent = item.name;
                      preview.appendChild(name);
                      document.body.appendChild(preview);
                      event.dataTransfer.setDragImage(preview, 16, 16);
                      window.setTimeout(() => preview.remove(), 0);
                      setDraggingProject(item.id);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", item.id);
                    }}
                    onDragOver={(event) => {
                      if (!draggedProject.current) return;
                      if (draggedProject.current === item.id) { setDropTarget(null); return; }
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      const bounds = event.currentTarget.getBoundingClientRect();
                      setDropTarget({ id: item.id, after: event.clientY >= bounds.top + bounds.height / 2 });
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const dragged = draggedProject.current;
                      const after = event.clientY >= event.currentTarget.getBoundingClientRect().top + event.currentTarget.offsetHeight / 2;
                      if (dragged && dragged !== item.id) {
                        const projects = state.items.filter((entry) => entry.scope === "project");
                        const source = projects.findIndex((entry) => entry.id === dragged);
                        const target = projects.findIndex((entry) => entry.id === item.id);
                        if (source >= 0 && target >= 0) {
                          const previousItems = state.items;
                          const [moved] = projects.splice(source, 1);
                          projects.splice(target + Number(after), 0, moved);
                          let index = 0;
                          const reordered = state.items.map((entry) => entry.scope === "project" ? projects[index++] : entry);
                          setState((previous) => ({ ...previous, items: reordered }));
                          if (!isDemo) {
                            void persistReplaceWorkspaces(reordered)
                              .then((saved) => {
                                setState((previous) => ({ ...previous, items: saved }));
                                setStorageError(false);
                              })
                              .catch(() => {
                                setState((previous) => ({ ...previous, items: previousItems }));
                                setStorageError(true);
                              });
                          }
                        }
                      }
                      draggedProject.current = null;
                      setDraggingProject(null);
                      setDropTarget(null);
                    }}
                    onDragEnd={() => { draggedProject.current = null; setDraggingProject(null); setDropTarget(null); }}
                  >
                    <Link draggable={false} className="workspace-nav-item workspace-nav-child project-nav-link" to="/workspace" title={item.name} aria-current={pathname.startsWith("/workspace") && state.selected === item.id ? "page" : undefined} onClick={() => setState((previous) => ({ ...previous, selected: item.id }))}>
                      <WorkspaceIcon item={item} /><ProjectName name={item.name} />
                    </Link>
                    <div className="project-nav-actions">
                      <button type="button" draggable={false} onDragStart={(event) => event.preventDefault()} className="project-nav-action" aria-label={t("nav.editProjectAria", { name: item.name })} title={t("nav.editProject")} onClick={edit}><Pencil size={15} aria-hidden="true" /></button>
                    </div>
                  </div>;
                })}
              </div>
            </div>
          </div>
          <NavLink className="desktop-nav-link" to="/stats" title={t("nav.stats")}>
            <span className="desktop-nav-icon" aria-hidden="true"><BarChart3 size={18} strokeWidth={1.7} /></span>
            <span className="desktop-nav-label">{t("nav.stats")}</span>
          </NavLink>
          <NavLink className="desktop-nav-link" to="/mcp" title={t("nav.mcp")}>
            <span className="desktop-nav-icon" aria-hidden="true"><Plug size={18} strokeWidth={1.7} /></span>
            <span className="desktop-nav-label">{t("nav.mcp")}</span>
          </NavLink>
        </nav>
        <nav className="desktop-sidebar-bottom" aria-label={t("nav.settingsAria")}>
          <ThemeToggle />
          <button
            className="desktop-nav-link desktop-nav-button"
            type="button"
            title={appUpdate.hasVisibleUpdate ? t("nav.settingsWithUpdateTitle") : t("nav.settings")}
            aria-label={appUpdate.hasVisibleUpdate ? t("nav.settingsWithUpdateAria") : t("nav.settings")}
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            onPointerEnter={preloadSettingsDialog}
            onFocus={preloadSettingsDialog}
            onClick={() => {
              setSettingsSubview("menu");
              setSettingsOpen(true);
            }}
          >
            <span className="desktop-nav-icon desktop-nav-icon-wrap" aria-hidden="true">
              <Settings size={18} strokeWidth={1.7} />
              {appUpdate.hasVisibleUpdate && <span className="update-dot" aria-hidden="true" />}
            </span>
            <span className="desktop-nav-label">{t("nav.settings")}</span>
            {formatVersionLabel(appUpdate.info?.version) && (
              <span className="sidebar-version-tag" aria-hidden="true">{formatVersionLabel(appUpdate.info?.version)}</span>
            )}
          </button>
        </nav>
        <div
          className="sidebar-resize-handle"
          role="separator"
          aria-label={t("nav.resizeSidebar")}
          aria-orientation="vertical"
          aria-valuemin={160}
          aria-valuemax={400}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            setResizingSidebar(true);
            event.preventDefault();
          }}
          onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) resizeSidebar(event.clientX); }}
          onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); setResizingSidebar(false); }}
          onLostPointerCapture={() => setResizingSidebar(false)}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              resizeSidebar(sidebarWidth + (event.key === "ArrowLeft" ? -10 : 10));
            }
          }}
        />
      </aside>
      <div className="desktop-content">
        {isDesktop && <div className="desktop-content-titlebar" aria-hidden="true" />}
        {isDemo && <Suspense fallback={null}><DemoBanner /></Suspense>}
        <Outlet context={{ state, setState, storageError, libraryRevision, githubCheck }} />
      </div>
      {settingsOpen && (
        <Suspense
          fallback={
            <SettingsDialogFallback
              onClose={() => {
                setSettingsOpen(false);
                setSettingsSubview("menu");
              }}
            />
          }
        >
          <SettingsDialog
            appUpdate={appUpdate}
            githubCheck={githubCheck}
            initialSubview={settingsSubview}
            onClose={() => {
              setSettingsOpen(false);
              setSettingsSubview("menu");
            }}
            onImported={() => {
              invalidateLibraryCache();
              setLibraryRevision((revision) => revision + 1);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
