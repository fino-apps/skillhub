import { useEffect, useRef, useState } from "react";
import { checkGitHubUpdates, getGitHubUpdateSettings } from "@/generated/api-client";
import { message } from "./library-api";

type CheckState = "idle" | "starting" | "queued" | "running" | "completed" | "failed";
type CheckProgress = { checked?: number; failed?: number };
type CheckSnapshot = { state: CheckState; error?: string; reconnecting?: boolean };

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

export function useGitHubLibraryCheck() {
  const [snapshot, setSnapshot] = useState<CheckSnapshot>({ state: "idle" });
  const [attempt, setAttempt] = useState(0);
  const submitting = useRef(false);
  const { state, error, reconnecting } = snapshot;
  const active = state === "starting" || state === "queued" || state === "running";

  useEffect(() => {
    const controller = new AbortController();
    let monitoring = attempt > 0;
    let checked = 0;
    let timer: number;
    async function read() {
      try {
        const { manualCheckState, manualCheckProgress } = await withCheckTimeout((signal) =>
          getGitHubUpdateSettings<{ manualCheckState?: string; manualCheckProgress?: CheckProgress }>({}, { signal }),
          controller.signal,
        );
        if (controller.signal.aborted || submitting.current) return;
        if (manualCheckState === "queued" || manualCheckState === "running") {
          const nextChecked = manualCheckProgress?.checked ?? 0;
          if (nextChecked !== checked) {
            checked = nextChecked;
            window.dispatchEvent(new Event("skillhub-update-checked"));
          }
          monitoring = true;
          setSnapshot({ state: manualCheckState });
          timer = window.setTimeout(read, 2000);
        } else if (monitoring) {
          const completed = manualCheckState === "completed";
          const failed = manualCheckProgress?.failed;
          setSnapshot({
            state: completed ? "completed" : "failed",
            error: completed ? undefined : failed ? `${failed} 项检查失败，可重试检查。` : "检查未完成，可重试检查。",
          });
          window.dispatchEvent(new Event("skillhub-update-checked"));
          window.dispatchEvent(new Event("skillhub-library-check-ended"));
        }
      } catch {
        if (controller.signal.aborted || submitting.current || !monitoring) return;
        setSnapshot((current) => ({ ...current, reconnecting: true }));
        timer = window.setTimeout(read, 4000);
      }
    }

    void read();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [attempt]);

  useEffect(() => {
    if (state !== "completed" && state !== "failed") return;
    const timer = window.setTimeout(() => setSnapshot((current) => ({ state: "idle", error: current.error })), 4000);
    return () => window.clearTimeout(timer);
  }, [state]);

  async function start() {
    if (submitting.current || active) return;
    submitting.current = true;
    setSnapshot({ state: "starting" });
    try {
      await withCheckTimeout((signal) => checkGitHubUpdates({}, { signal }));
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

  const label = active ? (reconnecting ? "正在重连…" : "检查中…")
    : state === "completed" ? "检查完成" : state === "failed" ? "检查失败" : "";
  return { active, label, error, start };
}

export type GitHubLibraryCheck = ReturnType<typeof useGitHubLibraryCheck>;
