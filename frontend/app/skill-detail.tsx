import { ArrowLeft } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { checkArchiveUrlUpdate, commitArchiveUrl, deleteSkill, deleteVersion, getSkill, repairVersion, setDefaultVersion, syncSkillName } from "@/generated/api-client";
import { useLibraryFacets } from "./use-library-facets";
import { formatDocumentTitle } from "./app-layout";
import ComparePanel, { VersionCompare } from "./compare-panel";
import GitHubIntake from "./github-intake";
import GitHubSourceBind from "./github-source-bind";
import { GitHubUpdateAction, type GitHubUpdate } from "./github-update";
import { fetchAllVersions, isWebURL, invalidateLibraryCache, message, sourceLabel, sourceNames, sourceURL, type Skill } from "./library-api";
import { Loading } from "./loading";
import { UploadIntake } from "./local-intake";
import SkillContent from "./skill-content";
import SkillDescription from "./skill-description";
import SkillMerge, { mergeSummaryText } from "./skill-merge";
import SkillMetadata from "./skill-metadata";
import { CopyButton, Dialog, ExportVersionDialog, Failure, LoadError, Menu, OperationFeedback, OverlayStack, PageState, SegmentedControl, Tabs, useConfirm, useSkillOperation } from "./skill-ui";
import { shortVersion, versionDigest, versionLabel, versionTitle, type SkillVersion } from "./skill-version";
import { useDetailTabScroll } from "./use-detail-tab-scroll";
import { skillGuide } from "./skill-guide";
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
  const { libraryRevision } = useOutletContext<{ libraryRevision: number }>();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const hasBackTo = typeof location.state?.backTo === "string" && location.state.backTo.startsWith("/") && !location.state.backTo.startsWith("//");
  const back = hasBackTo ? location.state.backTo : typeof location.state?.library === "string" && location.state.library.startsWith("/?") ? location.state.library : "/";
  const backLabel = hasBackTo && typeof location.state?.backLabel === "string" && location.state.backLabel.trim() ? location.state.backLabel : "技能库";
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
      operation.setNotice("版本已补齐。");
      reload();
    });
  }

  function makeDefault(version: SkillVersion) {
    void operation.run(version.id, async () => {
      await setDefaultVersion({ skillId, versionId: version.id });
      routeValue("version", "");
      operation.setNotice("默认版本已切换，已安装的文件保持不变。");
      reload();
    });
  }

  async function removeVersion(version: SkillVersion) {
    const ok = await confirm({
      title: `删除 ${versionTitle(version, versions)} 保存的版本？`,
      message: "删除后将无法恢复该版本，工作区中已安装的文件不受影响。",
      confirmLabel: "删除",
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
      title: `删除「${name}」？`,
      message: "删除后将同时移除该技能 及其所有已保存版本，工作区中的文件不受影响。",
      confirmLabel: "删除",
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
    <section className={`page-detail-sidebar${hasAdditionalFacts ? "" : " is-primary-only"}`} aria-label="技能信息">
      <div className="detail-sidebar-heading">
        <h2>技能信息</h2>
        <button type="button" className="text-button" onClick={() => setPanel({ kind: "metadata" })}>编辑</button>
      </div>
      <dl className="detail-facts">
        {skill.category && (
          <>
            <dt>分类</dt>
            <dd><Link to={`/?${new URLSearchParams({ category: `c:${skill.category}` })}`}>{skill.category}</Link></dd>
          </>
        )}
        {skill.tags && skill.tags.length > 0 && (
          <>
            <dt>标签</dt>
            <dd className="skill-tag-list">
              {skill.tags.map((tag) => (
                <Link key={tag} to={`/?${new URLSearchParams({ tag: `t:${tag}` })}`}>{tag}</Link>
              ))}
            </dd>
          </>
        )}
        {skill.notes && <><dt>备注</dt><dd className="skill-fact-notes">{skill.notes}</dd></>}
      </dl>
      <details className="disclosure">
        <summary>来源与版本信息</summary>
        <dl className="detail-facts">
          {view && (
            <>
              <dt className="detail-fact-primary">当前版本</dt>
              <dd className="detail-fact-primary skill-current-version">
                <span className="skill-version-identity">
                  <code title={versionDigest(view)}>{shortVersion(view, versions)}</code>
                  {versionDigest(view) && <span className="skill-version-type">内容摘要</span>}
                </span>
                <span className={`badge${view.id === skill.defaultVersion?.id ? " is-ok" : ""}`}>
                  {view.id === skill.defaultVersion?.id ? "默认版本" : "历史版本"}
                </span>
              </dd>
            </>
          )}
          <dt className="detail-fact-primary">来源</dt>
          <dd className="detail-fact-primary">
            {url ? <a href={url} target="_blank" rel="noreferrer">{sourceLabel(skill)}</a> : sourceLabel(skill)}
          </dd>
          {!!skill.contributionProjects?.length && (
            <>
              <dt>贡献项目</dt>
              <dd>
                <details>
                  <summary>{skill.contributionProjects.map((project) => project.name).join("、")}</summary>
                  {skill.contributionProjects.map((project) => <p key={project.path}>{project.name} · <code>{project.path}</code></p>)}
                </details>
              </dd>
            </>
          )}
          {skill.importKind && sourceNames[skill.importKind] && <><dt>导入方式</dt><dd><span className="badge">{sourceNames[skill.importKind]}</span></dd></>}
          {view?.createTime && <><dt>版本创建</dt><dd><time dateTime={view.createTime}>{versionLabel(view)}</time></dd></>}
          {showRepository && (
            <>
              <dt>绑定仓库</dt>
              <dd>{isWebURL(repository) ? <a href={repository} target="_blank" rel="noreferrer">{repository.replace(/^https?:\/\//i, "")}</a> : repository}</dd>
            </>
          )}
          {skill.repositoryPath && <><dt>仓库内目录</dt><dd><code>{skill.repositoryPath}</code></dd></>}
          {skill.localPath && <><dt>绑定目录</dt><dd><code>{skill.localPath}</code></dd></>}
          {showVersionSource && (
            <>
              <dt>版本来源</dt>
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
                <CopyButton value={commit} label="复制" errorMessage="复制失败，请手动复制" />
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
      {error && <LoadError title="无法读取技能" error={error} retry={reload} stale={!!skill} />}
      {!skill && !error && <p role="status" className="empty-state"><Loading>读取中…</Loading></p>}
      {skill && (
        <>
          <div className="page-detail-heading">
            <div className="detail-identity">
              <h1>{guide?.title ?? skill.name} {guide && <span className="skill-original-name">{skill.name}</span>}</h1>
              {purpose ? <p className="detail-purpose">{purpose}</p> : description && <SkillDescription key={description} description={description} />}
              {purpose && description && description !== purpose && (
                <details className="skill-description-details">
                  <summary>查看原始描述</summary>
                  <p>{description}</p>
                </details>
              )}
            </div>
            <div className="action-row">
              <button type="button" disabled={busy || !skill.defaultVersion?.available} onClick={() => { operation.dismiss(); setPanel({ kind: "workspace" }); }}>
                {historical ? "添加默认版本到助手" : "添加到 AI 助手"}
              </button>
              {view && !view.available && <button type="button" className="secondary" disabled={busy} onClick={() => repair(view)}>补齐版本</button>}
              <Menu label="技能更多操作">
                {skill.defaultVersion?.available && (
                  <button type="button" disabled={busy} onClick={() => {
                    if (!skill.defaultVersion) return;
                    operation.dismiss();
                    setPanel({ kind: "export", version: skill.defaultVersion });
                  }}>导出默认版本</button>
                )}
                <button type="button" disabled={busy} onClick={() => setPanel({ kind: "bind-github" })}>
                  {skill.repositoryUrl ? "更换 GitHub 来源" : "关联 GitHub 来源"}
                </button>
                <button type="button" disabled={busy} onClick={() => setPanel({ kind: "merge" })}>合并到其他技能</button>
                <hr />
                <button type="button" className="danger-text" disabled={busy} onClick={() => void removeSkill(skill.name)}>删除技能</button>
              </Menu>
            </div>
          </div>

          {hasNameMismatch && (
            <div className="skill-history-bar" role="status">
              <span>默认版本 SKILL.md 名称为「{versionSkillName}」，与当前名称「{skill.name}」不一致。</span>
              <button type="button" className="text-button" onClick={() => setPanel({ kind: "sync-name" })}>同步名称</button>
            </div>
          )}
          {!versionsTab && historical && (
            <div className="skill-history-bar">
              <span>正在查看历史版本 · {versionTitle(view, versions)}</span>
              {view.available && skill.defaultVersion?.available && (
                <button type="button" className="text-button" onClick={() => setPanel({ kind: "version-compare", version: view })}>查看差异</button>
              )}
              {skill.defaultVersion && <button type="button" className="text-button" onClick={() => routeValue("version", "")}>回到默认版本</button>}
            </div>
          )}
          {panel?.kind !== "export" && (
            <OverlayStack><OperationFeedback {...operation} floating /></OverlayStack>
          )}

          {!versionsTab && (
            <div className="detail-compact-meta" aria-label="当前技能信息">
              {view && !historical && (
                <span className="detail-compact-version">
                  <span className={`badge${view.id === skill.defaultVersion?.id ? " is-ok" : ""}`}>
                    {view.id === skill.defaultVersion?.id ? "默认版本" : "历史版本"}
                  </span>
                  <Link className="version-content-link" to={{ search: versionsSearch.toString() }} state={location.state} title={versionDigest(view)}>
                    {versionLabel(view)}
                  </Link>
                </span>
              )}
              <span>{url ? <a href={url} target="_blank" rel="noreferrer">{sourceLabel(skill)}</a> : sourceLabel(skill)}</span>
            </div>
          )}

          <Tabs
            label="技能详情"
            value={versionsTab ? "versions" : "content"}
            items={[
              { value: "content", label: "技能说明" },
              {
                value: "versions",
                label: versions.length > 0 ? <>版本<span className="tab-count">{versions.length}</span></> : "版本",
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
                        <PageState title="尚未设置默认版本" description="在「版本」中选择一个版本，即可预览和添加到助手。">
                          <button type="button" className="secondary" onClick={() => routeValue("tab", "versions")}>查看版本</button>
                        </PageState>
                      ) : (
                        <PageState title="还没有技能文件" description="导入第一个版本后，就能预览内容并添加到助手。">
                          <button type="button" disabled={busy} onClick={() => setPanel({ kind: "update", source: updateSource })}>导入新版本</button>
                        </PageState>
                      )}
                      {skillInfo}
                    </>
                  )}
              </div>
              {versionsTab && (
                <section className="section-panel" aria-label="技能库版本">
                  <div className="section-heading">
                    <div><h2>版本记录</h2></div>
                    <div className="action-row">
                      <button type="button" className="secondary" onClick={() => setPanel({ kind: "update", source: updateSource })}>导入新版本</button>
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
                              operation.setNotice(check.message || "直链压缩包已是最新版本。");
                              return;
                            }
                            if (check.state === "error" || !check.uploadId || !check.skills || check.skills.length !== 1) {
                              throw new Error(check.message || "直链更新检查失败，无法唯一定位目标技能");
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
                            operation.setNotice("已从直链压缩包拉取并保存新版本。");
                            reload();
                          })}
                        >
                          {operation.busy === "archive-check" ? "检查中…" : "检查直链更新"}
                        </button>
                      )}
                      {canCompare && (
                        <button type="button" className="text-button" disabled={busy} onClick={() => setPanel({ kind: "compare" })}>自定义对比</button>
                      )}
                    </div>
                  </div>
                  {versions.length > 0 && <p className="hint">默认版本用于之后的安装和导出。切换版本不会改动助手里已安装的文件。</p>}
                  <div className="version-table">
                    {versions.length === 0 && <PageState title="还没有版本" description="点击「导入新版本」添加技能文件。" />}
                    {versions.length > 0 && (
                      <>
                        <div className="version-columns" aria-hidden="true">
                          <span>版本</span><span>创建时间</span><span>操作</span>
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
                                    {versionDigest(version) && <span className="skill-version-type">内容摘要</span>}
                                    {isDefault && <span className="badge is-ok">默认版本</span>}
                                    {view?.id === version.id && !isDefault && <span className="badge">正在查看</span>}
                                    {!version.available && <span className="badge">文件不完整</span>}
                                  </div>
                                  {version.notes && <p>{version.notes}</p>}
                                </div>
                                <time className="version-time" dateTime={version.createTime}>{versionLabel(version)}</time>
                                <div className="version-row-actions">
                                  {isDefault ? (
                                    version.available ? (
                                      <button type="button" className="text-button" disabled={busy} onClick={() => { operation.dismiss(); setPanel({ kind: "export", version }); }}>
                                        导出
                                      </button>
                                    ) : (
                                      <button type="button" className="text-button" disabled={busy} onClick={() => repair(version)}>
                                        补齐版本
                                      </button>
                                    )
                                  ) : (
                                    <>
                                      {version.available && skill.defaultVersion?.available && (
                                        <button type="button" className="text-button" aria-label={`对比默认版本与 ${shortVersion(version, versions)}`} disabled={busy} onClick={() => setPanel({ kind: "version-compare", version })}>
                                          查看差异
                                        </button>
                                      )}
                                      <Menu label={`版本 ${shortVersion(version, versions)} 更多操作`}>
                                        {version.available && <button type="button" disabled={busy} onClick={() => makeDefault(version)}>设为默认</button>}
                                        {version.available && <button type="button" disabled={busy} onClick={() => { operation.dismiss(); setPanel({ kind: "export", version }); }}>导出</button>}
                                        {!version.available && <button type="button" disabled={busy} onClick={() => repair(version)}>补齐版本</button>}
                                        <button type="button" className="danger-text" disabled={busy} onClick={() => void removeVersion(version)}>删除</button>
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
            <Dialog title="编辑整理信息" compact disableClose={panelBusy} onClose={closePanel}>
              <SkillMetadata skill={skill} categories={categories} existingTags={availableTags} onBusyChange={setPanelBusy} onCancel={closePanel} onSaved={saved} />
            </Dialog>
          )}
          {panel?.kind === "repo-skills" && skill.repositoryUrl && (
            <Dialog title="查看同仓库其他技能" compact disableClose={panelBusy} onClose={closePanel}>
              <GitHubIntake
                categories={categories}
                existingTags={availableTags}
                initialLink={skill.repositoryUrl}
                onBusyChange={setPanelBusy}
                onComplete={(result) => {
                  const added = result.addedCount ?? 0;
                  const existing = result.existingCount ?? 0;
                  if (added > 0 || existing > 0) {
                    operation.setNotice(`已从同仓库导入 ${added} 项新技能${existing > 0 ? `（${existing} 项已存在）` : ""}。`);
                    reload();
                  }
                  if (!result.failures?.length) closePanel();
                }}
              />
            </Dialog>
          )}
          {panel?.kind === "bind-github" && (
            <Dialog title={skill.repositoryUrl ? "更换 GitHub 来源" : "关联 GitHub 来源"} compact disableClose={panelBusy} onClose={closePanel}>
              <GitHubSourceBind
                skill={skill}
                onBusyChange={setPanelBusy}
                onCancel={closePanel}
                onSaved={() => {
                  saved();
                  operation.setNotice("已关联 GitHub 来源。");
                }}
              />
            </Dialog>
          )}
          {panel?.kind === "merge" && (
            <Dialog title="合并到其他技能" compact disableClose={panelBusy} onClose={closePanel}>
              <SkillMerge
                skill={skill}
                onBusyChange={setPanelBusy}
                onCancel={closePanel}
                onMerged={(targetId, summary) => {
                  invalidateLibraryCache();
                  navigate(`/skills/${targetId}`, { replace: true, state: { library: back, mergeNotice: `已合并技能。${mergeSummaryText(summary)}` } });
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
            <Dialog title={panel.candidate ? "查看来源更新" : "导入版本"} workflow disableClose={panelBusy} onClose={closePanel}>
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
                    operation.setNotice(madeDefault ? "新版本已保存并设为默认。" : "新版本已保存，默认版本保持不变。");
                  }
                }}
                onChanged={reload}
              />
            </Dialog>
          )}
          {panel?.kind === "sync-name" && hasNameMismatch && (
            <Dialog title="同步技能名称" compact disableClose={panelBusy} onClose={closePanel}>
              <SyncSkillNameForm
                skill={skill}
                nextName={versionSkillName}
                onBusyChange={setPanelBusy}
                onCancel={closePanel}
                onSynced={(result, renamedWorkspaces) => {
                  saved();
                  const renamed = result.renamedDirectories?.length ?? 0;
                  const skipped = result.skippedDirectories?.length ?? 0;
                  const parts = [`已将名称更新为「${result.skill.name}」，保留原有 ID、版本历史与工作区关联。`];
                  if (renamedWorkspaces) {
                    if (renamed > 0) parts.push(`已重命名 ${renamed} 个工作区目录。`);
                    if (skipped > 0) parts.push(`已跳过 ${skipped} 个目录（名称不同、目标已存在或无权限）。`);
                  }
                  operation.setNotice(parts.join(""));
                }}
              />
            </Dialog>
          )}
          {panel?.kind === "update-saved" && (
            <Dialog title="版本已保存" compact onClose={closePanel}>
              <div className="form-stack">
                <p role="status">{panel.madeDefault ? "新版本已保存并设为默认。" : "新版本已保存，默认版本保持不变。"}</p>
                <div className="dialog-actions">
                  <button type="button" className="secondary" onClick={closePanel}>关闭</button>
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
                    查看新版本
                  </button>
                </div>
              </div>
            </Dialog>
          )}
          {panel?.kind === "compare" && (
            <Dialog title="查看版本差异" onClose={closePanel}>
              <ComparePanel skill={skill} versions={versions} candidate={view?.available ? view.id : undefined} />
            </Dialog>
          )}
          {panel?.kind === "version-compare" && skill.defaultVersion && (
            <Dialog title="查看版本差异" onClose={closePanel}>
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
  const [selected, setSelected] = useState<"github" | "file" | "folder">(source === "github" ? "github" : "file");
  const [busy, setBusy] = useState(false);

  const items: { value: "github" | "file" | "folder"; label: string }[] = [
    ...(skill.repositoryUrl ? [{ value: "github" as const, label: "GitHub" }] : []),
    { value: "file", label: "本机文件" },
    { value: "folder", label: "指定路径" },
  ];

  return (
    <div className="form-stack">
      {!candidate && (
        <SegmentedControl label="版本来源" value={selected} disabled={busy} items={items} onChange={setSelected} />
      )}
      <div hidden={selected !== "github"}>
        {skill.repositoryUrl && (
          <Suspense fallback={<p><Loading>加载中…</Loading></p>}>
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
        <Suspense fallback={<p><Loading>加载中…</Loading></p>}>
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
      setError(/conflict|409/i.test(text) ? `技能库中已存在名为「${nextName}」的技能，请先处理重名后再同步。` : text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form-stack">
      <p>
        将技能名称从 <strong>{skill.name}</strong> 同步为 <strong>{nextName}</strong>。
      </p>
      <p className="hint">
        将保留当前技能 ID、历史版本、标签、备注和工作区关联，不会新建重复条目。
      </p>
      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={renameWorkspaces}
          disabled={busy}
          onChange={(event) => setRenameWorkspaces(event.target.checked)}
        />
        <span>同时重命名已关联的工作区目录（仅处理目录名与原技能名一致的目录）</span>
      </label>
      <Failure error={error} />
      <div className="dialog-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onCancel}>取消</button>
        <button type="button" disabled={busy} onClick={() => void submit()}>
          {busy ? <Loading>同步中…</Loading> : "确认同步"}
        </button>
      </div>
    </div>
  );
}
