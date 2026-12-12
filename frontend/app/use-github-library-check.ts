import { useEffect, useRef, useState } from "react";
import { checkGitHubUpdates, getGitHubUpdateSettings } from "@/generated/api-client";
import { message } from "./library-api";
import { buildLibraryFilter } from "./library-filter";

type CheckState = "idle" | "starting" | "queued" | "running" | "failed";
type CheckProgress = { total?: number; checked?: number; failed?: number; pendingTotal?: number; pendingChecked?: number };
type AutoProgress = { total?: number; checked?: number; revision?: number };
type SettingsStatus = { manualCheckState?: string; manualCheckProgress?: CheckProgress; autoCheckProgress?: AutoProgress };
type CheckSnapshot = { state: CheckState; progress?: CheckProgress; error?: string; reconnecting?: boolean };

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
  const { state, progress, error, reconnecting } = snapshot;
  const active = state === "starting" || state === "queued" || state === "running";

  useEffect(() => {
    const controller = new AbortController();
    let monitoring = attempt > 0;
    let lastChecked = 0;
    let timer: number;
    let reading = false;

    async function read() {
      window.clearTimeout(timer);
      if (reading || document.hidden) return;
      reading = true;
      let delay = 5000;
      try {
        const result = await withCheckTimeout((signal) =>
          getGitHubUpdateSettings<SettingsStatus>({}, { signal }), controller.signal);
        if (controller.signal.aborted || submitting.current) return;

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
            error: failed ? `${failed} 项检查失败，可重试检查。` : "检查未完成，可重试检查。",
          });
        }
        monitoring = running;
        if (running || autoCheckProgress.total) delay = 2000;

        const checked = (manualCheckProgress?.checked ?? 0) + (autoCheckProgress.checked ?? 0);
        if (manualEnded || autoEnded || checked !== lastChecked) {
          window.dispatchEvent(new Event("skillhub-update-checked"));
        }
        if (manualEnded || autoEnded) window.dispatchEvent(new Event("skillhub-library-check-ended"));
        lastChecked = checked;
      } catch {
        if (!controller.signal.aborted && !submitting.current && monitoring) {
          setSnapshot((current) => ({ ...current, reconnecting: true }));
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
      const payload = filter.hasUpdate ? { progressFilter: filter } : {};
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
  const focused = !!progress?.pendingTotal;
  const total = automatic ? auto.total : focused ? progress?.pendingTotal : progress?.total;
  const checked = automatic ? auto.checked : focused ? progress?.pendingChecked : progress?.checked;
  const checking = active || automatic;
  const label = checking ? (total ? `检查中 ${checked ?? 0}/${total}` : "检查中…") : state === "failed" ? "检查失败" : "";
  const description = reconnecting ? "正在重连…" : automatic ? "自动检查本轮到期的 GitHub 来源"
    : focused ? (checked === total ? "待更新项已复查，正在检查其余 GitHub 来源" : "复查本轮开始时筛选出的待更新项") : "检查全部 GitHub 来源";
  return { active: checking, manualActive: active, label, description, error, start };
}

export type GitHubLibraryCheck = ReturnType<typeof useGitHubLibraryCheck>;
