import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { checkGitHubUpdates, getGitHubUpdate, listGitHubUpdates, setGitHubUpdate } from "@/generated/api-client";
import { t } from "@/i18n";
import { useI18n } from "@/i18n/context";
import { isTimeoutError, message, withRequestTimeout } from "./library-api";
import { Loading } from "./loading";
import { Dialog, Failure } from "./skill-ui";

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
  checking?: boolean;
  checkState?: string;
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
        const result = await withRequestTimeout(
          (signal) => getGitHubUpdate<{ update: GitHubUpdate }>({ skillId }, { signal }),
          10_000,
          controller.signal,
        );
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
          groups.push(await withRequestTimeout(
            (signal) => listGitHubUpdates<{ updates?: GitHubUpdate[] }>({ skillIds: selected.slice(offset, offset + 100) }, { signal }),
            10_000,
            controller.signal,
          ));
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
  if (!update || (update.state !== "available" && update.state !== "saved" && !update.checkError && !update.saveError && update.checkState !== "upstream_removed")) return null;
  const upstreamRemoved = update.checkState === "upstream_removed";
  const failed = upstreamRemoved || !!(update.checkError || update.saveError);
  const label = upstreamRemoved ? t("githubBadge.removed") : update.checkError ? t("githubBadge.checkError") : update.saveError ? t("githubBadge.saveError") : update.state === "available" ? t("githubBadge.viewUpdate") : t("githubBadge.saved");
  const status = failed ? "error" : update.state === "available" ? "available" : "saved";
  const destination = failed ? "&githubUpdate=1" : update.state === "available" ? "&update=1" : update.state === "saved" && update.matchingVersionId ? `&version=${encodeURIComponent(update.matchingVersionId)}` : "";

  return (
    <Link
      className={`update-badge is-${status}`}
      to={`/skills/${encodeURIComponent(skillId)}?tab=versions${destination}`}
      aria-label={status === "saved" ? t("githubBadge.savedAria") : undefined}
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
      {t("githubBadge.sourceUpdate")}
    </Link>
  );
}

export function GitHubUpdateAction({
  skillId,
  revision,
  onOpen,
  onChangeSource,
  onBrowseRepo,
  openOnLoad,
  onOpened,
}: {
  skillId: string;
  revision: number;
  onOpen: (update: GitHubUpdate) => void;
  onChangeSource?: () => void;
  onBrowseRepo?: () => void;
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
  const wasChecking = useRef(false);

  useEffect(() => {
    if (!openOnLoad) return;
    setOpen(true);
    onOpened?.();
  }, [openOnLoad, onOpened]);

  useEffect(() => {
    if (!open) return;
    let stopped = false;
    let timer: number;
    const poll = async () => {
      await refreshNow();
      if (!stopped) timer = window.setTimeout(poll, 3000);
    };
    void poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [open]);

  useEffect(() => {
    if (!open || !update || draft) return;
    const current = { policy: update.policy || "follow", ref: update.sourceRef || "" };
    setDraft(current);
    setSavedDraft(current);
  }, [open, update, draft]);

  useEffect(() => {
    if (wasChecking.current && update && !update.checking) {
      window.dispatchEvent(new Event("skillhub-update-checked"));
    }
    wasChecking.current = !!update?.checking;
  }, [update?.checking]);

  const changed = !!draft && !!savedDraft && (draft.policy !== savedDraft.policy || draft.ref !== savedDraft.ref);

  function close() {
    setOpen(false);
    setDraft(null);
    setSavedDraft(null);
    setSaved(false);
    setActionError("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || !changed || busy) return;
    setBusy("save");
    setActionError("");
    try {
      const result = await withRequestTimeout(
        (signal) => setGitHubUpdate<{ update: GitHubUpdate }>({ skillId, policy: draft.policy, sourceRef: draft.ref }, { signal }),
      );
      const current = { policy: result.update.policy || "follow", ref: result.update.sourceRef || "" };
      setDraft(current);
      setSavedDraft(current);
      setSaved(true);
      reload();
    } catch (err) {
      setActionError(err instanceof DOMException && err.name === "TimeoutError" ? t("githubBadge.saveUncertain") : message(err));
    } finally {
      setBusy("");
    }
  }

  async function check() {
    if (busy || changed || update?.checking || error) return;
    setBusy("check");
    setActionError("");
    try {
      await withRequestTimeout(
        (signal) => checkGitHubUpdates({ skillId }, { signal }),
      );
      await refreshNow();
    } catch (err) {
      setActionError(t("githubBadge.checkFailed", { error: message(err) }));
      await refreshNow();
    } finally {
      setBusy("");
      window.dispatchEvent(new Event("skillhub-update-checked"));
    }
  }

  const checking = busy === "check" || !!update?.checking;
  const controlsBusy = !!busy || checking || !!error;
  const upstreamRemoved = !checking && update?.checkState === "upstream_removed";

  async function pauseChecks() {
    if (controlsBusy) return;
    setBusy("save");
    setActionError("");
    try {
      const result = await withRequestTimeout(
        (signal) => setGitHubUpdate<{ update: GitHubUpdate }>({ skillId, policy: "off", sourceRef: draft?.ref ?? update?.sourceRef ?? "" }, { signal }),
      );
      const current = { policy: result.update.policy || "off", ref: result.update.sourceRef || "" };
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

  const { locale, t } = useI18n();
  const labels: Record<string, string> = {
    unchecked: t("ghUpdate.stateUnchecked"),
    current: t("ghUpdate.stateCurrent"),
    available: t("ghUpdate.stateAvailable"),
    saved: t("ghUpdate.stateSaved"),
    unknown: t("ghUpdate.stateUnknown"),
  };

  return (
    <>
      <button type="button" className="secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>{t("ghUpdate.button")}</button>
      {open && (
        <Dialog title={t("ghUpdate.button")} workflow disableClose={busy === "save"} onClose={close}>
          <div className="form-stack">
            <dl className="github-update-summary">
              <div>
                <dt>{t("ghUpdate.statusLabel")}</dt>
                <dd className="github-update-status">
                  <span role="status">
                    {checking ? <Loading>{t("ghUpdate.checking")}</Loading>
                      : upstreamRemoved ? t("ghUpdate.upstreamRemoved")
                      : update ? labels[update.state] || t("ghUpdate.stateUnchecked")
                      : error ? t("ghUpdate.loadFailed") : <Loading>{t("common.loading")}</Loading>}
                    {!checking && !upstreamRemoved && update?.checkError ? (update.checkedAt ? t("ghUpdate.staleHint") : t("ghUpdate.firstCheckFailed")) : ""}
                  </span>
                  {update && (update.state === "available" || (update.state === "saved" && update.matchingVersionId)) && (
                    <button type="button" className="github-update-preview" disabled={!!busy} onClick={() => { close(); onOpen(update); }}>
                      {update.state === "available" ? t("ghUpdate.viewUpdate") : t("ghUpdate.viewSaved")}
                    </button>
                  )}
                </dd>
              </div>
              {update?.checkedAt && (
                <div>
                  <dt>{t("ghUpdate.lastChecked")}</dt>
                  <dd>{new Date(Number(update.checkedAt) * 1000).toLocaleString(locale)}</dd>
                </div>
              )}
            </dl>
            <Failure error={actionError || error} />
            {upstreamRemoved && (
              <div className="form-stack">
                <Failure error={t("ghUpdate.removedNotice")} />
                <div className="dialog-actions github-update-actions">
                  {draft?.policy !== "off" && (
                    <button type="button" className="secondary" disabled={controlsBusy} onClick={() => void pauseChecks()}>
                      {t("ghUpdate.pauseChecks")}
                    </button>
                  )}
                  {onChangeSource && (
                    <button type="button" className="secondary" disabled={controlsBusy} onClick={() => { close(); onChangeSource(); }}>
                      {t("ghUpdate.changeSource")}
                    </button>
                  )}
                </div>
                {update?.checkError && <details><summary>{t("ghUpdate.viewErrorDetails")}</summary><p>{update.checkError}</p></details>}
              </div>
            )}
            {!checking && !upstreamRemoved && !actionError && update?.checkError && (
              <div><Failure error={isTimeoutError(update.checkError) ? update.checkError : t("ghUpdate.checkFailedHint")} /><details><summary>{t("ghUpdate.viewErrorDetails")}</summary><p>{update.checkError}</p></details></div>
            )}
            {update?.saveError && <Failure error={t("ghUpdate.autoSaveFailed", { error: update.saveError })} />}
            {draft && (
              <form className="form-stack" onSubmit={save} onChange={() => setSaved(false)}>
                <label className="setting-row">
                  <span>{t("ghUpdate.policyLabel")}</span>
                  <select value={draft.policy} disabled={controlsBusy} onChange={(event) => setDraft({ ...draft, policy: event.target.value })}>
                    <option value="follow">{t("ghUpdate.policyFollow")}</option>
                    <option value="off">{t("ghUpdate.policyOff")}</option>
                    <option value="notify">{t("ghUpdate.policyNotify")}</option>
                    <option value="save">{t("ghUpdate.policySave")}</option>
                  </select>
                </label>
                <details className="disclosure">
                  <summary>{t("ghUpdate.refSummary")}{draft.ref ? t("ghUpdate.refSpecified") : t("ghUpdate.refOptional")}</summary>
                  <label>
                    {t("ghUpdate.refLabel")}
                    <input value={draft.ref} maxLength={200} disabled={controlsBusy} placeholder={t("ghUpdate.refPlaceholder")} onChange={(event) => setDraft({ ...draft, ref: event.target.value })} />
                  </label>
                </details>
                {changed && <p className="hint">{t("ghUpdate.saveBeforeCheck")}</p>}
                <div className="dialog-actions github-update-actions">
                  {onBrowseRepo && (
                    <button type="button" className="secondary" disabled={!!busy} onClick={() => { close(); onBrowseRepo(); }}>
                      {t("ghUpdate.browseRepo")}
                    </button>
                  )}
                  <button type="button" className={changed ? "secondary" : undefined} disabled={controlsBusy || changed} onClick={() => void check()}>
                    <span aria-live="polite">{checking ? <Loading>{t("ghUpdate.checking")}</Loading> : t("ghUpdate.checkNow")}</span>
                  </button>
                  <button type="submit" className={changed ? undefined : "secondary"} disabled={controlsBusy || !changed}>
                    <span aria-live="polite">{busy === "save" ? <Loading>{t("common.saving")}</Loading> : saved ? t("common.saved") : t("common.saveSettings")}</span>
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
