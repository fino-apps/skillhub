import { useEffect, useRef, useState } from "react";
import { checkGitHubUpdates, getGitHubUpdateSettings } from "@/generated/api-client";
import { message } from "./library-api";
import { buildLibraryFilter } from "./library-filter";

type CheckState = "idle" | "starting" | "queued" | "running" | "failed";
type CheckProgress = { total?: number; checked?: number; failed?: number; pendingTotal?: number; pendingChecked?: number };
type AutoProgress = CheckProgress & { revision?: number };
type SettingsStatus = { manualCheckState?: string; manualCheckProgress?: CheckProgress; autoCheckProgress?: AutoProgress };
type CheckSnapshot = { state: CheckState; progress?: CheckProgress; error?: string };

function pendingComplete(progress?: CheckProgress) {
  return !!progress?.pendingTotal && progress.pendingChecked === progress.pendingTotal;
}

async function withCheckTimeout<T>(request: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = window.setTimeout(abort, 10000);
  parent?.addEventListener("abort", abort, { once: true });
  try {
    return await request(controller.signal);
  } finally {
    window.clearTimeout(timer);
    parent?.removeEventListener("abort", abort);
  }
}

export function useGitHubLibraryCheck(search: string) {
  const [snapshot, setSnapshot] = useState<CheckSnapshot>({ state: "idle" });
  const [auto, setAuto] = useState<AutoProgress>({});
  const autoRevision = useRef<number | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const submitting = useRef(false);
  const [reconnecting, setReconnecting] = useState(false);
  const { state, progress, error } = snapshot;
  const active = state === "starting" || state === "queued" || state === "running";

  useEffect(() => {
    const controller = new AbortController();
    let monitoring = attempt > 0;
    let lastManual = 0;
    let lastAuto = 0;
    let lastRefresh = 0;
    let pendingDone = false;
    let timer: number;
    let reading = false;

    async function read() {
      window.clearTimeout(timer);
      if (reading || document.hidden) return;
      reading = true;
      let delay = 15000;
      try {
        const result = await withCheckTimeout((signal) =>
          getGitHubUpdateSettings<SettingsStatus>({}, { signal }), controller.signal);
        if (controller.signal.aborted || submitting.current) return;
        setReconnecting(false);

        const { manualCheckState, manualCheckProgress, autoCheckProgress = {} } = result;
        const revision = autoCheckProgress.revision ?? 0;
        const autoEnded = autoRevision.current !== undefined && autoRevision.current !== revision;
        autoRevision.current = revision;
        setAuto((previous) => previous.total || autoCheckProgress.total ? autoCheckProgress : previous);

        const running = manualCheckState === "queued" || manualCheckState === "running";
        const manualEnded = monitoring && !running;
        if (running) {
          setSnapshot({ state: manualCheckState, progress: manualCheckProgress });
        } else if (manualEnded) {
          const failed = manualCheckProgress?.failed;
          setSnapshot(manualCheckState === "completed" ? { state: "idle" } : {
            state: "failed",
            error: failed ? `${failed} 项检查失败，请重试。`
              : manualCheckState === "failed" ? "检查未完成，请重试。" : "检查已中断，请重试。",
          });
        }
        monitoring = running;
        if (running || autoCheckProgress.total) delay = 5000;

        const manualChecked = running ? manualCheckProgress?.checked ?? 0 : 0;
        const autoChecked = autoCheckProgress.checked ?? 0;
        const done = pendingComplete(running ? manualCheckProgress : autoCheckProgress);
        const progressChanged = manualChecked !== lastManual || autoChecked !== lastAuto;
        const refreshDue = manualEnded || autoEnded || (done && !pendingDone) || (progressChanged && Date.now() - lastRefresh >= 15000);
        if (refreshDue) {
          window.dispatchEvent(new Event("skillhub-update-checked"));
          window.dispatchEvent(new Event("skillhub-library-results-changed"));
          lastRefresh = Date.now();
        }
        pendingDone = done;
        lastManual = manualChecked;
        lastAuto = autoChecked;
      } catch {
        if (!controller.signal.aborted && !submitting.current) {
          setReconnecting(true);
        }
      } finally {
        reading = false;
        if (!controller.signal.aborted && !document.hidden) timer = window.setTimeout(read, delay);
      }
    }

    void read();
    document.addEventListener("visibilitychange", read);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", read);
    };
  }, [attempt]);

  useEffect(() => {
    if (state !== "failed") return;
    const timer = window.setTimeout(() => setSnapshot((current) => ({ state: "idle", error: current.error })), 4000);
    return () => window.clearTimeout(timer);
  }, [state]);

  async function start() {
    if (submitting.current || active) return;
    submitting.current = true;
    setSnapshot({ state: "starting" });
    try {
      const { filter } = buildLibraryFilter(new URLSearchParams(search));
      const payload = { progressFilter: filter.hasUpdate ? filter : { hasUpdate: true } };
      await withCheckTimeout((signal) => checkGitHubUpdates(payload, { signal }));
      setSnapshot({ state: "queued" });
      setAttempt((value) => value + 1);
    } catch (err) {
      setSnapshot({
        state: "failed",
        error: err instanceof DOMException && err.name === "AbortError" ? "检查请求超时，可重试检查。" : message(err),
      });
    } finally {
      submitting.current = false;
    }
  }

  const automatic = !active && !!auto.total;
  const current = automatic ? auto : progress;
  const total = current?.pendingTotal ?? 0;
  const checked = current?.pendingChecked ?? 0;
  const checking = active || automatic;
  const reviewed = pendingComplete(current);
  const count = total ? ` ${checked}/${total}` : "…";
  const phase = reconnecting ? "重连中" : reviewed ? "已复查" : "";
  const label = checking ? (phase || "更新中") + count : state === "failed" ? "检查未完成" : "";
  const settingsLabel = (phase || "检查中") + count;
  const overallLabel = reconnecting ? "重连中…" : current?.total ? `检查中 ${current.checked ?? 0}/${current.total}` : "检查中…";
  const description = reconnecting ? "正在重连…" : !total ? "检查 GitHub 来源"
    : checked === total ? "待更新项已复查，正在检查其余 GitHub 来源"
    : automatic ? "自动复查本轮到期的待更新项" : "复查本轮开始时的待更新项";
  return { active: checking, manualActive: active, reviewed: reviewed && !reconnecting, label, overallLabel, settingsLabel, description, error, start, dismissError: () => setSnapshot({ state: "idle" }) };
}

export type GitHubLibraryCheck = ReturnType<typeof useGitHubLibraryCheck>;
