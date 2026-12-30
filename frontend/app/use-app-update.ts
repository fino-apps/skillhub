import { useCallback, useEffect, useRef, useState } from "react";
import { checkAppUpdate, getAppInfo, getAppUpdateStatus, installAppUpdate, relaunchApp } from "@/generated/api-client";

export interface AppInfo {
  version?: string;
  gitHash?: string;
  buildTime?: string;
  platform?: string;
  arch?: string;
  isDesktop?: boolean;
  updateSupported?: boolean;
  releasesUrl?: string;
}

export interface AppUpdateCheckResult {
  currentVersion?: string;
  latestVersion?: string;
  hasUpdate?: boolean;
  releaseUrl?: string;
  downloadUrl?: string;
  releaseNotes?: string;
  publishedAt?: string;
  checkedAt?: string;
  mode?: string;
}

export interface AppUpdateStatus {
  state?: "idle" | "checking" | "downloading" | "ready" | "failed" | string;
  version?: string;
  downloadedBytes?: number | string;
  totalBytes?: number | string;
  error?: string;
  canRelaunch?: boolean;
}

function normalizeStatus(raw: AppUpdateStatus): AppUpdateStatus {
  return {
    ...raw,
    downloadedBytes: Number(raw.downloadedBytes) || 0,
    totalBytes: Number(raw.totalBytes) || 0,
  };
}

const lastCheckKey = "skillhub-app-update-last-check";
const skippedVersionKey = "skillhub-app-update-skipped";
const cachedResultKey = "skillhub-app-update-cached";
const autoCheckIntervalMs = 8 * 60 * 60 * 1000;
const retryCheckIntervalMs = 60 * 60 * 1000;
const checkTimeoutMs = 2 * 60 * 1000;
const statusPollIntervalMs = 500;

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function writeStorage(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

function readCachedResult(): AppUpdateCheckResult | undefined {
  const raw = readStorage(cachedResultKey);
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as AppUpdateCheckResult;
  } catch {
    return undefined;
  }
}

export function formatVersionLabel(version?: string): string {
  const trimmed = (version || "").trim().replace(/^v/i, "");
  if (!trimmed) return "";
  return trimmed === "dev" ? "dev" : `v${trimmed}`;
}

export function useAppUpdate() {
  const [info, setInfo] = useState<AppInfo>();
  const [update, setUpdate] = useState<AppUpdateCheckResult | undefined>(readCachedResult);
  const [status, setStatus] = useState<AppUpdateStatus>({ state: "idle" });
  const [skippedVersion, setSkippedVersion] = useState(() => readStorage(skippedVersionKey));
  const [checking, setChecking] = useState(false);
  const checkRequest = useRef<{
    startedAt: number;
    controller: AbortController;
    manual: boolean;
    automatic: boolean;
    promise: Promise<AppUpdateCheckResult | undefined>;
  } | null>(null);
  const failedCheck = useRef<{ startedAt: number; endedAt: number } | null>(null);
  const [checkError, setCheckError] = useState("");
  const [error, setError] = useState("");
  const [nextAutoCheck, setNextAutoCheck] = useState(() => {
    const lastCheck = Number(readStorage(lastCheckKey) || "0");
    return Number.isFinite(lastCheck) && lastCheck > 0 && lastCheck <= Date.now()
      ? lastCheck + autoCheckIntervalMs
      : 0;
  });

  const nextAutoCheckRef = useRef(nextAutoCheck);
  const scheduleAutoCheck = useCallback((time: number) => {
    nextAutoCheckRef.current = time;
    setNextAutoCheck(time);
  }, []);

  const paused = useRef(false);
  const cancelCheck = useCallback(() => {
    const active = checkRequest.current;
    checkRequest.current = null;
    active?.controller.abort();
    setChecking(false);
  }, []);

  const applyStatus = useCallback((next: AppUpdateStatus) => {
    paused.current = ["starting", "checking", "downloading", "ready"].includes(next.state || "");
    if (paused.current) {
      cancelCheck();
      failedCheck.current = null;
    }
    setStatus(normalizeStatus(next));
  }, [cancelCheck]);

  const checkForUpdate = useCallback((options?: { silent?: boolean }) => {
    if (paused.current) return Promise.resolve(undefined);
    const silent = !!options?.silent;
    if (!silent) {
      setChecking(true);
      setCheckError("");
      setError("");
    }
    const active = checkRequest.current;
    if (active) {
      active.manual ||= !silent;
      active.automatic ||= silent;
      return active.promise;
    }

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), checkTimeoutMs);
    const startedAt = Date.now();
    const promise = checkAppUpdate<AppUpdateCheckResult>({}, { signal: controller.signal })
      .then((result) => {
        if (checkRequest.current?.controller !== controller) return;
        failedCheck.current = null;
        setCheckError("");
        setUpdate(result);
        writeStorage(cachedResultKey, JSON.stringify(result));
        const checkedAt = Date.now();
        writeStorage(lastCheckKey, String(checkedAt));
        scheduleAutoCheck(checkedAt + autoCheckIntervalMs);
        return result;
      })
      .catch((cause: unknown) => {
        const request = checkRequest.current;
        if (request?.controller !== controller) return;
        const endedAt = Date.now();
        failedCheck.current = { startedAt, endedAt };
        if (request.automatic) scheduleAutoCheck(endedAt + retryCheckIntervalMs);
        if (request.manual) {
          setCheckError(controller.signal.aborted
            ? "检查更新超时，请稍后重试。"
            : cause instanceof Error ? cause.message : "检查更新失败，请稍后重试。");
        }
        return undefined;
      })
      .finally(() => {
        window.clearTimeout(timeout);
        if (checkRequest.current?.controller !== controller) return;
        checkRequest.current = null;
        setChecking(false);
      });
    checkRequest.current = { startedAt, controller, manual: !silent, automatic: silent, promise };
    return promise;
  }, [scheduleAutoCheck]);

  const installUpdate = useCallback(async () => {
    setCheckError("");
    setError("");
    if (paused.current) return;
    applyStatus({ state: "starting" });
    try {
      applyStatus(await installAppUpdate<AppUpdateStatus>({}));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "启动更新下载失败，请稍后重试。";
      setError(message);
      applyStatus({ state: "failed", error: message });
    }
  }, [applyStatus]);

  const relaunch = useCallback(async () => {
    setCheckError("");
    setError("");
    try {
      await relaunchApp({});
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "重启应用失败，请手动重启 skillhub。");
    }
  }, []);

  const skipVersion = useCallback((version: string) => {
    const normalized = version.trim().replace(/^v/i, "");
    setSkippedVersion(normalized);
    writeStorage(skippedVersionKey, normalized);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void getAppInfo<AppInfo>({}, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) {
          setInfo(result);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!info?.version || paused.current) return;
    const currentNormalized = info.version.trim().replace(/^v/i, "");
    const cached = readCachedResult();
    if (!cached) return;
    const cachedCurrent = (cached.currentVersion || "").trim().replace(/^v/i, "");
    const cachedLatest = (cached.latestVersion || "").trim().replace(/^v/i, "");
    if ((cachedCurrent && cachedCurrent !== currentNormalized) || (cached.hasUpdate && cachedLatest && cachedLatest === currentNormalized)) {
      writeStorage(cachedResultKey, "");
      writeStorage(lastCheckKey, "");
      setUpdate(undefined);
      void checkForUpdate({ silent: true });
    }
  }, [info?.version, checkForUpdate]);

  useEffect(() => {
    if (!info?.updateSupported) return;
    const controller = new AbortController();
    void getAppUpdateStatus<AppUpdateStatus>({}, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted && !paused.current && result?.state) {
          applyStatus(result);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [info?.updateSupported, applyStatus]);

  useEffect(() => {
    if (status.state !== "checking" && status.state !== "downloading") {
      return;
    }
    const controller = new AbortController();
    let timer: number;
    const poll = async () => {
      try {
        const result = await getAppUpdateStatus<AppUpdateStatus>({}, { signal: controller.signal });
        if (!controller.signal.aborted && result?.state) applyStatus(result);
      } catch {
        // Retry transient status failures on the next poll.
      }
      if (!controller.signal.aborted) timer = window.setTimeout(poll, statusPollIntervalMs);
    };
    timer = window.setTimeout(poll, statusPollIntervalMs);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [status.state, applyStatus]);

  useEffect(() => {
    const checkIfDue = () => {
      if (nextAutoCheckRef.current <= Date.now()) {
        void checkForUpdate({ silent: true });
      }
    };
    const onResume = (event: Event) => {
      const suspendedAt = (event as CustomEvent<number>)?.detail;
      const active = checkRequest.current;
      const failed = failedCheck.current;
      if (suspendedAt && active && active.startedAt <= suspendedAt) {
        cancelCheck();
      } else if (!suspendedAt || !failed || failed.startedAt > suspendedAt || failed.endedAt < suspendedAt) {
        checkIfDue();
        return;
      }
      failedCheck.current = null;
      void checkForUpdate({ silent: true });
    };
    const checkWhenVisible = () => {
      if (document.visibilityState === "visible") checkIfDue();
    };
    window.addEventListener("skillhub:resume", onResume);
    window.addEventListener("focus", checkIfDue);
    document.addEventListener("visibilitychange", checkWhenVisible);
    return () => {
      window.removeEventListener("skillhub:resume", onResume);
      window.removeEventListener("focus", checkIfDue);
      document.removeEventListener("visibilitychange", checkWhenVisible);
    };
  }, [cancelCheck, checkForUpdate]);

  useEffect(() => {
    if (paused.current) return;
    let timer: number;
    const schedule = () => {
      const remaining = nextAutoCheckRef.current - Date.now();
      timer = window.setTimeout(() => {
        if (nextAutoCheckRef.current > Date.now()) {
          schedule();
        } else {
          void checkForUpdate({ silent: true });
        }
      }, Math.max(3000, Math.min(remaining, autoCheckIntervalMs)));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [checkForUpdate, nextAutoCheck, status.state]);

  const displayUpdate: AppUpdateCheckResult | undefined = status.version && (status.state === "ready" || status.state === "downloading")
    && (status.version !== update?.latestVersion || !update.hasUpdate || update.mode === "manual")
    ? { hasUpdate: true, latestVersion: status.version, mode: "self_update" }
    : update;
  const latestNormalized = (displayUpdate?.latestVersion || "").trim().replace(/^v/i, "");
  const isSkipped = !!latestNormalized && latestNormalized === skippedVersion;
  const hasVisibleUpdate = !!displayUpdate?.hasUpdate && !isSkipped;

  return {
    info,
    update: displayUpdate,
    status,
    checking,
    error: error || checkError,
    skippedVersion,
    isSkipped,
    hasVisibleUpdate,
    checkForUpdate,
    installUpdate,
    relaunch,
    skipVersion,
  };
}

export type AppUpdateState = ReturnType<typeof useAppUpdate>;
