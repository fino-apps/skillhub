import { t } from "@/i18n";
import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { getWorkspaceSkill, listUserWorkspaces } from "@/generated/api-client";
import { formatDocumentTitle } from "./app-layout";
import { localCandidate, message } from "./library-api";
import { Loading } from "./loading";
import SkillContent from "./skill-content";
import SkillDescription from "./skill-description";
import { usageExample } from "./skill-guide";
import { CopyButton, LoadError, Tabs } from "./skill-ui";
import { useDetailTabScroll } from "./use-detail-tab-scroll";
import WorkspaceImport from "./workspace-import";
import WorkspaceLink from "./workspace-link";
import { defaults, workspaceDirectories, type WorkspaceContext } from "./workspace-state";
import { projectRootOf } from "./recommendation-prompt";

type WorkspaceSkill = { name: string; description?: string; files?: string[] };
type UserWorkspace = { id: string; path: string; missing?: boolean; error?: string };

export default function WorkspaceSkillDetail() {
  const { state, setState, libraryRevision } = useOutletContext<WorkspaceContext>();
  const [params, setParams] = useSearchParams();
  const workspaceId = params.get("workspace") ?? "";
  const relative = params.get("path") ?? "";
  const requestedRoot = params.get("root") ?? "";
  const workspace = state.items.find((item) => item.id === workspaceId);
  const [directory, setDirectory] = useState("");
  const importDirectories = useMemo(() => [directory], [directory]);
  const [skill, setSkill] = useState<WorkspaceSkill | null>(null);
  const [error, setError] = useState("");
  const [collecting, setCollecting] = useState(false);
  const [revision, setRevision] = useState(0);
  const [contentRevision, setContentRevision] = useState(0);
  const [retry, setRetry] = useState(0);
  const linkTab = params.get("tab") === "versions";
  const saveTabScroll = useDetailTabScroll(linkTab);

  useEffect(() => {
    if (skill?.name) document.title = formatDocumentTitle(skill.name);
  }, [skill?.name]);

  useEffect(() => {
    if (workspace && state.selected !== workspace.id) setState((current) => ({ ...current, selected: workspace.id }));
  }, [workspace, state.selected, setState]);

  useEffect(() => {
    const controller = new AbortController();
    setDirectory("");
    setSkill(null);
    setError("");
    const isAntigravityPluginPath = (() => {
      if (!workspace?.path || !relative.startsWith("/") || relative.includes("\\")) return false;
      const parts = relative.split("/");
      if (parts.some((part) => part === "..")) return false;
      const normalizedRoot = workspace.path.replace(/\/+$/, "");
      if (!normalizedRoot.endsWith("/.gemini/config/skills")) return false;
      const pluginsRoot = normalizedRoot.slice(0, -"/skills".length) + "/plugins/";
      return relative.startsWith(pluginsRoot);
    })();
    const isValidRelative = Boolean(
      relative &&
      !relative.startsWith("/") &&
      !relative.includes("\\") &&
      !relative.split("/").some((part) => part === ".." || part === ""),
    );
    if (!workspace || (requestedRoot && workspace.path && !workspaceDirectories(workspace).includes(requestedRoot)) || (!isValidRelative && !isAntigravityPluginPath)) {
      setError(t("remaining.invalid.workspace.or.skill.path.return"));
      return () => controller.abort();
    }
    const load = async () => {
      let root = requestedRoot || workspace.path;
      if (!workspace.path && defaults.some((item) => item.id === workspace.id)) {
        const response = await listUserWorkspaces<{ workspaces?: UserWorkspace[] }>({ sharedOnly: true }, { signal: controller.signal });
        const found = response.workspaces?.find((item) => item.id === workspace.id);
        if (!found || found.missing || found.error) throw new Error(found?.error || t("remaining.skill.directory.does.not.exist"));
        if (requestedRoot && requestedRoot !== found.path) throw new Error(t("remaining.the.workspace.directory.changed.return.and"));
        root = found.path;
      }
      if (!root) throw new Error(t("remaining.workspace.directory.is.not.configured"));
      const fullPath = localCandidate(root, relative);
      const response = await getWorkspaceSkill<WorkspaceSkill>({ directory: fullPath }, { signal: controller.signal });
      if (!controller.signal.aborted) { setDirectory(fullPath); setSkill(response); }
    };
    void load().catch((err) => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [workspace?.id, workspace?.path, requestedRoot, relative, retry]);

  useEffect(() => {
    if (!directory || !revision) return;
    const controller = new AbortController();
    void getWorkspaceSkill<WorkspaceSkill>({ directory }, { signal: controller.signal })
      .then(setSkill, (err) => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [directory, revision]);

  function switchTab(next: "content" | "versions") {
    const toVersions = next === "versions";
    if (toVersions === linkTab) return;
    saveTabScroll();
    const updated = new URLSearchParams(params);
    if (toVersions) updated.set("tab", "versions");
    else updated.delete("tab");
    setParams(updated, { replace: true });
  }

  const description = skill?.description?.trim() ?? "";
  const example = skill ? usageExample(skill.name, undefined, workspace?.id) : "";
  const project = workspace?.scope === "project" ? { name: workspace.name, path: projectRootOf(workspace) } : undefined;
  const scope = workspace?.scope === "user" ? t("remaining.user") : t("remaining.project");
  const skillInfo = (
    <section className="page-detail-sidebar" aria-label={t("remaining.skill.information")}>
      <h2>{t("remaining.skill.information")}</h2>
      <dl className="detail-facts">
        <dt className="detail-fact-primary">{t("remaining.workspace")}</dt>
        <dd className="detail-fact-primary">{workspace?.name || t("remaining.workspace")} <span className="badge">{scope}</span></dd>
        <dt>{t("remaining.skill.directory")}</dt>
        <dd><code>{directory}</code></dd>
        {skill?.files && (
          <>
            <dt className={skill.files.length > 0 ? "skill-fact-file-count" : undefined}>{t("content.files")}</dt>
            <dd className={skill.files.length > 0 ? "skill-fact-file-count" : undefined}>{t("workspace.filesCount", { count: skill.files.length })}</dd>
          </>
        )}
      </dl>
    </section>
  );

  return (
    <main className="page-detail-shell">
      <Link className="detail-back" to="/workspace">
        <ArrowLeft size={14} strokeWidth={1.7} aria-hidden="true" /> {workspace?.name || t("remaining.workspace")}
      </Link>
      {error && <LoadError title={t("remaining.unable.to.load.installed.skill")} error={error} retry={() => setRetry((value) => value + 1)} stale={!!skill} />}
      {!skill && !error && <p role="status" className="empty-state"><Loading>{t("common.loading")}</Loading></p>}
      {skill && (
        <>
          <div className="page-detail-heading">
            <div className="detail-identity">
              <h1>{skill.name}</h1>
              {description && <SkillDescription key={description} description={description} />}
            </div>
          </div>
          {!linkTab && (
            <div className="skill-example">
              <div>{example}</div>
              <CopyButton value={example} label={t("remaining.copy.example")} withIcon />
            </div>
          )}
          {!linkTab && (
            <div className="detail-compact-meta" aria-label={t("remaining.current.skill.information")}>
              <span>{workspace?.name || t("remaining.workspace")} · {scope}</span>
            </div>
          )}
          <Tabs
            label={t("remaining.skill.details")}
            value={linkTab ? "versions" : "content"}
            items={[{ value: "content", label: t("remaining.content") }, { value: "versions", label: t("detail.colVersion") }]}
            onChange={switchTab}
          />
          <div className={`detail-layout${linkTab ? " has-sidebar" : ""}`}>
            <div className="detail-main">
              <div hidden={linkTab}>
                <SkillContent key={`${directory}:${contentRevision}`} skillId="" versionId="" available description={description} workspaceDirectory={directory} sidebar={skillInfo} />
              </div>
              <div hidden={!linkTab}>
                <WorkspaceLink
                  project={project}
                  directory={directory}
                  revision={revision + libraryRevision}
                  onCollect={() => setCollecting(true)}
                  onUpdated={() => { setRevision((value) => value + 1); setContentRevision((value) => value + 1); }}
                />
              </div>
            </div>
            {linkTab && <aside className="detail-aside">{skillInfo}</aside>}
          </div>
          {collecting && <WorkspaceImport project={project} directories={importDirectories} onClose={() => setCollecting(false)} onComplete={() => setRevision((value) => value + 1)} />}
        </>
      )}
    </main>
  );
}
