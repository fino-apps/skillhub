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

export type WorkspaceInstallItem = {
  skillId: string;
  skillName: string;
  versionId: string;
};

export function WorkspaceInstall({
  skillId,
  skillName,
  versionId,
  items,
  onClose,
  onAdded,
}: {
  skillId?: string;
  skillName?: string;
  versionId?: string;
  items?: WorkspaceInstallItem[];
  onClose: () => void;
  onAdded: (name: string, count: number) => void;
}) {
  const { state, setState } = useOutletContext<WorkspaceContext>();
  const [selected, setSelected] = useState(state.selected);
  const [sharedPath, setSharedPath] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const installItems: WorkspaceInstallItem[] = items && items.length > 0
    ? items
    : skillId && versionId
      ? [{ skillId, skillName: skillName ?? skillId, versionId }]
      : [];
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
    if (!target || !path || installItems.length === 0) return;
    setBusy(true);
    setError("");
    setProgress("");
    let installed = 0;
    try {
      for (const item of installItems) {
        if (installItems.length > 1) {
          setProgress(`正在添加 ${installed + 1} / ${installItems.length}…`);
        }
        await manageWorkspaceSkill({
          action: "install",
          directory: path,
          skillId: item.skillId,
          versionId: item.versionId,
        });
        installed += 1;
      }
      setState((previous) => ({ ...previous, selected: target.id }));
      onAdded(target.name, installed);
    } catch (err) {
      const detail = message(err);
      setError(installed > 0 ? `已添加 ${installed} / ${installItems.length} 项，后续失败：${detail}` : detail);
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  const firstSkillId = installItems[0]?.skillId ?? "";
  const isBatch = installItems.length > 1;

  return (
    <Dialog title={isBatch ? "批量添加到工作区" : "添加到工作区"} compact disableClose={busy} onClose={onClose}>
      <form className="form-stack" onSubmit={(event) => void submit(event)}>
        <p>
          {isBatch
            ? <>将选中的 <strong>{installItems.length}</strong> 项 Skill 的默认版本添加到工作区。</>
            : <>将 <strong>{installItems[0]?.skillName ?? ""}</strong> 的默认版本添加到工作区。</>}
        </p>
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
              {!busy && firstSkillId && <Link to={`/workspace?add=project&addSkill=${encodeURIComponent(firstSkillId)}`}>添加项目</Link>}
            </div>
            <p className="hint">
              {path ? <code>{path}</code> : loading && target?.id === "user-agents" ? <Loading>正在获取目录…</Loading> : "目录不可用，请先设置工作区。"}
            </p>
          </div>
        </div>
        <Failure error={error} />
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" disabled={busy || !path || installItems.length === 0}>{busy ? <Loading>{progress || "添加中…"}</Loading> : "确认添加"}</button>
        </div>
      </form>
    </Dialog>
  );
}
