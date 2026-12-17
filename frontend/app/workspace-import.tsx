import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { commitWorkspaceImport, compareSkills, getWorkspaceLink, previewWorkspaceImport, setWorkspaceLink } from "@/generated/api-client";
import { isDesktop } from "@/lib/config";
import { CompareResults, CompareSnapshot, type Change } from "./compare-panel";
import { fetchAllSkills, libraryNavigation, message, type Skill } from "./library-api";
import { Loading } from "./loading";
import { Dialog } from "./skill-ui";

type Candidate = { skillId: string; name: string; source?: string; sameSource?: boolean; sameName?: boolean; matchingVersionId?: string; snapshotAvailable?: boolean; defaultVersionId?: string };
type Preview = { name: string; digest: string; revision: string; candidates?: Candidate[] };
type Row = { directory: string; preview?: Preview; choice: string; linked?: boolean; error?: string; done?: string };
type Props = { project?: { name: string; path: string }; directories: string[]; onClose: () => void; onComplete: (completed: string[]) => void };

function initialChoice(preview: Preview) {
  const candidates = preview.candidates ?? [];
  if (candidates.length === 1 && candidates[0].matchingVersionId && candidates[0].snapshotAvailable) return `version:${candidates[0].skillId}`;
  return candidates.length ? "" : "new";
}

export default function WorkspaceImport({ project, directories, onClose, onComplete }: Props) {
  const [rows, setRows] = useState<Row[]>(() => directories.map((directory) => ({ directory, choice: "" })));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [allSkills, setAllSkills] = useState<Skill[] | null>(null);
  const [skillsError, setSkillsError] = useState("");
  const [comparison, setComparison] = useState<{ key: string; changes?: Change[]; leftDigest?: string; rightDigest?: string; error?: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let next = 0;
    async function worker() {
      while (next < directories.length && !controller.signal.aborted) {
        const directory = directories[next++];
        try {
          const link = await getWorkspaceLink<{ linked?: boolean }>({ directory }, { signal: controller.signal });
          if (link.linked) {
            if (!controller.signal.aborted) setRows((current) => current.map((row) => row.directory === directory ? { directory, choice: "", linked: true } : row));
            continue;
          }
          const preview = await previewWorkspaceImport<Preview>({ directory }, { signal: controller.signal });
          if (!controller.signal.aborted) setRows((current) => current.map((row) => row.directory === directory ? { directory, preview, choice: initialChoice(preview) } : row));
        } catch (error) {
          if (!controller.signal.aborted) setRows((current) => current.map((row) => row.directory === directory ? { ...row, error: message(error) } : row));
        }
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, directories.length) }, worker)).then(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [directories]);

  async function refresh(directory: string) {
    setBusy(true);
    try {
      const link = await getWorkspaceLink<{ linked?: boolean }>({ directory });
      if (link.linked) {
        setRows((current) => current.map((row) => row.directory === directory ? { directory, choice: "", linked: true } : row));
        return;
      }
      const preview = await previewWorkspaceImport<Preview>({ directory });
      setRows((current) => current.map((row) => row.directory === directory ? { directory, preview, choice: initialChoice(preview) } : row));
    } catch (error) {
      setRows((current) => current.map((row) => row.directory === directory ? { ...row, error: message(error) } : row));
    } finally {
      setBusy(false);
    }
  }

  async function compare(row: Row, candidate: Candidate) {
    if (!candidate.defaultVersionId) return;
    const key = `${row.directory}\n${candidate.skillId}`;
    setComparison({ key });
    try {
      const result = await compareSkills<{ files?: Change[]; leftDigest?: string; rightDigest?: string }>({ left: { versionId: candidate.defaultVersionId }, right: { localPath: row.directory } });
      setComparison((current) => current?.key === key ? { key, changes: result.files ?? [], leftDigest: result.leftDigest, rightDigest: result.rightDigest } : current);
    } catch (error) {
      setComparison((current) => current?.key === key ? { key, error: message(error) } : current);
    }
  }

  async function commit() {
    setBusy(true);
    const completed: string[] = rows.filter((row) => !!row.done).map((row) => row.directory);
    for (const row of rows) {
      if (row.done || row.error || !row.preview || !row.choice || row.choice === "other:") continue;
      if (row.choice === "skip") {
        completed.push(row.directory);
        setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, done: "已跳过" } : item));
        continue;
      }
      const [action, targetSkillId = ""] = row.choice.split(":");
      try {
        const result = action === "link" || action === "other"
          ? { created: false, skillId: targetSkillId }
          : await commitWorkspaceImport<{ created?: boolean; skillId?: string }>({ directory: row.directory, digest: row.preview.digest, revision: row.preview.revision, action, targetSkillId, project });
        if (result.skillId) await setWorkspaceLink({ directory: row.directory, skillId: result.skillId, expectedDigest: row.preview.digest });
        completed.push(row.directory);
        libraryNavigation.revision += 1;
        setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, done: action === "link" || action === "other" ? "已关联" : result.created ? action === "new" ? "已收录并关联" : "已保存版本并关联" : "已关联已有版本" } : item));
      } catch (error) {
        setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, error: `${message(error)}。请重新预览后再试。` } : item));
      }
    }
    onComplete(completed);
    setBusy(false);
  }

  const pending = rows.filter((row) => !row.done);
  const canCommit = pending.some((row) => row.preview && !row.error && row.choice && row.choice !== "other:");
  const linkedCount = rows.filter((row) => row.linked).length;
  const doneCount = rows.filter((row) => !!row.done).length;
  const errorCount = rows.filter((row) => !!row.error).length;
  const availableCount = rows.filter((row) => row.preview && !row.error && !row.done).length;
  const allLinked = !loading && linkedCount === rows.length;
  const ready = pending.filter((row) => row.preview && !row.error);
  const exact = ready.filter((row) => row.preview?.candidates?.some((item) => item.matchingVersionId && item.snapshotAvailable)).length;
  const fresh = ready.filter((row) => !row.preview?.candidates?.length).length;
  const uncertain = ready.filter((row) => row.preview?.candidates?.length && !row.preview.candidates.some((item) => item.matchingVersionId && item.snapshotAvailable)).length;

  const summaryParts = [
    availableCount > 0 || (linkedCount === 0 && doneCount === 0 && errorCount === 0) ? `可处理 ${availableCount} 项` : "",
    linkedCount > 0 ? `已保存 ${linkedCount} 项` : "",
    doneCount > 0 ? `已完成 ${doneCount} 项` : "",
    errorCount > 0 ? `失败 ${errorCount} 项` : "",
  ].filter(Boolean);
  const detailParts = [
    fresh > 0 ? `新增 ${fresh}` : "",
    exact > 0 ? `内容已存在 ${exact}` : "",
    uncertain > 0 ? `待确认 ${uncertain}` : "",
  ].filter(Boolean);

  return (
    <Dialog title="保存到技能库" className="workspace-import-dialog" focusDialog onClose={onClose} disableClose={busy}>
      <div className="form-stack">
        <div className="dialog-summary">
          {loading ? (
            <p className="workspace-import-summary-main" role="status"><Loading>正在检查技能库…</Loading></p>
          ) : (
            <p className="workspace-import-summary-main">
              <span>{summaryParts.join(" · ")}</span>
              {detailParts.length > 0 && <span className="workspace-import-summary-detail">（{detailParts.join(" · ")}）</span>}
            </p>
          )}
          <p className="hint">
            {allLinked
              ? "所选 Skill 均已保存，可在详情中管理版本。"
              : project
                ? "保存或复用版本时会记录贡献项目；仅关联不计入。"
                : "仅关联已有条目时不会写入新版本；未选择或预览失败的条目会保留。"}
          </p>
          {project && (
            <p className="dialog-summary-meta">
              <span>贡献项目</span>
              <strong>{project.name}</strong>
              <code>{project.path}</code>
            </p>
          )}
          {isDesktop && rows.some((row) => row.preview?.candidates?.length) && (
            <p className="hint">点击技能名称会在当前窗口打开详情，并关闭此预览。</p>
          )}
        </div>
        <div className="workspace-import-list">
          {rows.map((row) => {
            const rowName = row.preview?.name || row.directory.split("/").pop() || row.directory;
            const hasExact = !!row.preview?.candidates?.some((item) => item.matchingVersionId && item.snapshotAvailable);
            const hasCandidates = !!row.preview?.candidates?.length;
            const statusBadge = row.done
              ? { label: row.done, className: "badge is-ok", isStatus: true }
              : row.linked
                ? { label: "已关联，将跳过", className: "badge", isStatus: true }
                : row.error
                  ? { label: "预览失败", className: "badge is-danger", isStatus: false }
                  : row.preview
                    ? hasExact
                      ? { label: "内容已存在", className: "badge is-ok", isStatus: false }
                      : hasCandidates
                        ? { label: "待确认", className: "badge is-accent", isStatus: false }
                        : { label: "新增", className: "badge", isStatus: false }
                    : null;

            return (
              <section className="workspace-import-item" key={row.directory}>
                <div className="workspace-import-row">
                  <div className="workspace-import-info">
                    <div className="workspace-import-heading">
                      <strong>{rowName}</strong>
                      {statusBadge && (
                        <span className={statusBadge.className} role={statusBadge.isStatus ? "status" : undefined}>
                          {statusBadge.label}
                        </span>
                      )}
                    </div>
                    <code className="workspace-import-path">{row.directory}</code>
                  </div>
                  {row.preview && !row.done && (
                    <label className="workspace-import-action">
                      <span>处理方式</span>
                      <select
                        value={row.choice.startsWith("other:") ? "other" : row.choice}
                        disabled={busy || !!row.error}
                        onChange={(event) => {
                          const choice = event.target.value === "other" ? "other:" : event.target.value;
                          setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, choice } : item));
                          if (choice === "other:" && !allSkills) {
                            setSkillsError("");
                            void fetchAllSkills().then(setAllSkills).catch((error) => setSkillsError(message(error)));
                          }
                        }}
                      >
                        <option value="" disabled>请选择处理方式</option>
                        <option value="skip">跳过</option>
                        <option value="other">关联其他技能库条目…</option>
                        {row.preview.candidates?.map((item) => <option key={`link:${item.skillId}`} value={`link:${item.skillId}`}>关联已有 Skill · {item.name}</option>)}
                        {!row.preview.candidates?.some((item) => item.sameSource) && <option value="new">独立收录</option>}
                        {row.preview.candidates?.map((item) => (
                          <option key={item.skillId} value={`version:${item.skillId}`}>
                            {item.matchingVersionId ? (item.snapshotAvailable ? "使用已有版本" : "补齐快照") : "保存为新版本"} · {item.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                {row.error && (
                  <div className="inline-alert" role="alert">
                    <span>{row.error}</span>
                    <button type="button" className="text-button" disabled={busy} onClick={() => void refresh(row.directory)}>重新预览</button>
                  </div>
                )}
                {row.preview && !row.done && (
                  <>
                    {row.choice.startsWith("other:") && !allSkills && !skillsError && (
                      <p role="status"><Loading>正在加载技能库…</Loading></p>
                    )}
                    {row.choice.startsWith("other:") && (
                      <label className="workspace-import-action workspace-import-secondary-action">
                        <span>选择技能库条目</span>
                        <select
                          value={row.choice.slice(6)}
                          disabled={busy || !allSkills}
                          onChange={(event) => setRows((current) => current.map((item) => item.directory === row.directory ? { ...item, choice: `other:${event.target.value}` } : item))}
                        >
                          <option value="">{skillsError ? "加载失败" : allSkills ? "请选择" : "正在加载…"}</option>
                          {allSkills?.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.id.slice(0, 8)}</option>)}
                        </select>
                        {skillsError && <span className="error-text" role="alert">{skillsError}，请重新选择“关联其他技能库条目”。</span>}
                      </label>
                    )}
                    {!!row.preview.candidates?.length && (
                      <div className="workspace-import-candidates">
                        {row.preview.candidates.map((candidate) => (
                          <div className="workspace-import-candidate" key={candidate.skillId}>
                            <div>
                              <Link
                                to={`/skills/${candidate.skillId}`}
                                target={isDesktop ? undefined : "_blank"}
                                rel={isDesktop ? undefined : "noreferrer"}
                                title={isDesktop ? "在当前窗口查看，将关闭导入预览" : undefined}
                              >
                                {candidate.name}
                              </Link>
                              <span> · {candidate.matchingVersionId ? (candidate.snapshotAvailable ? "内容相同" : "内容相同，快照缺失或损坏") : candidate.sameSource ? "来源相同，内容有差异" : "名称相同，待确认"}</span>
                              {candidate.source && <small>{candidate.source}</small>}
                            </div>
                            {candidate.defaultVersionId && !candidate.matchingVersionId && (
                              <button type="button" className="text-button" disabled={busy} onClick={() => void compare(row, candidate)}>查看差异</button>
                            )}
                            {comparison?.key === `${row.directory}\n${candidate.skillId}` && (
                              <div className="workspace-import-comparison">
                                {comparison.error ? <p className="error-text" role="alert">{comparison.error}</p> : comparison.changes ? (
                                  comparison.changes.length ? (
                                    <div className="form-stack">
                                      <div className="compare-sources">
                                        <CompareSnapshot label="技能库默认版本" digest={comparison.leftDigest} />
                                        <CompareSnapshot label="当前工作区" digest={comparison.rightDigest} />
                                      </div>
                                      <p className="hint">删除：技能库默认版本 · 新增：当前工作区</p>
                                      <CompareResults files={comparison.changes} />
                                    </div>
                                  ) : <p className="hint">内容相同。</p>
                                ) : <p role="status"><Loading>正在比较…</Loading></p>}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </section>
            );
          })}
        </div>
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>关闭</button>
          {!allLinked && (
            <button type="button" disabled={loading || busy || !canCommit} onClick={() => void commit()}>
              {busy ? <Loading>处理中…</Loading> : "确认处理"}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
