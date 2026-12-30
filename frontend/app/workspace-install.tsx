import { LibraryBig } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { listUserWorkspaces } from "@/generated/api-client";
import { installWorkspaceSkill, message, sourceLabel, type Skill } from "./library-api";
import { Loading } from "./loading";
import { destination, InstalledSkills, SkillCheck, type Installed } from "./skill-check";
import { CopyButton, Dialog, Failure } from "./skill-ui";
import { skillGuide, usageExample } from "./skill-guide";
import { ProjectIcon } from "./workspace-icons";
import { findUserPreset, userPresets } from "./workspace-presets";
import { workspaceDirectories, workspaceNavigation, type Workspace, type UserWorkspaceResult, type WorkspaceContext } from "./workspace-state";

type InstalledTarget = {
  workspace: Workspace;
  items: Installed[];
};

function targetStatus(items: Installed[]) {
  if (items.every((item) => item.existing)) return "已安装相同版本";
  if (items.some((item) => item.existing)) return "部分已安装";
  return "已添加";
}

function MultiInstalledSkills({ results, onClose }: {
  results: InstalledTarget[];
  onClose: () => void;
}) {
  const [targetIndex, setTargetIndex] = useState(0);
  const [skillIndex, setSkillIndex] = useState(0);
  const [checking, setChecking] = useState(false);
  const current = results[targetIndex];
  const item = current.items[skillIndex];
  const guide = item.skill && skillGuide(item.skill);
  const assistant = current.workspace.scope === "user" ? findUserPreset(current.workspace)?.id : undefined;
  const example = usageExample(item.name, guide, assistant);
  const allExisting = results.every((entry) => entry.items.every((skill) => skill.existing));
  const title = allExisting ? `${results.length} 个位置均已安装相同版本` : `已添加到 ${results.length} 个位置`;

  if (checking) {
    return (
      <SkillCheck
        workspace={current.workspace}
        item={item}
        onClose={onClose}
        onBack={() => setChecking(false)}
      />
    );
  }

  return (
    <Dialog title={title} compact onClose={onClose}>
      <div className="form-stack">
        <label>查看目标（共 {results.length} 个位置）
          <select value={targetIndex} onChange={(event) => setTargetIndex(Number(event.target.value))}>
            {results.map((entry, index) => (
              <option key={entry.workspace.id} value={index}>
                {entry.workspace.name}（{targetStatus(entry.items)}）
              </option>
            ))}
          </select>
        </label>
        {current.items.length > 1 && (
          <label>选择要试用的技能（共 {current.items.length} 项）
            <select value={skillIndex} onChange={(event) => setSkillIndex(Number(event.target.value))}>
              {current.items.map((entry, index) => (
                <option key={entry.path} value={index}>
                  {(entry.skill && skillGuide(entry.skill)?.title) || entry.name}{entry.existing ? "（已安装）" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <p role="status">
          「{guide?.title ?? item.name}」{item.existing ? "在当前位置无需重复添加。" : "已在当前位置安装。"}
          {destination(current.workspace)}新建对话，试试下面的示例。
        </p>
        <div className="field-card">{example}</div>
        {guide?.inputHint && <p className="hint">{guide.inputHint}</p>}
        <div className="action-row">
          <span className="hint">想确认当前助手能否使用？</span>
          <button type="button" className="text-button" onClick={() => setChecking(true)}>检查技能</button>
        </div>
        <div className="dialog-actions">
          <Link to="/workspace" onClick={onClose}>查看已安装技能</Link>
          <button type="button" className="secondary" onClick={onClose}>完成</button>
          <CopyButton value={example} label="复制示例" variant="primary" />
        </div>
      </div>
    </Dialog>
  );
}

export function WorkspaceInstall({ skill, items, onClose }: {
  skill?: Skill;
  items?: Skill[];
  onClose: () => void;
}) {
  const { state, setState } = useOutletContext<WorkspaceContext>();
  const [selected, setSelected] = useState<string[]>(() => (state.selected ? [state.selected] : []));
  const [projectDirectories, setProjectDirectories] = useState<Record<string, string>>({});
  const [results, setResults] = useState<InstalledTarget[]>([]);
  const [sharedPath, setSharedPath] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const installItems = items ?? (skill?.defaultVersion?.available ? [skill] : []);
  const guide = skill && skillGuide(skill);
  const users = state.items.filter((item) => item.scope === "user");
  const assistants = users.filter((item) => item.id !== "user-agents");
  const projects = state.items.filter((item) => item.scope === "project");
  const home = sharedPath.match(/^(.*)\/\.agents\/skills\/?$/)?.[1];
  const presets: Workspace[] = home ? userPresets
    .filter((preset) => !users.some((item) => item.id === `auto-user-${preset.id}` || findUserPreset(item)?.id === preset.id))
    .map((preset) => ({ id: `auto-user-${preset.id}`, name: preset.name, scope: "user", path: `${home}/${preset.path}` })) : [];
  const allTargets = [...state.items, ...presets];
  const targets = selected
    .map((id) => allTargets.find((item) => item.id === id))
    .filter((item): item is Workspace => Boolean(item));
  const resolvedTargets = targets.map((target) => ({
    target,
    path: target.id === "user-agents" ? sharedPath : projectDirectories[target.id] || target.path || "",
  }));
  const readyTargets = resolvedTargets.filter((entry) => Boolean(entry.path));
  const hasShared = targets.some((target) => target.id === "user-agents");
  const hasMissingPath = targets.length > 0 && readyTargets.length < targets.length;
  const canSubmit = !busy && readyTargets.length > 0 && !hasMissingPath && Boolean(installItems[0]);

  useEffect(() => {
    const controller = new AbortController();
    listUserWorkspaces<{ workspaces?: UserWorkspaceResult[] }>({ sharedOnly: true }, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setSharedPath(result.workspaces?.find((item) => item.id === "user-agents")?.path || ""); })
      .catch((err) => { if (!controller.signal.aborted) setError(message(err)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  function toggleTarget(id: string) {
    setSelected((previous) => (
      previous.includes(id)
        ? previous.filter((item) => item !== id)
        : [...previous, id]
    ));
    setError("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError("");
    setProgress("");
    const total = readyTargets.length * installItems.length;
    let done = 0;
    let activeTargetName = "";
    const completedTargets: InstalledTarget[] = [];
    const syncCompletedTargets = (selectLast: boolean) => {
      if (completedTargets.length === 0) return;
      if (selectLast) {
        const last = completedTargets[completedTargets.length - 1].workspace;
        workspaceNavigation.workspaceId = last.id;
        workspaceNavigation.directory = last.path;
        workspaceNavigation.scroll = 0;
      }
      setState((previous) => {
        const existingIds = new Set(previous.items.map((item) => item.id));
        const added = completedTargets
          .map((entry) => entry.workspace)
          .filter((workspace) => !existingIds.has(workspace.id));
        return {
          ...previous,
          items: added.length > 0 ? [...previous.items, ...added] : previous.items,
          selected: selectLast ? completedTargets[completedTargets.length - 1].workspace.id : previous.selected,
        };
      });
    };
    try {
      for (const { target, path } of readyTargets) {
        activeTargetName = target.name;
        const installed: Installed[] = [];
        for (const item of installItems) {
          if (total > 1) {
            setProgress(`正在添加 ${done + 1} / ${total}…`);
          }
          installed.push(await installWorkspaceSkill(path, item));
          done += 1;
        }
        completedTargets.push({
          workspace: { ...target, path },
          items: installed,
        });
      }
      syncCompletedTargets(true);
      setResults(completedTargets);
    } catch (err) {
      syncCompletedTargets(false);
      const detail = message(err);
      const targetHint = activeTargetName ? `添加到「${activeTargetName}」时失败。` : "";
      setError(done > 0 ? `已完成 ${done} / ${total} 项。${targetHint}${detail}` : `${targetHint}${detail}`);
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  const first = installItems[0];
  const isBatch = installItems.length > 1;
  const title = isBatch ? `${installItems.length} 个技能` : guide?.title ?? first?.name;
  if (results.length === 1) {
    return <InstalledSkills workspace={results[0].workspace} items={results[0].items} onClose={onClose} />;
  }
  if (results.length > 1) {
    return <MultiInstalledSkills results={results} onClose={onClose} />;
  }

  function choices(items: Workspace[], label: string) {
    return (
      <div className="preset-grid" role="group" aria-label={label}>
        {items.map((item) => {
          const preset = item.scope === "user" && !item.icon ? findUserPreset(item) : undefined;
          const isSelected = selected.includes(item.id);
          return (
            <button key={item.id} type="button" title={item.name} disabled={busy} aria-pressed={isSelected} onClick={() => toggleTarget(item.id)}>
              {preset ? (
                <img className={"monochrome" in preset ? "workspace-brand-monochrome" : undefined} src={preset.icon} alt="" />
              ) : item.id === "user-agents" && !item.icon ? (
                <LibraryBig size={18} strokeWidth={1.7} aria-hidden="true" />
              ) : (
                <ProjectIcon icon={item.icon} color={item.iconColor} size={18} />
              )}
              <span>{item.name}</span>
            </button>
          );
        })}
      </div>
    );
  }

  const submitLabel = targets.length === 1
    ? `添加到 ${targets[0].name}`
    : targets.length > 1
      ? `添加到 ${targets.length} 个位置`
      : "添加到助手";

  return (
    <Dialog title="添加到 AI 助手" compact disableClose={busy} onClose={onClose}>
      <form className="form-stack" onSubmit={(event) => void submit(event)}>
        <div className="field-stack">
          <p>在哪里使用 <strong>{title}</strong>？</p>
          <span className="hint">{skill ? `来源 · ${sourceLabel(skill)} · 可多选` : "可同时选择多个助手或项目"}</span>
        </div>
        <div className="workspace-install-targets">
          {choices([...assistants, ...users.filter((item) => item.id === "user-agents")], "我的助手与共享位置")}
          {presets.length > 0 && (
            <details className="disclosure" open={!assistants.length || undefined}>
              <summary>其他助手</summary>
              <p className="hint">这些是常用安装位置，请选择你正在使用的助手。</p>
              {choices(presets, "其他助手")}
            </details>
          )}
          <details className="disclosure" open={projects.some((item) => item.id === state.selected) || undefined}>
            <summary>仅在指定项目中使用</summary>
            {projects.length > 0 && choices(projects, "项目工作区")}
            {!busy && first && !isBatch && <Link to={`/workspace?add=project&addSkill=${encodeURIComponent(first.id)}`}>添加项目</Link>}
            {!projects.length && isBatch && <p className="hint">请先在工作区添加项目。</p>}
          </details>
          {targets.filter((item) => item.scope === "project" && workspaceDirectories(item).length > 1).map((item) => <label key={item.id}>
            {item.name}的技能目录
            <select value={projectDirectories[item.id] || item.path} disabled={busy} onChange={(event) => setProjectDirectories((current) => ({ ...current, [item.id]: event.target.value }))}>
              {workspaceDirectories(item).map((dir) => <option key={dir} value={dir}>{dir}</option>)}
            </select>
          </label>)}
        </div>
        {hasShared && <p className="hint">只有支持共享技能的助手能读取这里的文件。不确定时，请直接选择助手名称。</p>}
        {targets.length === 0 ? (
          <p className="hint">请至少选择一个助手或项目。</p>
        ) : hasMissingPath ? (
          loading ? <Loading>正在获取安装位置…</Loading> : <p className="hint">部分位置不可用，请取消不可用项或在工作区设置目录。</p>
        ) : (
          <details className="disclosure">
            <summary>安装位置与版本</summary>
            <p className="hint">使用技能库默认版本，缺少目录时自动创建。</p>
            {readyTargets.length === 1 ? (
              <code>{readyTargets[0].path}</code>
            ) : (
              <div className="field-group">
                {readyTargets.map(({ target, path }) => (
                  <div key={target.id}>
                    <div className="hint">{target.name}</div>
                    <code>{path}</code>
                  </div>
                ))}
              </div>
            )}
          </details>
        )}
        <Failure error={error} />
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" disabled={!canSubmit}>{busy ? <Loading>{progress || "添加中…"}</Loading> : submitLabel}</button>
        </div>
      </form>
    </Dialog>
  );
}
