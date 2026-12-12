import { Check } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { checkGitHubUpdates, getGitHubUpdate, listGitHubUpdates, setGitHubUpdate } from "@/generated/api-client";
import { message } from "./library-api";
import { Loading } from "./loading";
import { Dialog, Failure } from "./skill-ui";
import type { GitHubLibraryCheck } from "./use-github-library-check";

export function GitHubCheckStatus({ check, label = check.label }: { check: GitHubLibraryCheck; label?: string }) {
  if (!check.active) return label;
  if (check.reviewed) {
    return <span className="icon-button" title={check.description}><Check size={15} strokeWidth={1.7} aria-hidden="true" />{label}</span>;
  }
  return <Loading><span title={check.description}>{label}</span></Loading>;
}

export type GitHubUpdate = {
  skillId: string;
  policy: string;
  sourceRef: string;
  state: string;
  commitSha?: string;
  matchingVersionId?: string;
  checkedAt?: string | number;
  attemptedAt?: string | number;
  checkError?: string;
  saveError?: string;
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
  const refreshNow = useRef<() => Promise<boolean>>(async () => false);

  useEffect(() => {
    const controller = new AbortController();
    let sequence = 0;
    const load = async () => {
      const current = ++sequence;
      try {
        const result = await getGitHubUpdate<{ update: GitHubUpdate }>({ skillId }, { signal: controller.signal });
        if (controller.signal.aborted || current !== sequence) return false;
        setUpdate(normalizeGitHubUpdate(result.update));
        setError("");
        return true;
      } catch (err) {
        if (!controller.signal.aborted && current === sequence) setError(message(err));
        return false;
      }
    };
    refreshNow.current = load;
    void load();
    const stopWatching = watchGitHubUpdates(() => void load());
    return () => { controller.abort(); stopWatching(); };
  }, [skillId, revision, refresh]);

  return { update, error, reload: () => setRefresh((value) => value + 1), refreshNow: () => refreshNow.current() };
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
        if (!controller.signal.aborted && current === sequence) {
          setUpdates(Object.fromEntries(groups.flatMap((group) => group.updates ?? []).map((update) => [update.skillId, normalizeGitHubUpdate(update)])));
        }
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
  const failed = !!(update.checkError || update.saveError);
  const label = update.checkError ? "查看检查失败原因" : update.saveError ? "查看保存失败原因" : update.state === "available" ? "查看更新" : "上游已保存";
  const status = failed ? "error" : update.state === "available" ? "available" : "saved";
  const destination = failed ? "&githubUpdate=1" : update.state === "available" ? "&update=1" : update.state === "saved" && update.matchingVersionId ? `&version=${encodeURIComponent(update.matchingVersionId)}` : "";

  return (
    <Link
      className={`update-badge is-${status}`}
      to={`/skills/${encodeURIComponent(skillId)}?tab=versions${destination}`}
      aria-label={status === "saved" ? "上游版本已保存，查看版本" : undefined}
      state={{ library, updateCommit: update.commitSha, updateRef: update.sourceRef }}
    >
      {status === "saved" && <span aria-hidden="true">✓ </span>}
      {label}
    </Link>
  );
}

export function WorkspaceGitHubUpdate({ skillId, revision }: { skillId: string; revision: number }) {
  const { update } = useGitHubUpdate(skillId, revision);
  if (!update || update.state !== "available" || update.checkError || update.saveError) return null;
  return (
    <Link
      className="badge is-accent"
      to={`/skills/${encodeURIComponent(skillId)}?tab=versions&update=1`}
      state={{ updateCommit: update.commitSha, updateRef: update.sourceRef }}
    >
      上游有更新
    </Link>
  );
}

export function GitHubUpdateAction({
  skillId,
  revision,
  onOpen,
  openOnLoad,
  onOpened,
}: {
  skillId: string;
  revision: number;
  onOpen: (update: GitHubUpdate) => void;
  openOnLoad?: boolean;
  onOpened?: () => void;
}) {
  const { update, error, reload, refreshNow } = useGitHubUpdate(skillId, revision);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ policy: string; ref: string } | null>(null);
  const [savedDraft, setSavedDraft] = useState<{ policy: string; ref: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState("");
  const [actionError, setActionError] = useState("");
  const [checkNotice, setCheckNotice] = useState("");

  useEffect(() => {
    if (!openOnLoad) return;
    setOpen(true);
    onOpened?.();
  }, [openOnLoad, onOpened]);

  useEffect(() => {
    if (!checkNotice) return;
    const timer = window.setTimeout(() => setCheckNotice(""), 3000);
    return () => window.clearTimeout(timer);
  }, [checkNotice]);

  useEffect(() => {
    if (!open || !update || draft) return;
    const current = { policy: update.policy || "follow", ref: update.sourceRef || "" };
    setDraft(current);
    setSavedDraft(current);
  }, [open, update, draft]);

  const changed = !!draft && !!savedDraft && (draft.policy !== savedDraft.policy || draft.ref !== savedDraft.ref);

  function close() {
    setOpen(false);
    setDraft(null);
    setSavedDraft(null);
    setSaved(false);
    setActionError("");
    setCheckNotice("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || !changed || busy) return;
    setBusy("save");
    setActionError("");
    setCheckNotice("");
    try {
      const result = await setGitHubUpdate<{ update: GitHubUpdate }>({ skillId, policy: draft.policy, sourceRef: draft.ref });
      const current = { policy: result.update.policy || "follow", ref: result.update.sourceRef || "" };
      setDraft(current);
      setSavedDraft(current);
      setSaved(true);
      reload();
    } catch (err) {
      setActionError(message(err));
    } finally {
      setBusy("");
    }
  }

  async function check() {
    if (busy || changed) return;
    setBusy("check");
    setActionError("");
    setCheckNotice("");
    try {
      await checkGitHubUpdates({ skillId });
      if (await refreshNow()) setCheckNotice("检查完成。");
      else setActionError("检查已完成，但更新状态暂未刷新，请重试。");
    } catch (err) {
      setActionError(`检查失败：${message(err)}`);
      await refreshNow();
    } finally {
      setBusy("");
      window.dispatchEvent(new Event("skillhub-update-checked"));
    }
  }

  const labels: Record<string, string> = {
    unchecked: "尚未检查",
    current: "与默认版本一致",
    available: "发现新版本",
    saved: "上游版本已保存",
    unknown: "无法比较版本",
  };

  return (
    <>
      <button type="button" className="secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>GitHub 更新</button>
      {open && (
        <Dialog title="GitHub 更新" workflow disableClose={!!busy} onClose={close}>
          <div className="form-stack">
            <dl className="github-update-summary">
              <div>
                <dt>更新状态</dt>
                <dd className="github-update-status">
                  <span role="status">
                    {busy === "check" ? <Loading>检查中…</Loading>
                      : update ? labels[update.state] || "尚未检查"
                      : error ? "读取失败" : <Loading>读取中…</Loading>}
                    {busy !== "check" && update?.checkError ? (update.checkedAt ? "（上次结果可能过期）" : "（首次检查失败）") : ""}
                  </span>
                  {update && (update.state === "available" || (update.state === "saved" && update.matchingVersionId)) && (
                    <button type="button" className="github-update-preview" disabled={!!busy} onClick={() => { close(); onOpen(update); }}>
                      {update.state === "available" ? "查看更新" : "查看已保存版本"}
                    </button>
                  )}
                </dd>
              </div>
              {update?.checkedAt && (
                <div>
                  <dt>上次检查</dt>
                  <dd>{new Date(Number(update.checkedAt) * 1000).toLocaleString("zh-CN")}</dd>
                </div>
              )}
            </dl>
            <Failure error={actionError || error} />
            {busy !== "check" && !actionError && update?.checkError && <Failure error={`检查失败：${update.checkError}`} />}
            {update?.saveError && <Failure error={`自动保存失败：${update.saveError}`} />}
            {draft && (
              <form className="form-stack" onSubmit={save} onChange={() => { setSaved(false); setCheckNotice(""); }}>
                <label className="setting-row">
                  <span>更新方式</span>
                  <select value={draft.policy} disabled={!!busy} onChange={(event) => setDraft({ ...draft, policy: event.target.value })}>
                    <option value="follow">跟随全局</option>
                    <option value="off">暂停自动检查</option>
                    <option value="notify">自动检查并提示</option>
                    <option value="save">自动保存新版本</option>
                  </select>
                </label>
                <label>
                  跟踪分支、标签或 commit
                  <input value={draft.ref} maxLength={200} disabled={!!busy} placeholder="仓库默认分支" onChange={(event) => setDraft({ ...draft, ref: event.target.value })} />
                </label>
                {changed && <p className="hint">保存设置后再检查，检查将使用已保存的分支。</p>}
                <div className="dialog-actions github-update-actions">
                  <button type="button" className="secondary" disabled={!!busy || changed} onClick={() => void check()}>
                    <span aria-live="polite">{busy === "check" ? <Loading>检查中…</Loading> : checkNotice ? "已完成" : "立即检查"}</span>
                  </button>
                  <button type="submit" disabled={!!busy || !!error || !changed}>
                    <span aria-live="polite">{busy === "save" ? <Loading>保存中…</Loading> : saved ? "已保存" : "保存设置"}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
