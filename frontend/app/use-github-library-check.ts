import { useEffect, useRef, useState } from "react";
import { checkGitHubUpdates, getGitHubUpdateSettings } from "@/generated/api-client";
import { message } from "./library-api";

type CheckState = "idle" | "starting" | "queued" | "running" | "completed" | "failed";

export function useGitHubLibraryCheck() {
  const [state, setState] = useState<CheckState>("idle");
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const starting = state === "starting";
  const monitoring = state === "queued" || state === "running";

  useEffect(() => {
    if (starting) return;
    const controller = new AbortController();
    let timer: number;
    async function read() {
      try {
        const { manualCheckState } = await getGitHubUpdateSettings<{ manualCheckState?: string }>({}, { signal: controller.signal });
        if (controller.signal.aborted || submitting.current) return;
        if (monitoring) window.dispatchEvent(new Event("skillhub-update-checked"));

        if (manualCheckState === "queued" || manualCheckState === "running") {
          setError("");
          setState(manualCheckState);
          if (monitoring) timer = window.setTimeout(read, 2000);
        } else if (monitoring) {
          setState(manualCheckState === "completed" ? "completed" : "failed");
          setError(manualCheckState === "completed" ? "" : "检查未全部完成，可在技能库查看单项结果，或重试检查。");
          window.dispatchEvent(new Event("skillhub-library-check-ended"));
        }
      } catch {
        if (controller.signal.aborted || !monitoring) return;
        setError("暂时无法读取检查状态，正在重试。");
        timer = window.setTimeout(read, 4000);
      }
    }

    void read();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [monitoring, starting]);

  useEffect(() => {
    if (state !== "completed") return;
    const timer = window.setTimeout(() => setState("idle"), 4000);
    return () => window.clearTimeout(timer);
  }, [state]);

  async function start() {
    if (submitting.current || monitoring) return;
    submitting.current = true;
    setError("");
    setState("starting");
    try {
      await checkGitHubUpdates({});
      setState("queued");
    } catch (err) {
      setError(message(err));
      setState("failed");
    } finally {
      submitting.current = false;
    }
  }

  const active = starting || monitoring;
  const label = starting ? "正在发起…" : state === "queued" ? "等待检查…" : state === "running" ? "检查更新…" : "";
  return { state, active, label, error, start };
}

export type GitHubLibraryCheck = ReturnType<typeof useGitHubLibraryCheck>;
