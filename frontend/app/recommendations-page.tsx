import { RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import {
  deleteProjectRecommendation,
  dismissProjectRecommendationItem,
  getProjectRecommendation,
  getSkillhubMcp,
  listFacets,
  listProjectRecommendations,
  manageWorkspaceSkill,
  scanProject,
} from "@/generated/api-client";
import { isGitHubSource } from "./discovery-batch";
import { buildInstalledDiscoveryIndex, discoveryInstalledMatch, type InstalledDiscoveryIndex } from "./discovery-batch-state";
import GitHubIntake from "./github-intake";
import { fetchAllSkills, message, type Candidate, type Facets, type Skill } from "./library-api";
import { Loading } from "./loading";
import {
  buildCustomSkillPrompt,
  buildRecommendationPrompt,
  normalizeProjectPath,
  workspaceProjectRoot,
  type CustomSkillProposal,
} from "./recommendation-prompt";
import { CopyButton, Dialog, Failure, OperationFeedback, OverlayStack, useConfirm } from "./skill-ui";
import type { WorkspaceContext } from "./workspace-state";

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
  localSkills?: LocalRecommendationItem[];
  discoverySkills?: DiscoveryRecommendationItem[];
  customProposals?: CustomSkillProposal[];
  createTime?: string;
  updateTime?: string;
};

const EMPTY_INSTALLED: InstalledDiscoveryIndex = { repos: new Set(), skills: new Map() };
const PRIORITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };

function priorityLabel(priority?: string): string {
  if (priority === "high") return "推荐优先";
  if (priority === "low") return "按需了解";
  return "可选增强";
}

function formatTime(raw?: string): string {
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString("zh-CN", { hour12: false });
}

export default function RecommendationsPage() {
  const { state: workspaceState, libraryRevision } = useOutletContext<WorkspaceContext>();
  const [params, setParams] = useSearchParams();
  const requestedId = params.get("id")?.trim() || "";
  const requestedProject = normalizeProjectPath(params.get("project") || "");

  const projectWorkspaces = useMemo(
    () => workspaceState.items.filter((item) => item.scope === "project" && item.path.trim()),
    [workspaceState.items],
  );

  const [mcpSupported, setMcpSupported] = useState<boolean | null>(null);
  const [mcpRunning, setMcpRunning] = useState(false);
  const [summaries, setSummaries] = useState<RecommendationSummary[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<RecommendationDetail | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyAction, setBusyAction] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);

  const [promptPath, setPromptPath] = useState(() => requestedProject || workspaceProjectRoot(projectWorkspaces[0]?.path || ""));
  const [selectedSkillIds, setSelectedSkillIds] = useState<Set<string>>(new Set());
  const [installedSkillNames, setInstalledSkillNames] = useState<Set<string>>(new Set());
  const [installedIndex, setInstalledIndex] = useState<InstalledDiscoveryIndex>(EMPTY_INSTALLED);
  const [facets, setFacets] = useState<Facets>({});

  const [installDialogOpen, setInstallDialogOpen] = useState(false);
  const [installDirectory, setInstallDirectory] = useState("");
  const [installing, setInstalling] = useState(false);
  const [intakeSource, setIntakeSource] = useState<{ url: string; skillId?: string } | null>(null);
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [intakeKey, setIntakeKey] = useState(0);

  const { confirm, dialog: confirmDialog } = useConfirm();

  useEffect(() => {
    if (!notice || error) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice, error]);

  const loadList = useCallback(async (silent = false) => {
    if (!silent) setLoadingList(true);
    try {
      const [mcpRes, listRes] = await Promise.all([
        getSkillhubMcp<{ supported?: boolean; running?: boolean }>({}).catch(() => ({ supported: false, running: false })),
        listProjectRecommendations<{ recommendations?: RecommendationSummary[] }>({}),
      ]);
      setMcpSupported(Boolean(mcpRes.supported));
      setMcpRunning(Boolean(mcpRes.running));
      const rows = listRes.recommendations ?? [];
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
      if (!silent) setError(message(err));
    } finally {
      if (!silent) setLoadingList(false);
    }
  }, [requestedId, requestedProject]);

  const loadDetail = useCallback(async (id: string) => {
    if (!id) {
      setDetail(null);
      return;
    }
    setLoadingDetail(true);
    try {
      const response = await getProjectRecommendation<{ recommendation?: RecommendationDetail }>({ recommendationId: id });
      setDetail(response.recommendation ?? null);
    } catch (err) {
      setError(message(err));
      setDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadList(false);
  }, [loadList]);

  useEffect(() => {
    void loadDetail(selectedId);
  }, [loadDetail, selectedId]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") {
        void loadList(true);
        if (selectedId) void loadDetail(selectedId);
      }
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loadList, loadDetail, selectedId]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      fetchAllSkills(controller.signal),
      listFacets<Facets>({}, { signal: controller.signal }),
    ]).then(([skills, loadedFacets]) => {
      if (controller.signal.aborted) return;
      setInstalledIndex(buildInstalledDiscoveryIndex(skills));
      setFacets(loadedFacets);
    }).catch(() => {});
    return () => controller.abort();
  }, [libraryRevision, intakeKey]);

  const scanTargetInstalled = useCallback(async (projectPath: string) => {
    const normalized = normalizeProjectPath(projectPath);
    if (!normalized) {
      setInstalledSkillNames(new Set());
      return;
    }
    try {
      const scanned = await scanProject<{ candidates?: Candidate[] }>({ directory: normalized });
      const names = new Set(
        (scanned.candidates ?? [])
          .map((item) => item.name?.trim().toLowerCase())
          .filter((name): name is string => Boolean(name)),
      );
      setInstalledSkillNames(names);
    } catch {
      setInstalledSkillNames(new Set());
    }
  }, []);

  useEffect(() => {
    if (!detail?.projectPath) {
      setInstalledSkillNames(new Set());
      return;
    }
    void scanTargetInstalled(detail.projectPath);
  }, [detail?.projectPath, scanTargetInstalled]);

  const sortedLocalSkills = useMemo(() => {
    const items = [...(detail?.localSkills ?? [])];
    items.sort((a, b) => (PRIORITY_ORDER[a.priority || "medium"] ?? 1) - (PRIORITY_ORDER[b.priority || "medium"] ?? 1));
    return items;
  }, [detail?.localSkills]);

  useEffect(() => {
    const defaults = new Set<string>();
    for (const item of sortedLocalSkills) {
      const skillName = item.skill?.name?.trim().toLowerCase() ?? "";
      const installed = Boolean(skillName && installedSkillNames.has(skillName));
      if (!item.dismissed && !item.missing && !installed && item.priority === "high" && item.skill?.defaultVersion?.id) {
        defaults.add(item.skillId);
      }
    }
    setSelectedSkillIds(defaults);
  }, [sortedLocalSkills, installedSkillNames]);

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

  const dismissedCount = useMemo(() => {
    if (!detail) return 0;
    return (detail.localSkills ?? []).filter((item) => item.dismissed).length
      + (detail.discoverySkills ?? []).filter((item) => item.dismissed).length
      + (detail.customProposals ?? []).filter((item) => item.dismissed).length;
  }, [detail]);

  function selectRecommendation(id: string) {
    setSelectedId(id);
    const updated = new URLSearchParams(params);
    updated.set("id", id);
    updated.delete("project");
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

  async function toggleDismiss(kind: "local" | "discovery" | "custom", itemKey: string, dismissed: boolean) {
    if (!detail) return;
    setBusyAction(true);
    setError("");
    try {
      await dismissProjectRecommendationItem({
        recommendationId: detail.id,
        kind,
        itemKey,
        dismissed,
      });
      await Promise.all([loadDetail(detail.id), loadList(true)]);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusyAction(false);
    }
  }

  async function removeRecommendation() {
    if (!detail) return;
    const confirmed = await confirm({
      title: "删除项目推荐方案",
      message: `确认删除「${detail.projectName}」的推荐记录吗？不会影响已安装的技能。`,
      confirmLabel: "删除",
      danger: true,
    });
    if (!confirmed) return;

    setBusyAction(true);
    setError("");
    try {
      await deleteProjectRecommendation({ recommendationId: detail.id });
      setNotice("已删除推荐方案。");
      const updated = new URLSearchParams(params);
      updated.delete("id");
      updated.delete("project");
      setParams(updated, { replace: true });
      await loadList(false);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusyAction(false);
    }
  }

  function openInstallDialog() {
    if (!detail || selectedSkillIds.size === 0) return;
    const normalizedProject = normalizeProjectPath(detail.projectPath);
    const matchedWorkspace = projectWorkspaces.find(
      (item) => workspaceProjectRoot(item.path) === normalizedProject,
    );
    setInstallDirectory(matchedWorkspace?.path || `${normalizedProject}/.agents/skills`);
    setInstallDialogOpen(true);
  }

  async function runBatchInstall(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    const targetDir = normalizeProjectPath(installDirectory);
    if (!targetDir) return;

    const chosen = sortedLocalSkills.filter(
      (item) => selectedSkillIds.has(item.skillId) && !item.missing && item.skill?.defaultVersion?.id,
    );
    if (chosen.length === 0) return;

    setInstalling(true);
    setError("");
    let okCount = 0;
    const failures: string[] = [];

    for (const item of chosen) {
      try {
        await manageWorkspaceSkill({
          action: "install",
          directory: targetDir,
          skillId: item.skillId,
          versionId: item.skill!.defaultVersion!.id,
        });
        okCount++;
      } catch (err) {
        failures.push(`${item.skill?.name || item.skillId}：${message(err)}`);
      }
    }

    setInstalling(false);
    setInstallDialogOpen(false);
    await scanTargetInstalled(detail.projectPath);

    if (failures.length === 0) {
      setNotice(`已安装 ${okCount} 个技能到 ${targetDir}`);
    } else if (okCount > 0) {
      setError(`已安装 ${okCount} 个技能，${failures.length} 个失败：${failures[0]}`);
    } else {
      setError(`安装失败：${failures[0]}`);
    }
  }

  const promptText = useMemo(() => buildRecommendationPrompt(promptPath), [promptPath]);

  const pageHeading = (
    <div className="page-detail-heading">
      <div className="detail-identity">
        <h1>项目推荐</h1>
        <p className="detail-purpose">由外部 AI Agent 通过 SkillHub MCP 分析项目并提交推荐草稿，在此审阅并一键装配。</p>
      </div>
      <div className="action-row">
        <button type="button" className="secondary" disabled={loadingList || loadingDetail} onClick={() => { void loadList(false); if (selectedId) void loadDetail(selectedId); }}>
          <RefreshCw size={15} strokeWidth={1.7} aria-hidden="true" />
          刷新
        </button>
      </div>
    </div>
  );

  if (loadingList) {
    return (
      <main className="page-detail-shell">
        {pageHeading}
        <p role="status" className="empty-state"><Loading>正在读取项目推荐…</Loading></p>
      </main>
    );
  }

  return (
    <main className="page-detail-shell">
      {pageHeading}

      {(error || notice) && (
        <OverlayStack>
          <OperationFeedback error={error} notice={notice} floating dismiss={() => { setError(""); setNotice(""); }} />
        </OverlayStack>
      )}

      {mcpSupported && !mcpRunning && (
        <div className="recommendation-banner" role="status">
          <span>本机 SkillHub MCP 尚未启动，外部 Agent 无法提交新推荐。</span>
          <Link to="/mcp">前往 MCP 服务启用</Link>
        </div>
      )}

      {summaries.length === 0 ? (
        <section className="section-panel recommendation-empty">
          <div className="recommendation-empty-head">
            <Sparkles size={20} strokeWidth={1.7} aria-hidden="true" />
            <div>
              <h2>还没有项目推荐方案</h2>
              <p>选择目标项目并复制指令发送给已接入 SkillHub MCP 的 Agent（Codex / Claude Code / Gemini CLI / Antigravity）。</p>
            </div>
          </div>
          <div className="form-stack">
            <div className="field-stack">
              <label className="field-label" htmlFor="rec-empty-path">目标项目路径（可选）</label>
              <div className="recommendation-prompt-controls">
                <input
                  id="rec-empty-path"
                  type="text"
                  list="recommendation-project-paths"
                  placeholder="/path/to/your-project"
                  value={promptPath}
                  onChange={(event) => setPromptPath(event.target.value)}
                />
                <CopyButton value={promptText} label="复制推荐指令" variant="primary" />
              </div>
            </div>
            <pre className="code-block">{promptText}</pre>
          </div>
        </section>
      ) : (
        <>
          <div className="page-toolbar recommendation-toolbar">
            <label className="recommendation-picker">
              <span className="sr-only">选择项目</span>
              <select value={selectedId} onChange={(event) => selectRecommendation(event.target.value)}>
                {summaries.map((item) => {
                  const total = (item.pendingLocalCount ?? 0) + (item.pendingDiscoveryCount ?? 0) + (item.pendingCustomCount ?? 0);
                  return (
                    <option key={item.id} value={item.id}>
                      {item.projectName}（{total} 项待处理）
                    </option>
                  );
                })}
              </select>
            </label>

            <div className="action-row">
              {dismissedCount > 0 && (
                <button type="button" className="text-button" onClick={() => setShowDismissed((v) => !v)}>
                  {showDismissed ? "隐藏已忽略" : `显示已忽略 (${dismissedCount})`}
                </button>
              )}
              {detail && (
                <>
                  <CopyButton value={buildRecommendationPrompt(detail.projectPath)} label="复制指令重跑" />
                  <button type="button" className="secondary danger-text" disabled={busyAction} onClick={() => void removeRecommendation()}>
                    <Trash2 size={15} strokeWidth={1.7} aria-hidden="true" />
                    删除方案
                  </button>
                </>
              )}
            </div>
          </div>

          {loadingDetail && (
            <p role="status" className="empty-state"><Loading>正在加载推荐方案…</Loading></p>
          )}

          {!loadingDetail && detail && (
            <div className="recommendation-sections">
              <section className="section-panel recommendation-header-card">
                <div className="recommendation-meta-row">
                  <h2>{detail.projectName}</h2>
                  <div className="recommendation-badges">
                    {detail.sourceClient && <span className="tag-pill">{detail.sourceClient}</span>}
                    {detail.updateTime && <span className="muted-text">更新于 {formatTime(detail.updateTime)}</span>}
                  </div>
                </div>
                <p className="recommendation-path"><code>{detail.projectPath}</code></p>
                {detail.summary && <p className="recommendation-summary">{detail.summary}</p>}
                {(detail.projectTags ?? []).length > 0 && (
                  <div className="tag-list">
                    {(detail.projectTags ?? []).map((tag) => (
                      <span className="tag-pill" key={tag}>{tag}</span>
                    ))}
                  </div>
                )}
              </section>

              <section className="section-panel" aria-labelledby="rec-local-heading">
                <div className="recommendation-section-head">
                  <div>
                    <h2 id="rec-local-heading">本地技能库 · 可直接装配</h2>
                    <p className="muted-text">已收录在本机技能库中，勾选后可安装到项目工作区。</p>
                  </div>
                  <button
                    type="button"
                    disabled={selectedSkillIds.size === 0 || installing}
                    onClick={openInstallDialog}
                  >
                    安装已选技能 ({selectedSkillIds.size})
                  </button>
                </div>

                {visibleLocalSkills.length === 0 ? (
                  <p className="empty-state">暂无待处理的本地技能推荐。</p>
                ) : (
                  <ul className="recommendation-list">
                    {visibleLocalSkills.map((item) => {
                      const skillName = item.skill?.name || item.skillId;
                      const isInstalled = Boolean(item.skill?.name && installedSkillNames.has(item.skill.name.trim().toLowerCase()));
                      const canSelect = !item.dismissed && !item.missing && Boolean(item.skill?.defaultVersion?.id);
                      return (
                        <li key={item.skillId} className={`recommendation-item${item.dismissed ? " is-dismissed" : ""}`}>
                          <label className="recommendation-check">
                            <input
                              type="checkbox"
                              checked={selectedSkillIds.has(item.skillId)}
                              disabled={!canSelect}
                              onChange={() => toggleSkill(item.skillId)}
                            />
                            <span className="sr-only">选择 {skillName}</span>
                          </label>
                          <div className="recommendation-item-body">
                            <div className="recommendation-item-title">
                              <strong>{skillName}</strong>
                              <span className={`recommendation-priority is-${item.priority || "medium"}`}>{priorityLabel(item.priority)}</span>
                              {item.missing ? (
                                <span className="tag-pill">技能已删除</span>
                              ) : isInstalled ? (
                                <span className="tag-pill is-ok">项目已安装</span>
                              ) : (
                                <span className="tag-pill">未安装</span>
                              )}
                              {item.skill?.category && <span className="tag-pill">{item.skill.category}</span>}
                            </div>
                            {item.reason && <p className="recommendation-reason">{item.reason}</p>}
                          </div>
                          <div className="recommendation-item-actions">
                            {!item.missing && <Link className="text-button" to={`/skills/${item.skillId}`}>查看</Link>}
                            <button
                              type="button"
                              className="text-button"
                              disabled={busyAction}
                              onClick={() => void toggleDismiss("local", item.skillId, !item.dismissed)}
                            >
                              {item.dismissed ? "恢复" : "忽略"}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="section-panel" aria-labelledby="rec-discovery-heading">
                <div className="recommendation-section-head">
                  <div>
                    <h2 id="rec-discovery-heading">发现推荐 · 建议收录</h2>
                    <p className="muted-text">来自 skills.sh 的真实公开技能，收录后即可加入项目工作区。</p>
                  </div>
                </div>

                {visibleDiscoverySkills.length === 0 ? (
                  <p className="empty-state">暂无待处理的外部发现推荐。</p>
                ) : (
                  <ul className="recommendation-list">
                    {visibleDiscoverySkills.map((item) => {
                      const matched = discoveryInstalledMatch(
                        {
                          id: item.externalId,
                          name: item.name,
                          source: item.source,
                          installs: 0,
                        },
                        installedIndex,
                      );
                      const canIntake = isGitHubSource(item.source);
                      return (
                        <li key={item.externalId} className={`recommendation-item${item.dismissed ? " is-dismissed" : ""}`}>
                          <div className="recommendation-item-body">
                            <div className="recommendation-item-title">
                              <strong>{item.name}</strong>
                              <span className="tag-pill">{item.provider || "skills.sh"} · {item.source}</span>
                              {matched && <span className="tag-pill is-ok">已在本地库</span>}
                            </div>
                            {item.reason && <p className="recommendation-reason">{item.reason}</p>}
                          </div>
                          <div className="recommendation-item-actions">
                            {matched?.kind === "skill" ? (
                              <Link className="text-button" to={`/skills/${matched.skillId}`}>查看已收录</Link>
                            ) : canIntake ? (
                              <button
                                type="button"
                                className="secondary"
                                onClick={() => setIntakeSource({ url: `https://github.com/${item.source}`, skillId: item.externalId })}
                              >
                                预览并收录
                              </button>
                            ) : (
                              <Link className="text-button" to={`/discover?q=${encodeURIComponent(item.name)}`}>去发现页搜索</Link>
                            )}
                            <button
                              type="button"
                              className="text-button"
                              disabled={busyAction}
                              onClick={() => void toggleDismiss("discovery", item.externalId, !item.dismissed)}
                            >
                              {item.dismissed ? "恢复" : "忽略"}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="section-panel" aria-labelledby="rec-custom-heading">
                <div className="recommendation-section-head">
                  <div>
                    <h2 id="rec-custom-heading">专属定制 · 建议新建</h2>
                    <p className="muted-text">针对本项目独有约定的定制技能蓝图，复制指令发给 Agent 即可生成 SKILL.md。</p>
                  </div>
                </div>

                {visibleCustomProposals.length === 0 ? (
                  <p className="empty-state">暂无待处理的定制技能建议。</p>
                ) : (
                  <ul className="recommendation-list">
                    {visibleCustomProposals.map((proposal) => {
                      const key = proposal.suggestedName || "";
                      return (
                        <li key={key} className={`recommendation-item${proposal.dismissed ? " is-dismissed" : ""}`}>
                          <div className="recommendation-item-body">
                            <div className="recommendation-item-title">
                              <strong>{proposal.suggestedName}</strong>
                              <span className="tag-pill">建议定制</span>
                            </div>
                            {proposal.purpose && <p className="recommendation-purpose">{proposal.purpose}</p>}
                            {proposal.reason && <p className="recommendation-reason">{proposal.reason}</p>}
                            {(proposal.keyRules ?? []).length > 0 && (
                              <ul className="recommendation-rules">
                                {(proposal.keyRules ?? []).map((rule) => (
                                  <li key={rule}>{rule}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                          <div className="recommendation-item-actions">
                            <CopyButton value={buildCustomSkillPrompt(detail.projectPath, proposal)} label="复制生成指令" />
                            <button
                              type="button"
                              className="text-button"
                              disabled={busyAction}
                              onClick={() => void toggleDismiss("custom", key, !proposal.dismissed)}
                            >
                              {proposal.dismissed ? "恢复" : "忽略"}
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>
          )}
        </>
      )}

      <datalist id="recommendation-project-paths">
        {projectWorkspaces.map((item) => (
          <option key={item.id} value={workspaceProjectRoot(item.path)}>{item.name}</option>
        ))}
      </datalist>

      {installDialogOpen && detail && (
        <Dialog title="安装推荐技能到项目" compact disableClose={installing} onClose={() => setInstallDialogOpen(false)}>
          <form className="form-stack" onSubmit={(event) => void runBatchInstall(event)}>
            <p>将选中的 <strong>{selectedSkillIds.size}</strong> 个技能默认版本安装到目标技能目录。</p>
            <div className="field-stack">
              <label className="field-label" htmlFor="rec-install-dir">目标技能目录</label>
              <input
                id="rec-install-dir"
                type="text"
                value={installDirectory}
                disabled={installing}
                onChange={(event) => setInstallDirectory(event.target.value)}
                required
              />
              <span className="muted-text">默认为项目下的 <code>.agents/skills</code>，也可改为 <code>.claude/skills</code> 等目录。</span>
            </div>
            <div className="dialog-actions">
              <button type="button" className="secondary" disabled={installing} onClick={() => setInstallDialogOpen(false)}>取消</button>
              <button type="submit" disabled={installing || !installDirectory.trim()}>
                {installing ? <Loading>安装中…</Loading> : "确认安装"}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {intakeSource && (
        <Dialog title="从 GitHub 预览并收录" disableClose={intakeBusy} onClose={() => setIntakeSource(null)}>
          <GitHubIntake
            categories={facets.categories ?? []}
            existingTags={facets.tags ?? []}
            initialLink={intakeSource.url}
            initialSkillId={intakeSource.skillId}
            onBusyChange={setIntakeBusy}
            onComplete={() => {
              setIntakeSource(null);
              setIntakeKey((k) => k + 1);
              setNotice("已收录到本地技能库。");
            }}
          />
        </Dialog>
      )}

      {error && !summaries.length && <Failure error={error} />}
      {confirmDialog}
    </main>
  );
}
