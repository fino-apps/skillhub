import { LibraryBig } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { listUserWorkspaces } from "@/generated/api-client";
import { skillGuide } from "./skill-guide";
import { installWorkspaceSkill, message, sourceLabel, type Skill } from "./library-api";
import { Loading } from "./loading";
import { InstalledSkills, type Installed } from "./skill-check";
import { Dialog, Failure } from "./skill-ui";
import { ProjectIcon } from "./workspace-icons";
import { findUserPreset, userPresets } from "./workspace-presets";
import type { Workspace, UserWorkspaceResult, WorkspaceContext } from "./workspace-state";

export function WorkspaceInstall({ skill, items, onClose }: {
  skill?: Skill;
  items?: Skill[];
  onClose: () => void;
}) {
  const { state, setState } = useOutletContext<WorkspaceContext>();
  const [selected, setSelected] = useState(state.selected);
  const [installed, setInstalled] = useState<Installed[]>([]);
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
  const target = state.items.find((item) => item.id === selected) ?? presets.find((item) => item.id === selected);
  const shared = target?.id === "user-agents";
  const path = shared ? sharedPath : target?.path || "";

  useEffect(() => {
    const controller = new AbortController();
    listUserWorkspaces<{ workspaces?: UserWorkspaceResult[] }>({ sharedOnly: true }, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setSharedPath(result.workspaces?.find((item) => item.id === "user-agents")?.path || ""); })
      .catch((err) => { if (!controller.signal.aborted) setError(message(err)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !target || !path || installItems.length === 0) return;
    setBusy(true);
    setError("");
    setProgress("");
    const completed: Installed[] = [];
    try {
      for (const item of installItems) {
        if (installItems.length > 1) {
          setProgress(`正在添加 ${completed.length + 1} / ${installItems.length}…`);
        }
        completed.push(await installWorkspaceSkill(path, item));
      }
      setState((previous) => ({
        ...previous,
        items: previous.items.some((item) => item.id === target.id) ? previous.items : [...previous.items, target],
        selected: target.id,
      }));
      setInstalled(completed);
    } catch (err) {
      const detail = message(err);
      setError(completed.length > 0 ? `已完成 ${completed.length} / ${installItems.length} 项。${detail}` : detail);
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  const first = installItems[0];
  const isBatch = installItems.length > 1;
  const title = isBatch ? `${installItems.length} 个技能` : guide?.title ?? first?.name;
  if (installed.length && target) {
    return <InstalledSkills workspace={{ ...target, path }} items={installed} onClose={onClose} />;
  }

  function choices(items: Workspace[], label: string) {
    return (
      <div className="preset-grid" role="group" aria-label={label}>
        {items.map((item) => {
          const preset = item.scope === "user" && !item.icon ? findUserPreset(item) : undefined;
          return (
            <button key={item.id} type="button" title={item.name} disabled={busy} aria-pressed={selected === item.id} onClick={() => { setSelected(item.id); setError(""); }}>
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

  return (
    <Dialog title="添加到 AI 助手" compact disableClose={busy} onClose={onClose}>
      <form className="form-stack" onSubmit={(event) => void submit(event)}>
        <div className="field-stack">
          <p>在哪里使用 <strong>{title}</strong>？</p>
          {skill && <span className="hint">来源 · {sourceLabel(skill)}</span>}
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
        </div>
        {shared && <p className="hint">只有支持共享技能的助手能读取这里的文件。不确定时，请直接选择助手名称。</p>}
        {path ? (
          <details className="disclosure">
            <summary>安装位置与版本</summary>
            <p className="hint">使用技能库默认版本，缺少目录时自动创建。</p>
            <code>{path}</code>
          </details>
        ) : loading ? <Loading>正在获取安装位置…</Loading> : <p className="hint">位置不可用，请选择其他助手或在工作区设置目录。</p>}
        <Failure error={error} />
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" disabled={busy || !path || !first}>{busy ? <Loading>{progress || "添加中…"}</Loading> : `添加到 ${target?.name ?? "助手"}`}</button>
        </div>
      </form>
    </Dialog>
  );
}
