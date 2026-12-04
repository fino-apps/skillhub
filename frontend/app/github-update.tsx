import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { checkGitHubUpdates, getGitHubUpdate, getGitHubUpdateSettings, listGitHubUpdates, setGitHubUpdate } from "@/generated/api-client";
import { message } from "./library-api";
import { Failure } from "./skill-ui";
import type { GitHubSettings } from "./github-update-types";

export type GitHubUpdate = {
  skillId: string; policy: string; sourceRef: string; state: string; commitSha?: string;
  matchingVersionId?: string; checkedAt?: string | number; attemptedAt?: string | number;
  checkError?: string; saveError?: string;
};

function normalizeGitHubUpdate(update: GitHubUpdate): GitHubUpdate {
  return { ...update, sourceRef: update.sourceRef || "" };
}

function watchGitHubUpdates(load: () => void) {
  let timer: number;
  let fastUntil = 0;
  const schedule = () => {
    window.clearTimeout(timer);
    if (document.hidden) return;
    timer = window.setTimeout(() => {
      load();
      schedule();
    }, Date.now() < fastUntil ? 30_000 : 300_000);
  };
  const onChecked = () => {
    fastUntil = Date.now() + 120_000;
    if (!document.hidden) load();
    schedule();
  };
  const onVisibilityChange = () => {
    if (!document.hidden) load();
    schedule();
  };
  schedule();
  window.addEventListener("skillhub-update-checked", onChecked);
  document.addEventListener("visibilitychange", onVisibilityChange);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("skillhub-update-checked", onChecked);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}

export function useGitHubUpdate(skillId: string, revision = 0) {
  const [update, setUpdate] = useState<GitHubUpdate | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let sequence = 0;
    const load = () => {
      const current = ++sequence;
      void getGitHubUpdate<{ update: GitHubUpdate }>({ skillId }, { signal: controller.signal }).then((result) => {
        if (!controller.signal.aborted && current === sequence) { setUpdate(normalizeGitHubUpdate(result.update)); setError(""); }
      }, (err) => { if (!controller.signal.aborted && current === sequence) setError(message(err)); });
    };
    load();
    const stopWatching = watchGitHubUpdates(load);
    return () => { controller.abort(); stopWatching(); };
  }, [skillId, revision, refresh]);
  return { update, error, reload: () => setRefresh((value) => value + 1) };
}

export function useGitHubUpdates(ids: string[]) {
  const [updates, setUpdates] = useState<Record<string, GitHubUpdate>>({});
  const key = JSON.stringify(ids);
  useEffect(() => {
    const controller = new AbortController();
    const selected: string[] = JSON.parse(key);
    let sequence = 0;
    async function load() {
      const current = ++sequence;
      try {
        const groups = [];
        for (let offset = 0; offset < selected.length; offset += 100) {
          groups.push(await listGitHubUpdates<{ updates?: GitHubUpdate[] }>({ skillIds: selected.slice(offset, offset + 100) }, { signal: controller.signal }));
        }
        if (!controller.signal.aborted && current === sequence) setUpdates(Object.fromEntries(groups.flatMap((group) => group.updates ?? []).map((update) => [update.skillId, normalizeGitHubUpdate(update)])));
      } catch { /* Keep the last known statuses until the next refresh. */ }
    }
    void load();
    const stopWatching = watchGitHubUpdates(() => void load());
    return () => { controller.abort(); stopWatching(); };
  }, [key]);
  return updates;
}

export function GitHubUpdateBadge({ skillId, library, update }: { skillId: string; library: string; update?: GitHubUpdate }) {
  if (!update || (update.state !== "available" && update.state !== "saved" && !update.checkError && !update.saveError)) return null;
  const label = update.state === "available" ? "有新版本" : update.state === "saved" ? "上游版本已保存" : "检查失败";
  const destination = update.state === "available" ? "&update=1" : update.state === "saved" && update.matchingVersionId ? `&version=${encodeURIComponent(update.matchingVersionId)}` : "";
  return <Link className="skillhub-text-button" to={`/skills/${encodeURIComponent(skillId)}?tab=versions${destination}`}
    state={{ library, updateCommit: update.commitSha, updateRef: update.sourceRef }}>{label}{update.checkError ? "（上次结果）" : ""}</Link>;
}

export function GitHubUpdateAction({ skillId, revision, onOpen }: {
  skillId: string; revision: number; onOpen: (update: GitHubUpdate | null) => void;
}) {
  const { update, error, reload } = useGitHubUpdate(skillId, revision);
  const [editing, setEditing] = useState(false);
  const [policy, setPolicy] = useState("follow");
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState("");
  const [settings, setSettings] = useState<GitHubSettings | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const load = () => void getGitHubUpdateSettings<GitHubSettings>({}, { signal: controller.signal }).then((result) => {
      if (!controller.signal.aborted) setSettings(result);
    }, () => {});
    load();
    window.addEventListener("skillhub-update-settings-changed", load);
    return () => { controller.abort(); window.removeEventListener("skillhub-update-settings-changed", load); };
  }, [skillId, revision]);

  function edit() {
    if (!update || error) return;
    setPolicy(update.policy || "follow"); setRef(update.sourceRef || ""); setEditing(true);
  }
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy("save"); setActionError("");
    try { await setGitHubUpdate({ skillId, policy, sourceRef: ref }); setEditing(false); reload(); }
    catch (err) { setActionError(message(err)); } finally { setBusy(""); }
  }
  async function check() {
    setBusy("check"); setActionError("");
    try { await checkGitHubUpdates({ skillId }); }
    catch (err) { setActionError(message(err)); }
    finally { setBusy(""); reload(); window.dispatchEvent(new Event("skillhub-update-checked")); }
  }
  const labels: Record<string, string> = { unchecked: "尚未检查", current: "与默认版本一致", available: "有新版本", saved: "上游版本已保存", unknown: "无法比较版本" };
  const effective = update?.policy === "follow" ? (settings?.enabled ? settings.autoSave ? "save" : "notify" : "off") : update?.policy;
  const interval = settings?.intervalHours === 1 ? "每小时" : settings?.intervalHours === 168 ? "每周" : "每天";
  const effectiveLabel = !settings || !update ? "" : /^[0-9a-f]{40}$/i.test(update.sourceRef || "") ? "当前：固定 commit，不自动检查" : effective === "off" ? "当前：暂停自动检查" : effective === "save" ? `当前：${interval}自动保存` : `当前：${interval}检查并提示`;
  return <>
    <span className="skillhub-hint" role="status">{update ? labels[update.state] || "尚未检查" : error || "读取更新状态…"}{update?.checkError ? update.checkedAt ? "（检查失败，上次结果可能过期）" : "（首次检查失败）" : ""}</span>
    <button type="button" className="secondary" onClick={() => onOpen(update)}>{update?.state === "available" ? "预览更新" : update?.state === "saved" ? "查看已保存版本" : "导入版本"}</button>
    <button type="button" className="skillhub-text-button" disabled={!!busy} onClick={() => void check()}>{busy === "check" ? "检查中…" : "立即检查"}</button>
    <button type="button" className="skillhub-text-button" disabled={!update || !!error || !!busy} onClick={edit}>更新设置</button>
    {effectiveLabel && <span className="skillhub-hint">{effectiveLabel}</span>}
    {(error || actionError) && <Failure error={actionError || error} />}
    {update?.checkError && <Failure error={`检查失败：${update.checkError}`} />}
    {update?.saveError && <Failure error={`自动保存失败：${update.saveError}`} />}
    {update?.checkedAt && <span className="skillhub-hint">上次检查：{new Date(Number(update.checkedAt) * 1000).toLocaleString("zh-CN")}</span>}
    {editing && <form className="skill-fields" onSubmit={save}>
      <label>更新方式<select value={policy} disabled={!!busy} onChange={(event) => setPolicy(event.target.value)}>
        <option value="follow">跟随全局</option><option value="off">暂停自动检查</option><option value="notify">自动检查并提示</option><option value="save">自动保存新版本</option>
      </select></label>
      <label>跟踪分支、标签或 commit<input value={ref} maxLength={200} disabled={!!busy} placeholder="仓库默认分支" onChange={(event) => setRef(event.target.value)} /></label>
      <p className="skillhub-hint">固定 commit 不会自动前进；自动保存不会更改默认版本或工作区。</p>
      <div className="library-actions"><button type="submit" disabled={!!busy}>{busy === "save" ? "保存中…" : "保存设置"}</button><button type="button" className="secondary" onClick={() => setEditing(false)}>取消</button></div>
    </form>}
  </>;
}
