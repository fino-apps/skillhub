import { useEffect, useState, type FormEvent } from "react";
import { Link, useOutletContext } from "react-router-dom";
import { listUserWorkspaces, manageWorkspaceSkill } from "@/generated/api-client";
import { message } from "./library-api";
import { Dialog } from "./skill-ui";
import type { UserWorkspaceResult, WorkspaceContext } from "./workspace-state";

export function WorkspaceInstall({ skillId, skillName, versionId, onClose, onAdded }: { skillId: string; skillName: string; versionId: string; onClose: () => void; onAdded: (name: string) => void }) {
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
    setBusy(true); setError("");
    try {
      await manageWorkspaceSkill({ action: "install", directory: path, skillId, versionId });
      setState((previous) => ({ ...previous, selected: target.id }));
      onAdded(target.name);
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }

  return <Dialog title="添加到工作区" compact disableClose={busy} onClose={onClose}>
    <form className="workspace-install-form" onSubmit={(event) => void submit(event)}>
      <p>将 <strong>{skillName}</strong> 的默认版本添加到：</p>
      <label>目标工作区<select value={selected} disabled={busy} onChange={(event) => setSelected(event.target.value)}>
        {([ ["user", "用户级"], ["project", "项目"] ] as const).map(([scope, label]) => {
          const items = state.items.filter((item) => item.scope === scope);
          return items.length > 0 && <optgroup key={scope} label={label}>{items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</optgroup>;
        })}
      </select></label>
      <p className="skillhub-hint">目标目录：{path ? <code>{path}</code> : loading && target?.id === "user-agents" ? "正在获取…" : "目录不可用，请先设置工作区。"}</p>
      {!busy && <Link to={`/workspace?add=project&addSkill=${encodeURIComponent(skillId)}`}>添加项目</Link>}
      {error && <p className="skillhub-alert" role="alert">{error}</p>}
      <div className="workspace-link-actions"><button type="button" className="secondary" disabled={busy} onClick={onClose}>取消</button><button type="submit" disabled={busy || !path}>{busy ? "添加中…" : "确认添加"}</button></div>
    </form>
  </Dialog>;
}
