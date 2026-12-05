import { Loading } from "./loading";
import { ArrowLeft } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate, useOutletContext, useParams, useSearchParams } from "react-router-dom";
import { deleteSkill, deleteVersion, getSkill, listFacets, repairVersion, setDefaultVersion } from "@/generated/api-client";
import { isDesktop } from "@/lib/config";
import ComparePanel, { VersionCompare } from "./compare-panel";
import InstallCommand from "./install-command";
import { GitHubUpdateAction, type GitHubUpdate } from "./github-update";
import { UploadIntake } from "./local-intake";
import SkillContent from "./skill-content";
import SkillDescription from "./skill-description";
import SkillMetadata from "./skill-metadata";
import SkillMerge, { mergeSummaryText } from "./skill-merge";
import { fetchAllVersions, isWebURL, libraryNavigation, message, sourceLabel, sourceNames, sourceURL, type Facets, type Skill } from "./library-api";
import { Dialog, ExportVersionDialog, Failure, Menu, OperationFeedback, useSkillOperation } from "./skill-ui";
import { shortVersion, versionDigest, versionLabel, type SkillVersion } from "./skill-version";
import { useDetailTabScroll } from "./use-detail-tab-scroll";
import { WorkspaceInstall } from "./workspace-install";

import "./skillhub.css";

const VersionPanel = lazy(() => import("./version-panel"));


type Panel =
  | { kind: "metadata" | "compare" | "merge" | "workspace" }
  | { kind: "export" | "install" | "version-compare"; version: SkillVersion }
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
  const back = typeof location.state?.library === "string" && location.state.library.startsWith("/?") ? location.state.library : "/";
  const [skill, setSkill] = useState<Skill | null>(null);
  const [versions, setVersions] = useState<SkillVersion[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [versionBusy, setVersionBusy] = useState(false);
  const operation = useSkillOperation();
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
    if (mergeNotice) setNotice(mergeNotice);
  }, [mergeNotice, setNotice]);

  useEffect(() => {
    if (!operation.notice || operation.error || operation.savedPath) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [operation.notice, operation.error, operation.savedPath, setNotice]);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void Promise.all([getSkill<{ skill: Skill }>({ skillId }, { signal: controller.signal }), fetchAllVersions(skillId, controller.signal)])
      .then(([result, versions]) => {
        if (controller.signal.aborted) return;
        setSkill(result.skill);
        setVersions(versions);
      }, (err) => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [skillId, refresh, libraryRevision]);

  useEffect(() => {
    const controller = new AbortController();
    void listFacets<Facets>({}, { signal: controller.signal }).then((result) => setCategories(result.categories ?? []), () => {});
    return () => controller.abort();
  }, [refresh, libraryRevision]);

  function reload() {
    libraryNavigation.revision += 1;
    setRefresh((value) => value + 1);
  }

  function saved() {
    setPanel(null);
    reload();
  }

  function routeValue(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: true, state: location.state });
  }

  const view = versions.find((item) => item.id === params.get("version")) ?? skill?.defaultVersion;
  const versionsTab = params.get("tab") === "versions";
  const saveTabScroll = useDetailTabScroll(versionsTab);
  const busy = !!operation.busy;
  const updateSource = skill?.repositoryUrl ? "github" : "folder";
  const canCompare = versions.some((version) => version.available);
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
      operation.setNotice("已设为默认版本。");
      reload();
    });
  }

  function removeVersion(version: SkillVersion) {
    if (!window.confirm(`删除版本 ${shortVersion(version, versions)}？`)) return;
    void operation.run(version.id, async () => {
      await deleteVersion({ skillId, versionId: version.id });
      if (view?.id === version.id) routeValue("version", "");
      reload();
    });
  }

  function removeSkill(name: string) {
    if (!window.confirm(`删除「${name}」及其已保存版本？`)) return;
    void operation.run(skillId, async () => {
      await deleteSkill({ skillId });
      libraryNavigation.revision += 1;
      navigate(back);
    });
  }

  const url = skill && sourceURL(skill);
  const repository = skill?.repositoryUrl?.trim() ?? "";
  const versionRepository = view?.upstreamRepository || (view?.commitSha ? repository : "");
  const versionPath = view?.upstreamRepository ? view.upstreamPath : view?.commitSha ? skill?.repositoryPath : "";
  const showRepository = repository && repository !== url;
  const showVersionSource = versionRepository && (versionRepository !== repository || (versionPath || "") !== (skill?.repositoryPath || ""));
  const hasAdditionalFacts = skill?.contributionProjects?.length || showRepository || skill?.repositoryPath || skill?.localPath ||
    showVersionSource || view?.upstreamCommit || view?.commitSha || skill?.category || skill?.tags?.length || skill?.importKind || skill?.notes || view?.createTime;
  const skillInfo = skill && <aside className={`skill-detail-sidebar${hasAdditionalFacts ? "" : " is-primary-only"}`} aria-label="技能信息">
          <h2>技能信息</h2>
          <dl className="skill-facts">
            {view && <><dt className="skill-fact-primary">当前版本</dt><dd className="skill-fact-primary skill-current-version">
              <span className="skill-version-identity"><code title={versionDigest(view)}>{shortVersion(view, versions)}</code>
              {versionDigest(view) && <span className="skill-version-type">内容摘要</span>}</span>
              <span className={`skill-info-badge${view.id === skill.defaultVersion?.id ? " is-default" : ""}`}>{view.id === skill.defaultVersion?.id ? "默认版本" : "历史版本"}</span>
            </dd></>}
            <dt className="skill-fact-primary">来源</dt><dd className="skill-fact-primary">{url ? <a href={url} target="_blank" rel="noreferrer">{sourceLabel(skill)}</a> : sourceLabel(skill)}</dd>
            {!!skill.contributionProjects?.length && <><dt>贡献项目</dt><dd><details><summary>{skill.contributionProjects.map((project) => project.name).join("、")}</summary>{skill.contributionProjects.map((project) => <p key={project.path}>{project.name} · <code>{project.path}</code></p>)}</details></dd></>}
            {skill.importKind && sourceNames[skill.importKind] && <><dt>导入方式</dt><dd><span className="skill-info-badge">{sourceNames[skill.importKind]}</span></dd></>}
            {view?.createTime && <><dt>版本创建</dt><dd><time dateTime={view.createTime}>{versionLabel(view)}</time></dd></>}
            {showRepository && <><dt>绑定仓库</dt><dd>{isWebURL(repository)
              ? <a href={repository} target="_blank" rel="noreferrer">{repository.replace(/^https?:\/\//i, "")}</a>
              : repository}</dd></>}
            {skill.repositoryPath && <><dt>仓库内目录</dt><dd><code>{skill.repositoryPath}</code></dd></>}
            {skill.localPath && <><dt>绑定目录</dt><dd><code>{skill.localPath}</code></dd></>}
            {showVersionSource && <><dt>版本来源</dt><dd>{isWebURL(versionRepository)
              ? <a href={versionRepository} target="_blank" rel="noreferrer">{versionRepository.replace(/^https?:\/\//i, "")}</a>
              : versionRepository}{versionPath && <code> · {versionPath}</code>}</dd></>}
            {(view?.upstreamCommit || view?.commitSha) && <><dt>Git Commit</dt><dd><code className="git-commit">{view.upstreamCommit || view.commitSha}</code></dd></>}
            {skill.category && <><dt>分类</dt><dd>{skill.category}</dd></>}
            {skill.tags && skill.tags.length > 0 && <><dt>标签</dt><dd className="skill-tag-list">{skill.tags.map((tag) => <span key={tag}>{tag}</span>)}</dd></>}
            {skill.notes && <><dt>备注</dt><dd className="skill-fact-notes">{skill.notes}</dd></>}
          </dl>
        </aside>;
  return <main className="skillhub-shell skill-detail-shell library-skill-detail">
    <Link className="skill-back" to={back}><ArrowLeft className="inline-icon" size={14} strokeWidth={1.7} aria-hidden="true" /> 技能库</Link>
    <Failure error={error} />
    {error && <button type="button" className="secondary" onClick={reload}>重试</button>}
    {!skill && !error && <p role="status"><Loading>读取中…</Loading></p>}
    {skill && <>
      <div className="skillhub-heading skill-detail-heading">
        <div className="skill-identity">
          <h1>{skill.name}</h1>
          {purpose ? <p className="skill-detail-purpose">{purpose}</p>
            : description && <SkillDescription key={description} description={description} />}
          {purpose && description && description !== purpose && <details className="skill-description-details">
            <summary>查看原始描述</summary><p>{description}</p>
          </details>}
        </div>
        <div className="library-actions">
          <button type="button" disabled={busy || !skill.defaultVersion?.available} onClick={() => { operation.dismiss(); setPanel({ kind: "workspace" }); }}>添加到工作区</button>
          {view && !view.available && <button type="button" className="secondary" disabled={busy} onClick={() => repair(view)}>补齐版本</button>}
          <Menu label="Skill 更多操作">
            {view?.available && <button type="button" disabled={busy} onClick={() => { operation.dismiss(); setPanel({ kind: "export", version: view }); }}>导出当前版本</button>}
            <button type="button" onClick={() => setPanel({ kind: "metadata" })}>编辑整理信息</button>
            {!isDesktop && view?.available && <button type="button" onClick={() => setPanel({ kind: "install", version: view })}>Codex 安装命令</button>}
            <button type="button" disabled={busy} onClick={() => setPanel({ kind: "merge" })}>合并到其他 Skill</button>
            <button type="button" className="skill-danger" disabled={busy} onClick={() => removeSkill(skill.name)}>删除 Skill</button>
          </Menu>
        </div>
      </div>
      {panel?.kind !== "export" && createPortal(
        <div className="library-overlays"><OperationFeedback {...operation} floating /></div>,
        document.body,
      )}
      {!versionsTab && <div className="skill-detail-compact-meta" aria-label="当前技能信息">
        {view && <span>{view.id === skill.defaultVersion?.id ? "默认版本" : "历史版本"} <code title={versionDigest(view)}>{shortVersion(view, versions)}</code></span>}
        <span>{url ? <a href={url} target="_blank" rel="noreferrer">{sourceLabel(skill)}</a> : sourceLabel(skill)}</span>
      </div>}
      <nav className="skill-tabs" aria-label="Skill 详情">
            <button type="button" aria-pressed={!versionsTab} onClick={() => { if (versionsTab) { saveTabScroll(); routeValue("tab", ""); } }}>内容</button>
            <button type="button" aria-pressed={versionsTab} onClick={() => { if (!versionsTab) { saveTabScroll(); routeValue("tab", "versions"); } }}>版本</button>
      </nav>
      <div className={`skill-detail-layout${versionsTab ? " is-versions" : ""}`}>
        <div className="skill-detail-main">
          <div hidden={versionsTab}>{view
            ? <SkillContent key={view.id} skillId={skillId} versionId={view.id} available={!!view.available} description={description} sidebar={skillInfo} />
            : <><p className="skillhub-empty">暂无版本</p>{skillInfo}</>}</div>
          {versionsTab && <section className="workspace-link skill-versions" aria-label="技能库版本">
            <div className="workspace-link-heading"><div><h2>技能库版本<span className="workspace-version-count">{versions.length} 个</span></h2></div>
            <div className="library-actions workspace-link-toolbar">
              <button type="button" className="secondary" onClick={() => setPanel({ kind: "update", source: updateSource })}>导入版本</button>
              {updateSource === "github" && <GitHubUpdateAction skillId={skillId} revision={refresh} openOnLoad={params.get("githubUpdate") === "1"} onOpened={() => routeValue("githubUpdate", "")} onOpen={(candidate) => {
                if (candidate.state === "saved" && candidate.matchingVersionId) {
                  const next = new URLSearchParams(params);
                  next.delete("tab");
                  next.set("version", candidate.matchingVersionId);
                  setParams(next, { replace: true, state: location.state });
                }
                else setPanel({ kind: "update", source: "github", candidate });
              }} />}
              {canCompare && <Menu label="版本更多操作">
                <button type="button" disabled={busy} onClick={() => setPanel({ kind: "compare" })}>比较版本</button>
              </Menu>}
            </div></div>
            <div className="workspace-versions">
            {versions.length === 0 && <p className="skillhub-hint">暂无版本。</p>}
            {versions.length > 0 && <div className="workspace-version-columns" aria-hidden="true"><span>版本</span><span>创建时间</span><span>操作</span></div>}
            <ul className="workspace-version-list">
              {versions.map((version) => {
                const isDefault = skill.defaultVersion?.id === version.id;
                const contentParams = new URLSearchParams(params);
                contentParams.delete("tab");
                contentParams.set("version", version.id);
                return <li key={version.id}>
                  <div className="workspace-version-info"><div className="workspace-version-title"><Link className="version-content-link" to={{ search: contentParams.toString() }} state={location.state}
                    title={versionDigest(version)} aria-current={view?.id === version.id ? "true" : undefined}>
                    <code>{shortVersion(version, versions)}</code>
                  </Link>
                  {versionDigest(version) && <span className="skill-version-type">内容摘要</span>}
                  {isDefault && <span className="workspace-version-default">默认版本</span>}
                  {view?.id === version.id && !isDefault && <span>正在查看</span>}
                  {!version.available && <span>快照不可用</span>}</div>
                  {version.notes && <p>{version.notes}</p>}</div>
                  <time className="workspace-version-time" dateTime={version.createTime}>{versionLabel(version)}</time>
                  {!isDefault && <div className="workspace-version-apply version-row-actions">
                    {version.available && skill.defaultVersion?.available && <button type="button" className="skillhub-text-button" aria-label={`查看默认版本与版本 ${shortVersion(version, versions)} 的差异`} disabled={busy} onClick={() => setPanel({ kind: "version-compare", version })}>查看差异</button>}
                    <Menu label={`版本 ${shortVersion(version, versions)} 更多操作`}>
                      {version.available && <button type="button" disabled={busy} onClick={() => makeDefault(version)}>设为默认</button>}
                      <button type="button" className="skill-danger" disabled={busy} onClick={() => removeVersion(version)}>删除</button>
                    </Menu>
                  </div>}
                </li>;
              })}
            </ul>
            </div>
          </section>}
        </div>
        {versionsTab && skillInfo}
      </div>
      {panel?.kind === "metadata" && <Dialog title="编辑整理信息" compact onClose={() => setPanel(null)}>
        <SkillMetadata skill={skill} categories={categories} onSaved={saved} />
      </Dialog>}
      {panel?.kind === "merge" && <Dialog title="合并到其他 Skill" compact onClose={() => setPanel(null)}>
        <SkillMerge skill={skill} onMerged={(targetId, summary) => {
          libraryNavigation.revision += 1;
          navigate(`/skills/${targetId}`, { replace: true, state: { library: back, mergeNotice: `已合并 Skill。${mergeSummaryText(summary)}` } });
        }} />
      </Dialog>}
      {panel?.kind === "install" && <Dialog title="Codex 安装命令" compact onClose={() => setPanel(null)}>
        <InstallCommand skillId={skillId} versionId={panel.version.id} />
      </Dialog>}
      {panel?.kind === "export" && <ExportVersionDialog skillId={skillId} versionId={panel.version.id} operation={operation} onClose={() => setPanel(null)} />}
      {panel?.kind === "workspace" && skill.defaultVersion && <WorkspaceInstall skillId={skillId} skillName={skill.name} versionId={skill.defaultVersion.id} onClose={() => setPanel(null)} onAdded={(name) => { setPanel(null); operation.setNotice(`已添加到「${name}」。`); }} />}
      {panel?.kind === "update" && <Dialog title={panel.candidate ? "查看 GitHub 更新" : "导入版本"} className="skill-workflow-dialog library-intake-dialog" disableClose={versionBusy} onClose={() => setPanel(null)}>
        <VersionImport skill={skill} source={panel.source} candidate={panel.candidate} onBusyChange={setVersionBusy} onClose={() => setPanel(null)} onSaved={(version, madeDefault) => {
          if (version && panel.candidate) {
            reload();
            setPanel({ kind: "update-saved", version, madeDefault: !!madeDefault });
          } else {
            if (version) routeValue("version", version.id);
            saved();
            operation.setNotice("版本已导入。");
          }
        }} onChanged={reload} />
      </Dialog>}
      {panel?.kind === "update-saved" && <Dialog title="版本已保存" compact onClose={() => setPanel(null)}>
        <div className="skill-fields"><p role="status">{panel.madeDefault ? "新版本已保存并设为默认。" : "新版本已保存，默认版本保持不变。"}</p><div className="workspace-actions workspace-editor-actions"><button type="button" onClick={() => {
          const next = new URLSearchParams(params);
          next.delete("tab");
          next.set("version", panel.version.id);
          setParams(next, { replace: true, state: location.state });
          setPanel(null);
        }}>查看新版本</button></div></div>
      </Dialog>}
      {panel?.kind === "compare" && <Dialog title="查看版本差异" onClose={() => setPanel(null)}>
        <ComparePanel skill={skill} versions={versions} candidate={view?.available ? view.id : undefined} />
      </Dialog>}
      {panel?.kind === "version-compare" && skill.defaultVersion && <Dialog title="查看版本差异" onClose={() => setPanel(null)}>
        <VersionCompare defaultVersion={skill.defaultVersion} versions={versions} initialVersion={panel.version} />
      </Dialog>}
    </>}
  </main>;
}

function VersionImport({ skill, source, candidate, onSaved, onChanged, onBusyChange, onClose }: {
  skill: Skill; source: "github" | "folder"; candidate?: GitHubUpdate; onSaved: (version?: SkillVersion, madeDefault?: boolean) => void; onChanged: () => void; onBusyChange: (busy: boolean) => void; onClose: () => void;
}) {
  const [selected, setSelected] = useState<"github" | "file" | "folder">(source === "github" ? "github" : "file");
  const [busy, setBusy] = useState(false);

  return <div className="version-import">
    {!candidate && <div className="version-import-sources" role="group" aria-label="版本来源">
      {skill.repositoryUrl && <button type="button" disabled={busy} aria-pressed={selected === "github"} onClick={() => setSelected("github")}>GitHub</button>}
      <button type="button" disabled={busy} aria-pressed={selected === "file"} onClick={() => setSelected("file")}>本机文件</button>
      <button type="button" disabled={busy} aria-pressed={selected === "folder"} onClick={() => setSelected("folder")}>目录路径</button>
    </div>}
    <div hidden={selected !== "github"}>
      {skill.repositoryUrl && <Suspense fallback={<p><Loading>加载中…</Loading></p>}><VersionPanel skill={skill} from="github" initialCommit={candidate?.commitSha} initialRef={candidate?.sourceRef} autoPreview={!!candidate} onClose={onClose} onSaved={onSaved} onBusyChange={(value) => { setBusy(value); onBusyChange(value); }} /></Suspense>}
    </div>
    <div hidden={selected !== "file"}>
      <UploadIntake skillId={skill.id} directory onBusyChange={(value) => { setBusy(value); onBusyChange(value); }} onComplete={(result) => {
        if ((result.addedCount ?? 0) > 0 && !result.failures?.length) onSaved();
        else onChanged();
      }} />
    </div>
    <div hidden={selected !== "folder"}>
      <Suspense fallback={<p><Loading>加载中…</Loading></p>}><VersionPanel skill={skill} from="folder" onSaved={onSaved} onBusyChange={(value) => { setBusy(value); onBusyChange(value); }} /></Suspense>
    </div>
  </div>;
}
