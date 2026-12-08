import { Folder, LibraryBig } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { listUserWorkspaces, manageWorkspaceSkill } from "@/generated/api-client";
import { message } from "./library-api";
import { Loading } from "./loading";
import { Dialog, Failure } from "./skill-ui";
import { ProjectIcon } from "./workspace-icons";
import { findUserPreset } from "./workspace-presets";
import type { UserWorkspaceResult, WorkspaceContext } from "./workspace-state";

export function WorkspaceInstall({
  skillId,
  skillName,
  versionId,
  onClose,
  onAdded,
}: {
  skillId: string;
  skillName: string;
  versionId: string;
  onClose: () => void;
  onAdded: (name: string) => void;
}) {
  const { state, setState } = useOutletContext<WorkspaceContext>();
  const [selected, setSelected] = useState(state.selected);
  const [sharedPath, setSharedPath] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const target = state.items.find((item) => item.id === selected);
  const path = target?.id === "user-agents" ? sharedPath : target?.path || "";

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
    if (!target || !path) return;
    setBusy(true);
    setError("");
    try {
      await manageWorkspaceSkill({ action: "install", directory: path, skillId, versionId });
      setState((previous) => ({ ...previous, selected: target.id }));
      onAdded(target.name);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="添加到工作区" compact disableClose={busy} onClose={onClose}>
      <form className="form-stack" onSubmit={(event) => void submit(event)}>
        <p>将 <strong>{skillName}</strong> 的默认版本添加到工作区。</p>
        <div className="workspace-install-targets">
          {([["user", "用户级工作区"], ["project", "项目工作区"]] as const).map(([scope, label]) => {
            const items = state.items.filter((item) => item.scope === scope);
            return items.length > 0 && (
              <div className="field-stack" key={scope}>
                <span className="field-label">{label}</span>
                <div className="preset-grid" role="group" aria-label={label}>
                  {items.map((item) => {
                    const preset = item.scope === "user" && !item.icon ? findUserPreset(item) : undefined;
                    return (
                      <button key={item.id} type="button" title={item.name} disabled={busy} aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}>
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
              </div>
            );
          })}
        </div>
        <div className="field-stack">
          <span className="field-label">目标目录</span>
          <div className="field-card">
            <div className="field-card-heading">
              <Folder size={19} strokeWidth={1.7} aria-hidden="true" />
              <span>{target?.name || "工作区"}</span>
              {!busy && <Link to={`/workspace?add=project&addSkill=${encodeURIComponent(skillId)}`}>添加项目</Link>}
            </div>
            <p className="hint">
              {path ? <code>{path}</code> : loading && target?.id === "user-agents" ? <Loading>正在获取目录…</Loading> : "目录不可用，请先设置工作区。"}
            </p>
          </div>
        </div>
        <Failure error={error} />
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" disabled={busy || !path}>{busy ? <Loading>添加中…</Loading> : "确认添加"}</button>
        </div>
      </form>
    </Dialog>
  );
}
