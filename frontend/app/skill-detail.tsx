import { ArrowLeft } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { checkArchiveUrlUpdate, commitArchiveUrl, deleteSkill, deleteVersion, getSkill, repairVersion, setDefaultVersion, syncSkillName } from "@/generated/api-client";
import { useI18n } from "@/i18n/context";
import { useLibraryFacets } from "./use-library-facets";
import { formatDocumentTitle } from "./app-layout";
import ComparePanel, { VersionCompare } from "./compare-panel";
import GitHubIntake from "./github-intake";
import GitHubSourceBind from "./github-source-bind";
import { GitHubUpdateAction, type GitHubUpdate } from "./github-update";
import { fetchAllVersions, isWebURL, invalidateLibraryCache, message, localizedSourceName, sourceLabel, sourceNames, sourceURL, type Skill } from "./library-api";
import { Loading } from "./loading";
import { UploadIntake } from "./local-intake";
import SkillContent from "./skill-content";
import SkillDescription from "./skill-description";
import SkillMerge, { mergeSummaryText } from "./skill-merge";
import SkillMetadata from "./skill-metadata";
import { CopyButton, Dialog, ExportVersionDialog, Failure, LoadError, Menu, OperationFeedback, OverlayStack, PageState, SegmentedControl, Tabs, useConfirm, useSkillOperation } from "./skill-ui";
import { shortVersion, versionDigest, versionLabel, versionTitle, type SkillVersion } from "./skill-version";
import { useDetailTabScroll } from "./use-detail-tab-scroll";
import { localizedGuideTitle, showGuideOriginalName, skillGuide } from "./skill-guide";
import { WorkspaceInstall } from "./workspace-install";

const VersionPanel = lazy(() => import("./version-panel"));

type Panel =
  | { kind: "metadata" | "compare" | "merge" | "workspace" | "bind-github" | "sync-name" | "repo-skills" }
  | { kind: "export" | "version-compare"; version: SkillVersion }
  | { kind: "update-saved"; version: SkillVersion; madeDefault: boolean }
  | { kind: "update"; source: "github" | "folder"; candidate?: GitHubUpdate };

export default function SkillDetail() {
  const { skillId = "" } = useParams();
  return <Detail key={skillId} skillId={skillId} />;
}

function Detail({ skillId }: { skillId: string }) {
  const { locale, t } = useI18n();
  const { libraryRevision } = useOutletContext<{ libraryRevision: number }>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const hasBackTo = typeof location.state?.backTo === "string" && location.state.backTo.startsWith("/") && !location.state.backTo.startsWith("//");
  const back = hasBackTo ? location.state.backTo : typeof location.state?.library === "string" && location.state.library.startsWith("/?") ? location.state.library : "/";
  const backLabel = hasBackTo && typeof location.state?.backLabel === "string" && location.state.backLabel.trim() ? location.state.backLabel : t("detail.backDefault");
  const [skill, setSkill] = useState<Skill | null>(null);
  const [versions, setVersions] = useState<SkillVersion[]>([]);
  const [refresh, setRefresh] = useState(0);
  const { categories = [], tags: availableTags = [] } = useLibraryFacets(libraryRevision, refresh);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [panelBusy, setPanelBusy] = useState(false);
  const operation = useSkillOperation();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const mergeNotice = typeof location.state?.mergeNotice === "string" ? location.state.mergeNotice : "";
  const setNotice = operation.setNotice;

  useEffect(() => {
    if (skill && params.get("update") === "1") {
      setPanel({ kind: "update", source: "github", candidate: { skillId, policy: "follow", sourceRef: location.state?.updateRef || "", state: "available", commitSha: location.state?.updateCommit } });
      const next = new URLSearchParams(params);
      next.delete("update");
      setParams(next, { replace: true, state: location.state });
    }
  }, [skill, skillId, params, setParams, location.state]);

  useEffect(() => {
    if (skill?.name) document.title = formatDocumentTitle(skill.name);
  }, [skill?.name]);

  useEffect(() => {
    if (mergeNotice) setNotice(mergeNotice);
  }, [mergeNotice, setNotice]);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void Promise.all([getSkill<{ skill: Skill }>({ skillId }, { signal: controller.signal }), fetchAllVersions(skillId, controller.signal)])
      .then(([result, versionList]) => {
        if (controller.signal.aborted) return;
        setSkill(result.skill);
        setVersions(versionList);
      }, (err) => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [skillId, refresh, libraryRevision]);

  function reload() {
    invalidateLibraryCache();
    setRefresh((value) => value + 1);
  }

  function closePanel() {
    setPanel(null);
    setPanelBusy(false);
  }

  function saved() {
    closePanel();
    reload();
  }

  function routeValue(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: true, state: location.state });
  }

  const view = versions.find((item) => item.id === params.get("version")) ?? skill?.defaultVersion;
  const historical = view && view.id !== skill?.defaultVersion?.id;
  const versionsTab = params.get("tab") === "versions";
  const saveTabScroll = useDetailTabScroll(versionsTab);
  const busy = !!operation.busy;
  const updateSource = skill?.repositoryUrl ? "github" : "folder";
  const canCompare = versions.some((version) => version.available);
  const guide = skill ? skillGuide(skill) ?? undefined : undefined;
  const purpose = skill?.purpose?.trim() ?? "";
  const description = skill?.description?.trim() ?? "";

  function repair(version: SkillVersion) {
    void operation.run(version.id, async () => {
      await repairVersion({ skillId, versionId: version.id });
      operation.setNotice(t("detail.notice.repaired"));
      reload();
    });
  }

  function makeDefault(version: SkillVersion) {
    void operation.run(version.id, async () => {
      await setDefaultVersion({ skillId, versionId: version.id });
      routeValue("version", "");
      operation.setNotice(t("detail.notice.defaultSwitched"));
      reload();
    });
  }

  async function removeVersion(version: SkillVersion) {
    const ok = await confirm({
      title: t("detail.confirm.deleteVersionTitle", { version: versionTitle(version, versions) }),
      message: t("detail.confirm.deleteVersionMessage"),
      confirmLabel: t("detail.delete"),
      danger: true,
    });
    if (!ok) return;
    void operation.run(version.id, async () => {
      await deleteVersion({ skillId, versionId: version.id });
      if (view?.id === version.id) routeValue("version", "");
      reload();
    });
  }

  async function removeSkill(name: string) {
    const ok = await confirm({
      title: t("detail.confirm.deleteSkillTitle", { name }),
      message: t("detail.confirm.deleteSkillMessage"),
      confirmLabel: t("detail.delete"),
      danger: true,
    });
    if (!ok) return;
    void operation.run(skillId, async () => {
      await deleteSkill({ skillId });
      invalidateLibraryCache();
      navigate(back);
    });
  }

  const url = skill && sourceURL(skill);
  const repository = skill?.repositoryUrl?.trim() ?? "";
  const versionRepository = view?.upstreamRepository || (view?.commitSha ? repository : "");
  const versionPath = view?.upstreamRepository ? view.upstreamPath : view?.commitSha ? skill?.repositoryPath : "";
  const commit = view?.upstreamCommit || view?.commitSha || "";
  const showRepository = repository && repository !== url;
  const showVersionSource = versionRepository && (versionRepository !== repository || (versionPath || "") !== (skill?.repositoryPath || ""));
  const hasAdditionalFacts = skill?.contributionProjects?.length || showRepository || skill?.repositoryPath || skill?.localPath
    || showVersionSource || commit || skill?.category || skill?.tags?.length || skill?.importKind || skill?.notes || view?.createTime;
  const versionSkillName = skill?.defaultVersion?.name?.trim() ?? "";
  const hasNameMismatch = Boolean(skill && versionSkillName && versionSkillName !== skill.name.trim());
  const versionsSearch = new URLSearchParams(params);
  versionsSearch.set("tab", "versions");

  const skillInfo = skill && (
    <section className={`page-detail-sidebar${hasAdditionalFacts ? "" : " is-primary-only"}`} aria-label={t("detail.infoAria")}>
      <div className="detail-sidebar-heading">
        <h2>{t("detail.infoTitle")}</h2>
        <button type="button" className="text-button" onClick={() => setPanel({ kind: "metadata" })}>{t("detail.edit")}</button>
      </div>
      <dl className="detail-facts">
        {skill.category && (
          <>
            <dt>{t("detail.category")}</dt>
            <dd><Link to={`/?${new URLSearchParams({ category: `c:${skill.category}` })}`}>{skill.category}</Link></dd>
          </>
        )}
        {skill.tags && skill.tags.length > 0 && (
          <>
            <dt>{t("detail.tags")}</dt>
            <dd className="skill-tag-list">
              {skill.tags.map((tag) => (
                <Link key={tag} to={`/?${new URLSearchParams({ tag: `t:${tag}` })}`}>{tag}</Link>
              ))}
            </dd>
          </>
        )}
        {skill.notes && <><dt>{t("detail.notes")}</dt><dd className="skill-fact-notes">{skill.notes}</dd></>}
      </dl>
      <details className="disclosure">
        <summary>{t("detail.sourceSummary")}</summary>
        <dl className="detail-facts">
          {view && (
            <>
              <dt className="detail-fact-primary">{t("detail.currentVersion")}</dt>
              <dd className="detail-fact-primary skill-current-version">
                <span className="skill-version-identity">
                  <code title={versionDigest(view)}>{shortVersion(view, versions)}</code>
                  {versionDigest(view) && <span className="skill-version-type">{t("detail.contentDigest")}</span>}
                </span>
                <span className={`badge${view.id === skill.defaultVersion?.id ? " is-ok" : ""}`}>
                  {view.id === skill.defaultVersion?.id ? t("detail.defaultVersion") : t("detail.historyVersion")}
                </span>
              </dd>
            </>
          )}
          <dt className="detail-fact-primary">{t("detail.source")}</dt>
          <dd className="detail-fact-primary">
            {url ? <a href={url} target="_blank" rel="noreferrer">{localizedSourceName(sourceLabel(skill))}</a> : localizedSourceName(sourceLabel(skill))}
          </dd>
          {!!skill.contributionProjects?.length && (
            <>
              <dt>{t("detail.contributionProjects")}</dt>
              <dd>
                <details>
                  <summary>{skill.contributionProjects.map((project) => project.name).join("、")}</summary>
                  {skill.contributionProjects.map((project) => <p key={project.path}>{project.name} · <code>{project.path}</code></p>)}
                </details>
              </dd>
            </>
          )}
          {skill.importKind && sourceNames[skill.importKind] && <><dt>{t("detail.importKind")}</dt><dd><span className="badge">{localizedSourceName(sourceNames[skill.importKind])}</span></dd></>}
          {view?.createTime && <><dt>{t("detail.versionCreated")}</dt><dd><time dateTime={view.createTime}>{versionLabel(view)}</time></dd></>}
          {showRepository && (
            <>
              <dt>{t("detail.boundRepo")}</dt>
              <dd>{isWebURL(repository) ? <a href={repository} target="_blank" rel="noreferrer">{repository.replace(/^https?:\/\//i, "")}</a> : repository}</dd>
            </>
          )}
          {skill.repositoryPath && <><dt>{t("detail.repoPath")}</dt><dd><code>{skill.repositoryPath}</code></dd></>}
          {skill.localPath && <><dt>{t("detail.boundPath")}</dt><dd><code>{skill.localPath}</code></dd></>}
          {showVersionSource && (
            <>
              <dt>{t("detail.versionSource")}</dt>
              <dd>
                {isWebURL(versionRepository) ? <a href={versionRepository} target="_blank" rel="noreferrer">{versionRepository.replace(/^https?:\/\//i, "")}</a> : versionRepository}
                {versionPath && <code> · {versionPath}</code>}
              </dd>
            </>
          )}
          {commit && (
            <>
              <dt>Git Commit</dt>
              <dd className="detail-inline-value">
                <code className="git-commit" title={commit}>{commit.length > 12 ? commit.slice(0, 12) : commit}</code>
                <CopyButton value={commit} label={t("detail.copy")} errorMessage={t("detail.copyFailed")} />
              </dd>
            </>
          )}
        </dl>
      </details>
    </section>
  );

  return (
    <main className="page-detail-shell">
      <Link className="detail-back" to={back}>
        <ArrowLeft size={14} strokeWidth={1.7} aria-hidden="true" /> {backLabel}
      </Link>
      {error && <LoadError title={t("detail.loadFailed")} error={error} retry={reload} stale={!!skill} />}
      {!skill && !error && <p role="status" className="empty-state"><Loading>{t("detail.loading")}</Loading></p>}
      {skill && (
        <>
          <div className="page-detail-heading">
            <div className="detail-identity">
              <h1>{localizedGuideTitle(guide, skill.name, locale)} {showGuideOriginalName(guide, locale) && <span className="skill-original-name">{skill.name}</span>}</h1>
              {purpose ? <p className="detail-purpose">{purpose}</p> : description && <SkillDescription key={description} description={description} />}
              {purpose && description && description !== purpose && (
                <details className="skill-description-details">
                  <summary>{t("detail.originalDesc")}</summary>
                  <p>{description}</p>
                </details>
              )}
            </div>
            <div className="action-row">
              <button type="button" disabled={busy || !skill.defaultVersion?.available} onClick={() => { operation.dismiss(); setPanel({ kind: "workspace" }); }}>
                {historical ? t("detail.addDefaultToAssistant") : t("detail.addToAssistant")}
              </button>
              {view && !view.available && <button type="button" className="secondary" disabled={busy} onClick={() => repair(view)}>{t("detail.repairVersion")}</button>}
              <Menu label={t("detail.moreActions")}>
                {skill.defaultVersion?.available && (
                  <button type="button" disabled={busy} onClick={() => {
                    if (!skill.defaultVersion) return;
                    operation.dismiss();
                    setPanel({ kind: "export", version: skill.defaultVersion });
                  }}>{t("detail.exportDefault")}</button>
                )}
                <button type="button" disabled={busy} onClick={() => setPanel({ kind: "bind-github" })}>
                  {skill.repositoryUrl ? t("detail.changeGitHub") : t("detail.bindGitHub")}
                </button>
                <button type="button" disabled={busy} onClick={() => setPanel({ kind: "merge" })}>{t("detail.merge")}</button>
                <hr />
                <button type="button" className="danger-text" disabled={busy} onClick={() => void removeSkill(skill.name)}>{t("detail.deleteSkill")}</button>
              </Menu>
            </div>
          </div>

          {hasNameMismatch && (
            <div className="skill-history-bar" role="status">
              <span>{t("detail.nameMismatch", { versionName: versionSkillName, skillName: skill.name })}</span>
              <button type="button" className="text-button" onClick={() => setPanel({ kind: "sync-name" })}>{t("detail.syncName")}</button>
            </div>
          )}
          {!versionsTab && historical && (
            <div className="skill-history-bar">
              <span>{t("detail.viewingHistory", { version: versionTitle(view, versions) })}</span>
              {view.available && skill.defaultVersion?.available && (
                <button type="button" className="text-button" onClick={() => setPanel({ kind: "version-compare", version: view })}>{t("detail.viewDiff")}</button>
              )}
              {skill.defaultVersion && <button type="button" className="text-button" onClick={() => routeValue("version", "")}>{t("detail.backToDefault")}</button>}
            </div>
          )}
          {panel?.kind !== "export" && (
            <OverlayStack><OperationFeedback {...operation} floating /></OverlayStack>
          )}

          {!versionsTab && (
            <div className="detail-compact-meta" aria-label={t("detail.compactInfoAria")}>
              {view && !historical && (
                <span className="detail-compact-version">
                  <span className={`badge${view.id === skill.defaultVersion?.id ? " is-ok" : ""}`}>
                    {view.id === skill.defaultVersion?.id ? t("detail.defaultVersion") : t("detail.historyVersion")}
                  </span>
                  <Link className="version-content-link" to={{ search: versionsSearch.toString() }} state={location.state} title={versionDigest(view)}>
                    {versionLabel(view)}
                  </Link>
                </span>
              )}
              <span>{url ? <a href={url} target="_blank" rel="noreferrer">{localizedSourceName(sourceLabel(skill))}</a> : localizedSourceName(sourceLabel(skill))}</span>
            </div>
          )}

          <Tabs
            label={t("detail.tabsAria")}
            value={versionsTab ? "versions" : "content"}
            items={[
              { value: "content", label: t("detail.tabContent") },
              {
                value: "versions",
                label: versions.length > 0 ? <>{t("detail.tabVersions")}<span className="tab-count">{versions.length}</span></> : t("detail.tabVersions"),
              },
            ]}
            onChange={(next) => {
              const toVersions = next === "versions";
              if (toVersions === versionsTab) return;
              saveTabScroll();
              routeValue("tab", toVersions ? "versions" : "");
            }}
          />

          <div className={`detail-layout${versionsTab ? " has-sidebar" : ""}`}>
            <div className="detail-main">
              <div hidden={versionsTab}>
                {view
                  ? <SkillContent key={view.id} skillId={skillId} versionId={view.id} available={!!view.available} description={description} sidebar={skillInfo} />
                  : (
                    <>
                      {versions.length ? (
                        <PageState title={t("detail.noDefaultTitle")} description={t("detail.noDefaultDesc")}>
                          <button type="button" className="secondary" onClick={() => routeValue("tab", "versions")}>{t("detail.viewVersions")}</button>
                        </PageState>
                      ) : (
                        <PageState title={t("detail.noFilesTitle")} description={t("detail.noFilesDesc")}>
                          <button type="button" disabled={busy} onClick={() => setPanel({ kind: "update", source: updateSource })}>{t("detail.importNewVersion")}</button>
                        </PageState>
                      )}
                      {skillInfo}
                    </>
                  )}
              </div>
              {versionsTab && (
                <section className="section-panel" aria-label={t("detail.versionsAria")}>
                  <div className="section-heading">
                    <div><h2>{t("detail.versionsTitle")}</h2></div>
                    <div className="action-row">
                      <button type="button" className="secondary" onClick={() => setPanel({ kind: "update", source: updateSource })}>{t("detail.importNewVersion")}</button>
                      {updateSource === "github" && (
                        <GitHubUpdateAction
                          skillId={skillId}
                          revision={refresh}
                          openOnLoad={params.get("githubUpdate") === "1"}
                          onOpened={() => routeValue("githubUpdate", "")}
                          onChangeSource={() => setPanel({ kind: "bind-github" })}
                          onBrowseRepo={skill.repositoryUrl ? () => setPanel({ kind: "repo-skills" }) : undefined}
                          onOpen={(candidate) => {
                            if (candidate.state === "saved" && candidate.matchingVersionId) {
                              const next = new URLSearchParams(params);
                              next.delete("tab");
                              next.set("version", candidate.matchingVersionId);
                              setParams(next, { replace: true, state: location.state });
                            } else {
                              setPanel({ kind: "update", source: "github", candidate });
                            }
                          }}
                        />
                      )}
                      {skill.archiveUrl && (
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => void operation.run("archive-check", async () => {
                            const check = await checkArchiveUrlUpdate<{
                              state: string;
                              uploadId?: string;
                              skills?: { path?: string }[];
                              etag?: string;
                              lastModified?: string;
                              message?: string;
                            }>({ skillId });
                            if (check.state === "current") {
                              operation.setNotice(check.message || t("detail.notice.archiveCurrent"));
                              return;
                            }
                            if (check.state === "error" || !check.uploadId || !check.skills || check.skills.length !== 1) {
                              throw new Error(check.message || t("detail.error.archiveCheck"));
                            }
                            const targetPath = check.skills[0].path ?? "";
                            await commitArchiveUrl({
                              uploadId: check.uploadId,
                              archiveUrl: skill.archiveUrl,
                              targetSkillId: skillId,
                              skillPaths: [targetPath],
                              makeDefault: true,
                              etag: check.etag || "",
                              lastModified: check.lastModified || "",
                            });
                            operation.setNotice(t("detail.notice.archiveUpdated"));
                            reload();
                          })}
                        >
                          {operation.busy === "archive-check" ? t("detail.checking") : t("detail.checkArchive")}
                        </button>
                      )}
                      {canCompare && (
                        <button type="button" className="text-button" disabled={busy} onClick={() => setPanel({ kind: "compare" })}>{t("detail.customCompare")}</button>
                      )}
                    </div>
                  </div>
                  {versions.length > 0 && <p className="hint">{t("detail.versionsHint")}</p>}
                  <div className="version-table">
                    {versions.length === 0 && <PageState title={t("detail.noVersionsTitle")} description={t("detail.noVersionsDesc")} />}
                    {versions.length > 0 && (
                      <>
                        <div className="version-columns" aria-hidden="true">
                          <span>{t("detail.colVersion")}</span><span>{t("detail.colCreated")}</span><span>{t("detail.colActions")}</span>
                        </div>
                        <ul className="version-list">
                          {versions.map((version) => {
                            const isDefault = skill.defaultVersion?.id === version.id;
                            const contentParams = new URLSearchParams(params);
                            contentParams.delete("tab");
                            contentParams.set("version", version.id);
                            return (
                              <li key={version.id}>
                                <div className="version-info">
                                  <div className="version-title">
                                    <Link className="version-content-link" to={{ search: contentParams.toString() }} state={location.state} title={versionDigest(version)} aria-current={view?.id === version.id ? "true" : undefined}>
                                      <code>{shortVersion(version, versions)}</code>
                                    </Link>
                                    {versionDigest(version) && <span className="skill-version-type">{t("detail.contentDigest")}</span>}
                                    {isDefault && <span className="badge is-ok">{t("detail.defaultVersion")}</span>}
                                    {view?.id === version.id && !isDefault && <span className="badge">{t("detail.viewing")}</span>}
                                    {!version.available && <span className="badge">{t("detail.incomplete")}</span>}
                                  </div>
                                  {version.notes && <p>{version.notes}</p>}
                                </div>
                                <time className="version-time" dateTime={version.createTime}>{versionLabel(version)}</time>
                                <div className="version-row-actions">
                                  {isDefault ? (
                                    version.available ? (
                                      <button type="button" className="text-button" disabled={busy} onClick={() => { operation.dismiss(); setPanel({ kind: "export", version }); }}>
                                        {t("detail.export")}
                                      </button>
                                    ) : (
                                      <button type="button" className="text-button" disabled={busy} onClick={() => repair(version)}>
                                        {t("detail.repairVersion")}
                                      </button>
                                    )
                                  ) : (
                                    <>
                                      {version.available && skill.defaultVersion?.available && (
                                        <button type="button" className="text-button" aria-label={t("detail.compareWithDefault", { version: shortVersion(version, versions) })} disabled={busy} onClick={() => setPanel({ kind: "version-compare", version })}>
                                          {t("detail.viewDiff")}
                                        </button>
                                      )}
                                      <Menu label={t("detail.versionMoreAria", { version: shortVersion(version, versions) })}>
                                        {version.available && <button type="button" disabled={busy} onClick={() => makeDefault(version)}>{t("detail.setDefault")}</button>}
                                        {version.available && <button type="button" disabled={busy} onClick={() => { operation.dismiss(); setPanel({ kind: "export", version }); }}>{t("detail.export")}</button>}
                                        {!version.available && <button type="button" disabled={busy} onClick={() => repair(version)}>{t("detail.repairVersion")}</button>}
                                        <button type="button" className="danger-text" disabled={busy} onClick={() => void removeVersion(version)}>{t("detail.delete")}</button>
                                      </Menu>
                                    </>
                                  )}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </>
                    )}
                  </div>
                </section>
              )}
            </div>
            {versionsTab && <aside className="detail-aside">{skillInfo}</aside>}
          </div>

          {panel?.kind === "metadata" && (
            <Dialog title={t("detail.dialog.metadataTitle")} compact disableClose={panelBusy} onClose={closePanel}>
              <SkillMetadata skill={skill} categories={categories} existingTags={availableTags} onBusyChange={setPanelBusy} onCancel={closePanel} onSaved={saved} />
            </Dialog>
          )}
          {panel?.kind === "repo-skills" && skill.repositoryUrl && (
            <Dialog title={t("detail.dialog.repoSkillsTitle")} compact disableClose={panelBusy} onClose={closePanel}>
              <GitHubIntake
                categories={categories}
                existingTags={availableTags}
                initialLink={skill.repositoryUrl}
                onBusyChange={setPanelBusy}
                onComplete={(result) => {
                  const added = result.addedCount ?? 0;
                  const existing = result.existingCount ?? 0;
                  if (added > 0 || existing > 0) {
                    operation.setNotice(
                      t("detail.notice.repoImported", { added })
                      + (existing > 0 ? t("detail.notice.repoExistingSuffix", { existing }) : "")
                      + "。",
                    );
                    reload();
                  }
                  if (!result.failures?.length) closePanel();
                }}
              />
            </Dialog>
          )}
          {panel?.kind === "bind-github" && (
            <Dialog title={skill.repositoryUrl ? t("detail.changeGitHub") : t("detail.bindGitHub")} compact disableClose={panelBusy} onClose={closePanel}>
              <GitHubSourceBind
                skill={skill}
                onBusyChange={setPanelBusy}
                onCancel={closePanel}
                onSaved={() => {
                  saved();
                  operation.setNotice(t("detail.notice.githubBound"));
                }}
              />
            </Dialog>
          )}
          {panel?.kind === "merge" && (
            <Dialog title={t("detail.merge")} compact disableClose={panelBusy} onClose={closePanel}>
              <SkillMerge
                skill={skill}
                onBusyChange={setPanelBusy}
                onCancel={closePanel}
                onMerged={(targetId, summary) => {
                  invalidateLibraryCache();
                  navigate(`/skills/${targetId}`, { replace: true, state: { library: back, mergeNotice: `${t("detail.notice.merged")}${mergeSummaryText(summary)}` } });
                }}
              />
            </Dialog>
          )}
          {panel?.kind === "export" && (
            <ExportVersionDialog skillId={skillId} versionId={panel.version.id} operation={operation} onClose={closePanel} />
          )}
          {panel?.kind === "workspace" && skill.defaultVersion && (
            <WorkspaceInstall skill={skill} onClose={closePanel} />
          )}
          {panel?.kind === "update" && (
            <Dialog title={panel.candidate ? t("detail.dialog.viewUpdateTitle") : t("detail.dialog.importVersionTitle")} workflow disableClose={panelBusy} onClose={closePanel}>
              <VersionImport
                skill={skill}
                source={panel.source}
                candidate={panel.candidate}
                onBusyChange={setPanelBusy}
                onClose={closePanel}
                onSaved={(version, madeDefault) => {
                  if (version && panel.candidate) {
                    reload();
                    setPanel({ kind: "update-saved", version, madeDefault: !!madeDefault });
                    setPanelBusy(false);
                  } else {
                    if (madeDefault) routeValue("version", "");
                    else if (version) routeValue("version", version.id);
                    saved();
                    operation.setNotice(madeDefault ? t("detail.notice.versionSavedDefault") : t("detail.notice.versionSaved"));
                  }
                }}
                onChanged={reload}
              />
            </Dialog>
          )}
          {panel?.kind === "sync-name" && hasNameMismatch && (
            <Dialog title={t("detail.dialog.syncNameTitle")} compact disableClose={panelBusy} onClose={closePanel}>
              <SyncSkillNameForm
                skill={skill}
                nextName={versionSkillName}
                onBusyChange={setPanelBusy}
                onCancel={closePanel}
                onSynced={(result, renamedWorkspaces) => {
                  saved();
                  const renamed = result.renamedDirectories?.length ?? 0;
                  const skipped = result.skippedDirectories?.length ?? 0;
                  const parts = [t("detail.notice.nameSynced", { name: result.skill.name })];
                  if (renamedWorkspaces) {
                    if (renamed > 0) parts.push(t("detail.notice.renamedWorkspaces", { count: renamed }));
                    if (skipped > 0) parts.push(t("detail.notice.skippedWorkspaces", { count: skipped }));
                  }
                  operation.setNotice(parts.join(""));
                }}
              />
            </Dialog>
          )}
          {panel?.kind === "update-saved" && (
            <Dialog title={t("detail.dialog.versionSavedTitle")} compact onClose={closePanel}>
              <div className="form-stack">
                <p role="status">{panel.madeDefault ? t("detail.notice.versionSavedDefault") : t("detail.notice.versionSaved")}</p>
                <div className="dialog-actions">
                  <button type="button" className="secondary" onClick={closePanel}>{t("common.close")}</button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = new URLSearchParams(params);
                      next.delete("tab");
                      next.set("version", panel.version.id);
                      setParams(next, { replace: true, state: location.state });
                      closePanel();
                    }}
                  >
                    {t("detail.dialog.viewNewVersion")}
                  </button>
                </div>
              </div>
            </Dialog>
          )}
          {panel?.kind === "compare" && (
            <Dialog title={t("detail.dialog.compareTitle")} onClose={closePanel}>
              <ComparePanel skill={skill} versions={versions} candidate={view?.available ? view.id : undefined} />
            </Dialog>
          )}
          {panel?.kind === "version-compare" && skill.defaultVersion && (
            <Dialog title={t("detail.dialog.compareTitle")} onClose={closePanel}>
              <VersionCompare defaultVersion={skill.defaultVersion} versions={versions} initialVersion={panel.version} />
            </Dialog>
          )}
        </>
      )}
      {confirmDialog}
    </main>
  );
}

function VersionImport({
  skill,
  source,
  candidate,
  onSaved,
  onChanged,
  onBusyChange,
  onClose,
}: {
  skill: Skill;
  source: "github" | "folder";
  candidate?: GitHubUpdate;
  onSaved: (version?: SkillVersion, madeDefault?: boolean) => void;
  onChanged: () => void;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState<"github" | "file" | "folder">(source === "github" ? "github" : "file");
  const [busy, setBusy] = useState(false);

  const items: { value: "github" | "file" | "folder"; label: string }[] = [
    ...(skill.repositoryUrl ? [{ value: "github" as const, label: "GitHub" }] : []),
    { value: "file", label: t("detail.import.file") },
    { value: "folder", label: t("detail.import.folder") },
  ];

  return (
    <div className="form-stack">
      {!candidate && (
        <SegmentedControl label={t("detail.import.sourceLabel")} value={selected} disabled={busy} items={items} onChange={setSelected} />
      )}
      <div hidden={selected !== "github"}>
        {skill.repositoryUrl && (
          <Suspense fallback={<p><Loading>{t("common.loading")}</Loading></p>}>
            <VersionPanel
              skill={skill}
              from="github"
              initialCommit={candidate?.commitSha}
              initialRef={candidate?.sourceRef}
              autoPreview={!!candidate}
              onClose={onClose}
              onSaved={onSaved}
              onBusyChange={(value) => { setBusy(value); onBusyChange(value); }}
            />
          </Suspense>
        )}
      </div>
      <div hidden={selected !== "file"}>
        <UploadIntake
          skillId={skill.id}
          defaultMissing={!skill.defaultVersion?.available}
          onBusyChange={(value) => { setBusy(value); onBusyChange(value); }}
          onComplete={(result, _pending, madeDefault) => {
            if ((result.addedCount ?? 0) > 0 && !result.failures?.length) onSaved(undefined, madeDefault);
            else onChanged();
          }}
        />
      </div>
      <div hidden={selected !== "folder"}>
        <Suspense fallback={<p><Loading>{t("common.loading")}</Loading></p>}>
          <VersionPanel skill={skill} from="folder" onSaved={onSaved} onBusyChange={(value) => { setBusy(value); onBusyChange(value); }} />
        </Suspense>
      </div>
    </div>
  );
}

type SyncSkillNameResult = {
  skill: Skill;
  linkedDirectories?: string[];
  renamedDirectories?: string[];
  skippedDirectories?: string[];
};

function SyncSkillNameForm({
  skill,
  nextName,
  onBusyChange,
  onCancel,
  onSynced,
}: {
  skill: Skill;
  nextName: string;
  onBusyChange: (busy: boolean) => void;
  onCancel: () => void;
  onSynced: (result: SyncSkillNameResult, renameWorkspaces: boolean) => void;
}) {
  const { t } = useI18n();
  const [renameWorkspaces, setRenameWorkspaces] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    onBusyChange(busy);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const result = await syncSkillName<SyncSkillNameResult>({
        skillId: skill.id,
        name: nextName,
        renameWorkspaces,
      });
      onSynced(result, renameWorkspaces);
    } catch (err) {
      const text = message(err);
      setError(/conflict|409/i.test(text) ? t("detail.sync.conflict", { name: nextName }) : text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form-stack">
      <p>{t("detail.sync.intro", { oldName: skill.name, newName: nextName })}</p>
      <p className="hint">{t("detail.sync.hint")}</p>
      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={renameWorkspaces}
          disabled={busy}
          onChange={(event) => setRenameWorkspaces(event.target.checked)}
        />
        <span>{t("detail.sync.renameWorkspaces")}</span>
      </label>
      <Failure error={error} />
      <div className="dialog-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
        <button type="button" disabled={busy} onClick={() => void submit()}>
          {busy ? <Loading>{t("detail.sync.syncing")}</Loading> : t("detail.sync.confirm")}
        </button>
      </div>
    </div>
  );
}
