import { t } from "@/i18n";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { getWorkspaceLink, getWorkspaceSkill } from "@/generated/api-client";
import { localCandidate, message, type Skill } from "./library-api";
import { Loading } from "./loading";
import { skillGuide, usageExample, verificationExample } from "./skill-guide";
import { CopyButton, Dialog } from "./skill-ui";
import { useWorkspaceUsage } from "./use-workspace-usage";
import { findUserPreset } from "./workspace-presets";
import { workspaceNavigation, workspaceRecoveryURL, type Workspace } from "./workspace-state";

export type Installed = { name: string; path: string; existing?: boolean; skill?: Skill };
type FileCheck = { name: string; linked?: boolean; skillId?: string; state?: string; problem?: string };

export function destination(workspace: Workspace) {
  if (workspace.scope === "project") return "在助手中打开这个项目，";
  if (workspace.id === "user-agents") return "在支持共享技能的助手中";
  return `在 ${workspace.name} 中`;
}

export function InstalledSkills({ workspace, items, onClose, inWorkspace = false }: {
  workspace: Workspace;
  items: Installed[];
  onClose: () => void;
  inWorkspace?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [checking, setChecking] = useState(false);
  const item = items[index];
  const guide = item.skill && skillGuide(item.skill);
  const assistant = workspace.scope === "user" ? findUserPreset(workspace)?.id : undefined;
  const example = usageExample(item.name, guide, assistant);
  const title = items.every((entry) => entry.existing) ? `「${workspace.name}」已安装相同版本` : `已添加到「${workspace.name}」`;

  if (checking) return <SkillCheck workspace={workspace} item={item} onClose={onClose} onBack={() => setChecking(false)} />;

  return (
    <Dialog title={title} compact onClose={onClose}>
      <div className="form-stack">
        {items.length > 1 && (
          <label>选择要试用的技能（共 {items.length} 项）
            <select value={index} onChange={(event) => setIndex(Number(event.target.value))}>
              {items.map((entry, i) => <option key={entry.path} value={i}>{(entry.skill && skillGuide(entry.skill)?.title) || entry.name}{entry.existing ? "（已安装）" : ""}</option>)}
            </select>
          </label>
        )}
        <p role="status">「{guide?.title ?? item.name}」{item.existing ? "无需重复添加。" : "已安装。"}{destination(workspace)}新建对话，试试下面的示例。</p>
        <div className="field-card">{example}</div>
        {guide?.inputHint && <p className="hint">{guide.inputHint}</p>}
        <div className="action-row">
          <span className="hint">想确认助手能否使用？</span>
          <button type="button" className="text-button" onClick={() => setChecking(true)}>检查技能</button>
        </div>
        <div className="dialog-actions">
          {!inWorkspace && <Link to="/workspace" onClick={onClose}>查看已安装技能</Link>}
          <button type="button" className="secondary" onClick={onClose}>{t("wm.actions.done")}</button>
          <CopyButton value={example} label="复制示例" variant="primary" />
        </div>
      </div>
    </Dialog>
  );
}

export function SkillCheck({ workspace, item, onClose, onBack }: {
  workspace: Workspace;
  item: Installed;
  onClose: () => void;
  onBack?: () => void;
}) {
  const directory = localCandidate(workspace.path, item.path);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<FileCheck>();
  const [error, setError] = useState("");
  const { usage, workspacePath } = useWorkspaceUsage(workspace, revision);

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setError("");
    setResult(undefined);
    void Promise.all([
      getWorkspaceSkill<{ name: string }>({ directory }, options),
      getWorkspaceLink<Omit<FileCheck, "name">>({ directory }, options).catch(() => ({ state: "unknown" })),
    ]).then(([file, link]) => {
      if (controller.signal.aborted) return;
      if (!file.name) setError("未找到技能名称。");
      else setResult({ ...link, name: file.name });
    }, (err) => {
      if (!controller.signal.aborted) setError(message(err));
    });
    return () => controller.abort();
  }, [directory, revision]);

  const assistant = workspace.scope === "user" ? findUserPreset(workspace)?.id : undefined;
  const last = result?.linked && result.skillId ? usage?.records.get(result.skillId) : undefined;
  const named = result && usage?.records.get(result.name.trim().toLowerCase());
  const record = (last || named)?.lastUsedAt;
  const usageText = record
    ? `${last ? "此位置最近一次使用" : "同名技能最近一次使用"}：${new Date(record * 1000).toLocaleString("zh-CN")}`
    : usage ? usage.hint || "近 30 天未查到使用记录" : "正在查询使用记录…";
  const stats = new URLSearchParams({ workspaceScope: workspace.scope, workspacePath, workspaceLabel: workspace.name });
  const versions = new URLSearchParams({ workspace: workspace.id, path: item.path, root: workspace.path, tab: "versions" });
  const changed = result?.linked && result.state !== "equal";
  const prompt = verificationExample(result?.name || item.name, assistant);

  const history = <Link to={workspaceRecoveryURL(workspace, "history")} onClick={onClose}>查看更新记录</Link>;
  const trash = <Link to={workspaceRecoveryURL(workspace, "trash")} onClick={onClose}>查看回收站</Link>;

  return (
    <Dialog title="检查技能" compact onClose={onClose}>
      <div className="form-stack">
        <div className="field-card">
          <div className="field-card-heading">
            <span>{workspace.name} · {item.name}</span>
            <button type="button" className="text-button" disabled={!result && !error} onClick={() => setRevision((n) => n + 1)}>重新检查</button>
          </div>
          <div role="status">
            {error ? "无法读取技能文件" : !result ? <Loading>正在检查文件…</Loading>
              : result.state === "unknown" ? "文件可读取，暂时无法核对版本。请稍后重新检查。"
              : changed ? "文件可读取，请核对版本差异。"
              : result.state === "equal" ? "文件可读取，与技能库默认版本一致。" : "技能文件可读取。"}
          </div>
          {changed && <div>
            <p className="hint">{result.problem || "如有本地修改，请先保存版本，再决定是否恢复。"}</p>
            <Link to={`/workspace/skill?${versions}`} onClick={() => { workspaceNavigation.workspaceId = workspace.id; workspaceNavigation.directory = workspace.path; workspaceNavigation.scroll = 0; onClose(); }}>查看版本与差异</Link>
          </div>}
          {error && <>
            <p className="hint">请确认安装位置可访问。误移出的技能可从回收站恢复，更新后失效可从更新记录恢复原文件。</p>
            <div className="action-row">{trash}{history}</div>
          </>}
          {result && <div className="hint">
            {usageText} · <Link to={`/stats?${stats}`} onClick={onClose}>查看使用情况</Link>
          </div>}
        </div>
        {result && <>
          <div className="field-group">
            <strong>怎样确认助手已识别？</strong>
            <p>{destination(workspace)}新建对话并发送验证指令。查看是否出现「{result.name}」的调用提示，核对回答与技能说明是否一致。</p>
            <p className="hint">这里只能检查文件和历史记录。未查到记录也可能是统计未开启或尚未更新。</p>
          </div>
          <details className="disclosure">
            <summary>助手找不到技能？</summary>
            <div className="field-group">
              <p>{workspace.scope === "project" ? "确认当前打开的是安装技能时选择的项目。" : workspace.id === "user-agents" ? "部分助手不读取共享位置。请从技能库添加到具体的助手。" : "确认使用的是同一台电脑上的对应助手，并检查技能是否被停用。"}</p>
              <p>重新打开助手后再试。如果更新后失效，可恢复原文件。{history}</p>
            </div>
          </details>
        </>}
        <details className="disclosure">
          <summary>安装位置与详情</summary>
          <div className="field-group">
            <code style={{ overflowWrap: "anywhere" }}>{directory}</code>
            {error && <p className="error-text">{error}</p>}
            {result && <p>{prompt}</p>}
          </div>
        </details>
        <div className="dialog-actions">
          {onBack && <button className="secondary" type="button" onClick={onBack}>返回示例</button>}
          {error && !onBack && <button className="secondary" type="button" onClick={onClose}>{t("common.close")}</button>}
          {result && <CopyButton value={prompt} label="复制验证指令" variant="primary" />}
        </div>
      </div>
    </Dialog>
  );
}
