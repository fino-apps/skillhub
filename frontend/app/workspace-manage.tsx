import { useEffect, useState, type FormEvent } from "react";
import { getWorkspaceLink, manageWorkspaceSkill } from "@/generated/api-client";
import { fetchAllSkills, localCandidate, message, type Skill } from "./library-api";
import { Dialog, Menu } from "./skill-ui";
import { Link } from "react-router-dom";

type Status = { linked?: boolean; state?: string; workspaceDigest?: string };
const statusLabels: Record<string, string> = { equal: "已保存", workspace_changed: "有修改", target_changed: "与默认版本不同", both_changed: "两边有变化", no_base: "待比较", unavailable: "状态不可用" };

export function WorkspaceSkillActions({ root, path, name, workspaceId, onCollect, onChanged }: { root: string; path: string; name: string; workspaceId: string; onCollect: () => void; onChanged: () => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    getWorkspaceLink<Status>({ directory: localCandidate(root, path) }, { signal: controller.signal }).then(setStatus).catch((err) => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [root, path]);
  async function remove() {
    if (!status?.workspaceDigest || !window.confirm(`删除工作区中的「${name}」？\n\n${localCandidate(root, path)}\n\n该目录及其文件将被删除，技能库中的内容会保留。`)) return;
    setBusy(true); setError("");
    try { await manageWorkspaceSkill({ action: "delete", directory: root, path, expectedDigest: status.workspaceDigest }); onChanged(); }
    catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  return <div className="workspace-row-actions">
    <span className="workspace-row-status" title={error || undefined}>{error || (!status ? "检查中…" : !status.linked ? "未保存" : statusLabels[status.state || ""] || "待查看")}</span>
    {status && !status.linked && <button className="skillhub-text-button" type="button" onClick={onCollect}>保存</button>}
    {status?.linked && status.state !== "equal" && <Link className="skillhub-text-button" to={`/workspace/skill?${new URLSearchParams({ workspace: workspaceId, path, tab: "versions" })}`}>查看差异</Link>}
    <Menu label={`${name} 更多操作`}><button className="skill-danger" type="button" disabled={busy || !status?.workspaceDigest || path === "."} onClick={() => void remove()}>删除</button></Menu>
  </div>;
}

export function WorkspaceAdd({ root, initialSkillId, onClose, onChanged }: { root: string; initialSkillId?: string; onClose: () => void; onChanged: () => void }) {
  const [mode, setMode] = useState<"library" | "create">("library");
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string[]>(initialSkillId ? [initialSkillId] : []);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetchAllSkills(controller.signal).then(setSkills).catch((err) => { if (!controller.signal.aborted) setError(message(err)); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      if (mode === "create") await manageWorkspaceSkill({ action: "create", directory: root, name: name.trim(), description: description.trim() });
      else {
        for (const id of chosen) {
          const skill = skills.find((item) => item.id === id);
          if (!skill?.defaultVersion?.id) continue;
          await manageWorkspaceSkill({ action: "install", directory: root, skillId: id, versionId: skill.defaultVersion.id });
          setChosen((previous) => previous.filter((item) => item !== id));
          onChanged();
        }
      }
      onChanged(); onClose();
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  const matches = skills.filter((skill) => `${skill.name} ${skill.purpose || ""} ${skill.description || ""}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <Dialog title="添加 Skill" onClose={onClose} disableClose={busy}>
    <div className="workspace-add-tabs" role="group" aria-label="添加方式"><button type="button" aria-pressed={mode === "library"} onClick={() => { setMode("library"); setError(""); }}>从技能库添加</button><button type="button" aria-pressed={mode === "create"} onClick={() => { setMode("create"); setError(""); }}>新建 Skill</button></div>
    <form className="workspace-add-form" onSubmit={(event) => void submit(event)}>
      {mode === "create" ? <><label>名称<input required maxLength={64} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="例如 my-skill" value={name} onChange={(event) => setName(event.target.value)} /></label><p className="skillhub-hint">使用小写字母、数字和连字符。</p><label>用途<textarea required maxLength={1024} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="描述这个 Skill 适合处理什么任务" /></label></> : <>
        <input type="search" aria-label="搜索技能库" placeholder="搜索技能库" value={query} onChange={(event) => setQuery(event.target.value)} />
        {loading ? <p role="status">正在读取技能库…</p> : !matches.length ? <p className="skillhub-hint">{query ? "没有匹配的 Skill。" : "技能库还是空的。"}</p> : <div className="workspace-add-list">{matches.map((skill) => <label key={skill.id}><input type="checkbox" disabled={!skill.defaultVersion?.id || !skill.defaultVersion.available || busy} checked={chosen.includes(skill.id)} onChange={(event) => setChosen((previous) => event.target.checked ? [...previous, skill.id] : previous.filter((id) => id !== skill.id))} /><span><strong>{skill.name}</strong><small>{skill.purpose || skill.description || (!skill.defaultVersion?.available ? "默认版本不可用" : "")}</small></span></label>)}</div>}
      </>}
      {error && <p className="skillhub-alert" role="alert">{error}</p>}
      <p className="skillhub-hint">目标目录：<code>{root}</code></p>
      <div className="workspace-link-actions"><button type="button" className="secondary" disabled={busy} onClick={onClose}>取消</button><button type="submit" disabled={busy || !root || (mode === "library" && !chosen.length)}>{busy ? "处理中…" : mode === "library" ? `添加${chosen.length ? ` (${chosen.length})` : ""}` : "创建"}</button></div>
    </form>
  </Dialog>;
}
