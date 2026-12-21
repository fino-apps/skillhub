import { useCallback, useEffect, useState } from "react";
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
const autoCheckIntervalMs = 24 * 60 * 60 * 1000;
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
  const [error, setError] = useState("");

  const checkForUpdate = useCallback(async (options?: { silent?: boolean }) => {
    const silent = !!options?.silent;
    if (!silent) {
      setChecking(true);
      setError("");
    }
    try {
      const result = await checkAppUpdate<AppUpdateCheckResult>({});
      setUpdate(result);
      writeStorage(cachedResultKey, JSON.stringify(result));
      writeStorage(lastCheckKey, String(Date.now()));
      return result;
    } catch (cause) {
      if (!silent) {
        setError(cause instanceof Error ? cause.message : "检查更新失败，请稍后重试。");
      }
      return undefined;
    } finally {
      if (!silent) {
        setChecking(false);
      }
    }
  }, []);

  const installUpdate = useCallback(async () => {
    setError("");
    try {
      const next = await installAppUpdate<AppUpdateStatus>({});
      setStatus(normalizeStatus(next));
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "启动更新下载失败，请稍后重试。";
      setError(message);
      setStatus((prev) => ({ ...prev, state: "failed", error: message }));
    }
  }, []);

  const relaunch = useCallback(async () => {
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
    if (!info?.version) return;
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
        if (!controller.signal.aborted && result?.state) {
          setStatus(normalizeStatus(result));
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [info?.updateSupported]);

  useEffect(() => {
    if (status.state !== "checking" && status.state !== "downloading") {
      return;
    }
    const timer = window.setInterval(() => {
      void getAppUpdateStatus<AppUpdateStatus>({})
        .then((result) => {
          if (result?.state) {
            setStatus(normalizeStatus(result));
          }
        })
        .catch(() => {});
    }, statusPollIntervalMs);
    return () => window.clearInterval(timer);
  }, [status.state]);

  useEffect(() => {
    const lastCheck = Number(readStorage(lastCheckKey) || "0");
    if (Number.isFinite(lastCheck) && Date.now() - lastCheck < autoCheckIntervalMs) {
      return;
    }
    const timer = window.setTimeout(() => {
      void checkForUpdate({ silent: true });
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [checkForUpdate]);

  const latestNormalized = (update?.latestVersion || "").trim().replace(/^v/i, "");
  const isSkipped = !!latestNormalized && latestNormalized === skippedVersion;
  const hasVisibleUpdate = !!update?.hasUpdate && !isSkipped;

  return {
    info,
    update,
    status,
    checking,
    error,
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
